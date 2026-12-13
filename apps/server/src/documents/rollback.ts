import {AppError} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {embeddingModelKey} from '../config.ts';
import {withWriteTransaction} from '../db/index.ts';
import {stageSourceVersion} from '../indexing/sources.ts';
import {readVersionDependencies} from '../retrieval/history-dependencies.ts';
import {blobToVec} from './embed.ts';
/** Re-publish retained data as a new revision; never overwrite later writes with an old dump. */
export async function rollbackDocumentVersion(db:PgDatabase,cfg:AppConfig,id:string,input:{expectedRevision:number;targetRevision:number;expectedGeneration:string}){
 if(!Number.isInteger(input.expectedRevision)||!Number.isInteger(input.targetRevision)||input.targetRevision<1||input.targetRevision>=input.expectedRevision||typeof input.expectedGeneration!=='string')throw new AppError('invalid_argument','回退版本或正式索引标识无效。');
 return withWriteTransaction(db,async()=>{
  const source=(await db.postgres.query<{current_revision:number;active_generation:string;active_parse_id:string|null;visibility:'private'|'workspace';content_hash:string}>(`SELECT s.current_revision,s.active_generation,s.active_parse_id,s.visibility,d.content_hash FROM platform_sources s JOIN documents d ON d.id=s.id WHERE s.id=$1 AND s.kind='document' AND s.state='published' AND knowpilot.can_edit_source(s.id) AND s.pending_generation IS NULL FOR UPDATE OF s`,[id]))[0];
  if(!source||source.current_revision!==input.expectedRevision||source.active_generation!==input.expectedGeneration)throw new AppError('invalid_argument','正式版本已变化或存在未完成任务，未回退。',{httpStatus:409});
  const version=(await db.postgres.query<{body:string;metadata:Record<string,unknown>;parse_id:string|null}>('SELECT body,metadata,parse_id FROM source_versions WHERE source_id=$1 AND revision=$2',[id,input.targetRevision]))[0];
  if(!version||version.metadata['originalHash']!==source.content_hash)throw new AppError('invalid_argument','该历史版本的原件与当前文档不同，不能直接切换。');
  const parts=await db.postgres.query<{id:string;body:string;locator:Record<string,unknown>;record_kind:string;embedding:Uint8Array|null;embedding_model:string|null;embedding_dim:number|null}>('SELECT id,body,locator,record_kind,embedding,embedding_model,embedding_dim FROM source_parts WHERE source_id=$1 AND revision=$2 ORDER BY ordinal',[id,input.targetRevision]);if(!parts.length)throw new AppError('not_found','历史分块没有保留。');
  const dependencies=await readVersionDependencies(db,id,input.targetRevision);
  return stageSourceVersion(db,{sourceId:id,kind:'document',title:String(version.metadata['title']??'文档'),body:version.body,dependencies,metadata:{...version.metadata,rollbackFromRevision:input.expectedRevision,rollbackTargetRevision:input.targetRevision,expectedActiveGeneration:source.active_generation,expectedActiveParseId:source.active_parse_id},visibility:source.visibility,expectedRevision:source.current_revision,...(version.parse_id?{parseId:version.parse_id}:{}),modelKey:embeddingModelKey(cfg),parts:parts.map(p=>({id:p.id,body:p.body,recordKind:p.record_kind,locator:p.locator,...(p.embedding&&p.embedding_model&&p.embedding_dim?{vector:blobToVec(p.embedding,p.embedding_dim),vectorModel:p.embedding_model}:{})}))});
 });
}
