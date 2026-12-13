import { createHash, randomUUID } from 'node:crypto';
import { AppError } from '@knowpilot/shared';
import { PgDatabase } from '../db/pg-database.ts';
import { withWriteTransaction } from '../db/index.ts';
import { vecToBlob } from '../documents/embed.ts';
import { rankingText } from '../documents/ranking-text.ts';
import {readVersionDependencies} from '../retrieval/history-dependencies.ts';

export type KnowledgeKind='document'|'record';
export interface SourceDependencyRef {sourceId:string;revision:number;contentHash:string}
export interface SourcePartInput {id?:string;body:string;locator:Record<string,unknown>;recordKind:string;vector?:Float32Array;vectorModel?:string}
export interface StageSourceInput {
  sourceId?:string;kind:KnowledgeKind;title:string;body:string;metadata:Record<string,unknown>;
  visibility:'private'|'workspace';expectedRevision?:number;parts:readonly SourcePartInput[];dependencies?:readonly SourceDependencyRef[];
  modelKey:string;replaceFailedGeneration?:boolean;
  parseId?:string;
}
export interface StoredSource {
  id:string;workspace_id:string;kind:KnowledgeKind;owner_id:string;visibility:'private'|'workspace';state:'draft'|'published'|'withdrawn'|'deleted';
  title:string;current_revision:number;active_generation:string|null;pending_revision:number|null;pending_generation:string|null;
  active_parse_id?:string|null;
}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export function embeddingInput(title:string,body:string,locator:Record<string,unknown>):string {
  if(typeof locator['retrievalText']==='string')return locator['retrievalText'];
  const path=locator['sectionPath'];
  return rankingText(title,Array.isArray(path)?path.filter((v):v is string=>typeof v==='string'):[],body);
}
export const embeddingHash=(text:string):string=>hash(text);

export async function validateDependencies(db:PgDatabase,dependencies:readonly SourceDependencyRef[],targetId?:string):Promise<void> {
  if(dependencies.length>100)throw new AppError('invalid_argument','一次发布最多关联 100 个正式来源。');
  for(const dep of dependencies){
    if(dep.sourceId===targetId)throw new AppError('invalid_argument','知识不能以自身作为来源。');
    const rows=await db.postgres.query<{id:string}>(`SELECT s.id FROM platform_sources s JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision
      WHERE s.id=$1 AND s.current_revision=$2 AND v.content_hash=$3 AND knowpilot.source_is_grounded(s.id,s.current_revision)`,[dep.sourceId,dep.revision,dep.contentHash]);
    if(!rows.length)throw new AppError('permission_denied','来源版本或权限已变化，请重新整理后核对。');
    if(targetId){
      const cycle=await db.postgres.query(`WITH RECURSIVE ancestors(id,revision,path) AS (
        SELECT $1::text,$2::integer,ARRAY[$1::text] UNION ALL
        SELECT d.dependency_id,d.dependency_revision,a.path||d.dependency_id FROM ancestors a JOIN source_dependencies d ON d.source_id=a.id AND d.revision=a.revision
        WHERE cardinality(a.path)<16 AND NOT d.dependency_id=ANY(a.path)) SELECT id FROM ancestors WHERE id=$3 LIMIT 1`,[dep.sourceId,dep.revision,targetId]);
      if(cycle.length)throw new AppError('invalid_argument','来源依赖会形成循环，请重新选择原始资料。');
    }
  }
}

/** Stage a new generation. Readers keep the active version until indexing finishes. */
export async function stageSourceVersion(db:PgDatabase,input:StageSourceInput):Promise<{sourceId:string;revision:number;generation:string;jobId:string}> {
  const identity=db.postgres.identity();if(!identity)throw new AppError('unauthenticated','无法确认当前账号的资料库权限。');
  if(!input.title.trim()||input.title.length>300||!input.body.trim()||input.body.length>2_000_000||!input.parts.length||input.parts.length>10000)throw new AppError('invalid_argument','知识标题、正文或分块数量无效。');
  return withWriteTransaction(db,async()=>{
    const sourceId=input.sourceId??randomUUID(),generation=randomUUID(),jobId=randomUUID();
    const existing=(await db.postgres.query<StoredSource & Record<string,unknown>>('SELECT * FROM platform_sources WHERE id=$1 FOR UPDATE',[sourceId]))[0];
    let revision=1;
    if(existing){
      if(existing.workspace_id!==identity.workspaceId||existing.kind!==input.kind||input.expectedRevision!==existing.current_revision)throw new AppError('invalid_argument','内容已更新，请读取最新版本后重新核对。',{httpStatus:409});
      if(!(await db.postgres.query<{allowed:boolean}>('SELECT knowpilot.can_edit_source($1) AS allowed',[sourceId]))[0]?.allowed)throw new AppError('permission_denied','不能编辑此知识。');
      if(existing.pending_generation){
        const prior=(await db.postgres.query<{status:string}>('SELECT status FROM index_outbox WHERE generation=$1',[existing.pending_generation]))[0];
        if(!input.replaceFailedGeneration||!prior||!['failed','cancelled'].includes(prior.status))throw new AppError('invalid_argument','已有发布正在处理，请等待或核对失败任务。',{httpStatus:409});
      }
      const maximum=(await db.postgres.query<{revision:number}>('SELECT max(revision) AS revision FROM source_versions WHERE source_id=$1',[sourceId]))[0]?.revision??existing.current_revision;
      revision=maximum+1;
    }else{
      await db.postgres.query(`INSERT INTO platform_sources(id,workspace_id,kind,owner_id,title,visibility,state) VALUES($1,$2,$3,$4,$5,$6,'draft')`,
        [sourceId,identity.workspaceId,input.kind,identity.userId,input.title.trim(),input.visibility]);
    }
    if(input.visibility==='workspace'&&!['admin','mentor'].includes(identity.role)){
      const approved=existing&&existing.state==='published'&&existing.visibility==='workspace'
       ?(await db.postgres.query<{metadata:Record<string,unknown>}>('SELECT metadata FROM source_versions WHERE source_id=$1 AND revision=$2',[sourceId,existing.current_revision]))[0]:undefined;
      if(input.kind!=='document'||!approved?.metadata['originalHash']||approved.metadata['originalHash']!==input.metadata['originalHash'])throw new AppError('permission_denied','共享到课题组需要导师或组内管理员核对。');
    }
    const dependencies=input.dependencies??(existing?await readVersionDependencies(db,sourceId,existing.current_revision):[]);
    await validateDependencies(db,dependencies,sourceId);
    if(input.parseId){const artifact=(await db.postgres.query<{source_id:string;workspace_id:string;quality:{state:string}}>('SELECT source_id,workspace_id,quality FROM source_parse_artifacts WHERE parse_id=$1',[input.parseId]))[0];if(!artifact||artifact.source_id!==sourceId||artifact.workspace_id!==identity.workspaceId||artifact.quality.state!=='ready')throw new AppError('invalid_argument','解析候选无效或未完成，未发布。');}
    await db.postgres.query(`INSERT INTO source_versions(source_id,revision,content_hash,body,metadata,author_id,parse_id) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)`,
      [sourceId,revision,hash(input.body),input.body,JSON.stringify({...input.metadata,title:input.title.trim(),visibility:input.visibility,dependencyCount:dependencies.length}),identity.userId,input.parseId??null]);
    for(let ordinal=0;ordinal<input.parts.length;ordinal++){
      const part=input.parts[ordinal]!;
      if(!part.body.trim()||part.body.length>50000)throw new AppError('invalid_argument','分块为空或超过单块上限。');
      const id=part.id??hash(JSON.stringify([sourceId,part.recordKind,ordinal,part.body]));
      await db.postgres.query(`INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind,embedding,embedding_model,embedding_dim,embedding_hash)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)`,[id,sourceId,revision,ordinal,part.body,JSON.stringify(part.locator),part.recordKind,
        part.vector?vecToBlob(part.vector):null,part.vectorModel??null,part.vector?.length??null,part.vector?embeddingHash(embeddingInput(input.title.trim(),part.body,part.locator)):null]);
      if(input.parseId)await db.postgres.query(`UPDATE source_parts SET parse_id=$4,parent_id=$5,source_ranges=$6::jsonb,parent_ranges=$7::jsonb,embedding_tokens=$8,retrieval_text=$9 WHERE source_id=$1 AND revision=$2 AND id=$3`,[sourceId,revision,id,input.parseId,part.locator['parentId']??null,JSON.stringify(part.locator['sourceRanges']??[]),JSON.stringify(part.locator['parentRanges']??[]),part.locator['embeddingTokens']??null,part.locator['retrievalText']??null]);
    }
    for(const dep of dependencies)await db.postgres.query('INSERT INTO source_dependencies(source_id,revision,dependency_id,dependency_revision) VALUES($1,$2,$3,$4)',[sourceId,revision,dep.sourceId,dep.revision]);
    await db.postgres.query(`UPDATE platform_sources SET pending_revision=$2,pending_generation=$3,updated_at=now() WHERE id=$1`,[sourceId,revision,generation]);
    await db.postgres.query(`INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,model_key,parse_id,retrieval_profile) VALUES($1,$2,$3,$4,$5,'upsert',$6,$7,$8)`,[jobId,identity.workspaceId,sourceId,revision,generation,input.modelKey,input.parseId??null,input.parseId?'rag-v2':null]);
    await db.postgres.query(`INSERT INTO platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES($1,$2,$3,'source.stage',$4,$5::jsonb)`,
      [randomUUID(),identity.workspaceId,identity.userId,sourceId,JSON.stringify({revision,generation,kind:input.kind})]);
    return {sourceId,revision,generation,jobId};
  });
}
