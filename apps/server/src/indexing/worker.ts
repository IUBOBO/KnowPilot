import {activateDocumentChunks} from '../documents/activate-chunks.ts';
import { randomUUID } from 'node:crypto';
import { AppError } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import { embeddingModelKey } from '../config.ts';
import { PgDatabase } from '../db/pg-database.ts';
import { asPersistedJobOwner } from '../db/application.ts';
import { withWriteTransaction } from '../db/index.ts';
import { blobToVec, embedTexts, vecToBlob, EMBED_DIM, isModelReady } from '../documents/embed.ts';
import { KnowledgeVectorIndex, pointId } from './qdrant.ts';
import type { StoredSource } from './sources.ts';
import { validateDependencies, embeddingInput, embeddingHash } from './sources.ts';
import { revalidateWorkspaceContext } from '../workspaces/context.ts';
import { PgWorkspaceAccessStore } from '../workspaces/postgres-store.ts';

export interface ClaimedIndexJob extends Record<string,unknown> {
  job_id:string;workspace_id:string;actor_id:string;source_id:string;revision:number;generation:string;
  action:'upsert'|'delete';model_key:string;collection_name:string|null;lease_token:string;attempt:number;
}
type Part={id:string;body:string;locator:Record<string,unknown>;record_kind:string;embedding:Uint8Array|null;embedding_model:string|null;embedding_dim:number|null;embedding_hash:string|null};
type Version={body:string;content_hash:string;metadata:Record<string,unknown>};

export class IndexWorker {
  readonly vectors:KnowledgeVectorIndex;
  constructor(readonly db:PgDatabase,readonly config:AppConfig,options?:{vectors?:KnowledgeVectorIndex;afterVectorWrite?:()=>Promise<void>}){
    this.vectors=options?.vectors??new KnowledgeVectorIndex(process.env['QDRANT_URL']??'http://127.0.0.1:16333',{key:embeddingModelKey(config),dimensions:EMBED_DIM});
    this.afterVectorWrite=options?.afterVectorWrite;
  }
  private readonly afterVectorWrite:(()=>Promise<void>)|undefined;
  async claim():Promise<ClaimedIndexJob|undefined>{return (await this.db.postgres.query<ClaimedIndexJob>('SELECT * FROM knowpilot.claim_index_job()'))[0];}
  async process(job:ClaimedIndexJob):Promise<'activated'|'superseded'>{
    if(job.action==='delete'){
      const generations=await this.db.postgres.query<{generation:string;collection_name:string}>('SELECT * FROM knowpilot.index_cleanup_generations($1,$2)',[job.job_id,job.lease_token]);
      for(const generation of generations)await this.vectors.removeMappedGeneration(generation.collection_name,job.workspace_id,job.source_id,generation.generation);
      await this.db.postgres.query('SELECT knowpilot.complete_index_cleanup($1,$2)',[job.job_id,job.lease_token]);
      return 'activated';
    }
    if(job.model_key!==this.vectors.model.key)throw new AppError('invalid_argument','索引模型版本不可用。');
    return asPersistedJobOwner(this.db,job.actor_id,job.workspace_id,async()=>{
      const source=(await this.db.postgres.query<StoredSource & Record<string,unknown>>('SELECT * FROM platform_sources WHERE id=$1',[job.source_id]))[0];
      if(!source||source.state==='deleted'||source.state==='withdrawn'||source.pending_generation!==job.generation||source.pending_revision!==job.revision)return this.supersede(job);
      const current=(await this.db.postgres.query<Version & Record<string,unknown>>('SELECT body,content_hash,metadata FROM source_versions WHERE source_id=$1 AND revision=$2',[job.source_id,job.revision]))[0];
      if(!current)throw new AppError('not_found','索引源版本不存在或不可读取。');
      const title=String(current.metadata['title']??source.title),diagnostics:string[]=[];
      const visibility=source.active_generation&&job.revision===source.current_revision?source.visibility:String(current.metadata['visibility']??source.visibility);
      const role=this.db.postgres.identity()!.role;
      if(visibility==='workspace'&&!['admin','mentor'].includes(role)){
        const approved=(await this.db.postgres.query<{metadata:Record<string,unknown>}>('SELECT metadata FROM source_versions WHERE source_id=$1 AND revision=$2',[source.id,source.current_revision]))[0];
        if(source.kind!=='document'||source.state!=='published'||!approved?.metadata['originalHash']||approved.metadata['originalHash']!==current.metadata['originalHash'])throw new AppError('permission_denied','发布权限已变化，请交由课题组审核。');
      }
      const dependencies=await this.db.postgres.query<{sourceId:string;revision:number;contentHash:string}>(`SELECT d.dependency_id AS "sourceId",d.dependency_revision AS revision,v.content_hash AS "contentHash"
       FROM source_dependencies d JOIN source_versions v ON v.source_id=d.dependency_id AND v.revision=d.dependency_revision WHERE d.source_id=$1 AND d.revision=$2`,[source.id,job.revision]);
      await validateDependencies(this.db,dependencies,source.id);
      if(dependencies.length!==Number(current.metadata['dependencyCount']??0)||!(await this.db.postgres.query<{ok:boolean}>('SELECT knowpilot.dependencies_are_current($1,$2) AS ok',[source.id,job.revision]))[0]?.ok)throw new AppError('permission_denied','完整来源集合已变化，未继续建立派生索引。');
      const parts=await this.db.postgres.query<Part & Record<string,unknown>>("SELECT id,body,locator,record_kind,embedding,embedding_model,embedding_dim,embedding_hash FROM source_parts WHERE source_id=$1 AND revision=$2 AND record_kind<>'document_compat' ORDER BY ordinal",[source.id,job.revision]);
      if(!parts.length)throw new Error('Source version has no searchable parts');
      const missing=parts.filter(p=>!p.embedding||p.embedding_model!==job.model_key||p.embedding_dim!==this.vectors.model.dimensions||p.embedding_hash!==embeddingHash(embeddingInput(title,p.body,p.locator)));
      for(const p of missing){p.embedding=null;}
      if(missing.length){
        if(!isModelReady(this.config))diagnostics.push('vector_model_unavailable');
        else {
        for(let offset=0;offset<missing.length;offset+=4){
          await this.renew(job);
          const batch=missing.slice(offset,offset+4);
          let vectors:Float32Array[];
          try{vectors=await embedTexts(this.config,batch.map(p=>embeddingInput(title,p.body,p.locator)));}
          catch{diagnostics.push('vector_embedding_failed');break;}
          for(let i=0;i<batch.length;i++){
            const p=batch[i]!,vector=vectors[i];if(!vector)throw new Error('Embedding batch is incomplete');
            await this.db.postgres.query('UPDATE source_parts SET embedding=$4,embedding_model=$5,embedding_dim=$6,embedding_hash=$7 WHERE source_id=$1 AND revision=$2 AND id=$3',
             [source.id,job.revision,p.id,vecToBlob(vector),job.model_key,vector.length,embeddingHash(embeddingInput(title,p.body,p.locator))]);
            p.embedding=vecToBlob(vector);p.embedding_model=job.model_key;p.embedding_dim=vector.length;
          }
        }
        }
      }
      const denseCount=parts.filter(p=>p.embedding!==null).length;
      if(current.metadata['parseId']&&denseCount<parts.length)throw new AppError('upstream_unavailable','新版文档的向量尚未完整建立；保留候选和原正式版本，稍后重试。');
      if(denseCount<parts.length){
        diagnostics.push('vector_partial');
        const old=source.active_generation?(await this.db.postgres.query<{dense_count:number}>('SELECT dense_count FROM index_outbox WHERE generation=$1',[source.active_generation]))[0]:undefined;
        if(old&&old.dense_count>0)throw new Error('New dense generation is incomplete; active generation is retained');
      }
      await this.renew(job);
      await revalidateWorkspaceContext(this.db.postgres.identity()!,new PgWorkspaceAccessStore(this.db.postgres));
      const mapped=await this.db.postgres.query(`UPDATE index_outbox SET collection_name=$3 WHERE id=$1 AND lease_token=$2 AND status='processing' RETURNING id`,[job.job_id,job.lease_token,this.vectors.collection(job.workspace_id)]);
      if(!mapped.length)throw new AppError('invalid_argument','索引任务已被替代。',{httpStatus:409});
      await this.vectors.upsert(job.workspace_id,parts.map(p=>({id:pointId(source.id,p.id,job.generation,job.model_key),sourceId:source.id,partId:p.id,
       revision:job.revision,generation:job.generation,kind:source.kind,text:embeddingInput(title,p.body,p.locator),...(p.embedding?{vector:[...blobToVec(p.embedding,p.embedding_dim!)]}: {})})),async()=>{
         await this.renew(job);await revalidateWorkspaceContext(this.db.postgres.identity()!,new PgWorkspaceAccessStore(this.db.postgres));
       });
      await this.afterVectorWrite?.();
      return withWriteTransaction(this.db,async()=>{
        const receipt=(await this.db.postgres.query('SELECT id FROM index_outbox WHERE id=$1 AND lease_token=$2 AND status=\'processing\' AND lease_until>now() FOR UPDATE',[job.job_id,job.lease_token]))[0];
        if(!receipt)throw new AppError('invalid_argument','索引任务执行权已变化，未激活本次写入。',{httpStatus:409});
        await revalidateWorkspaceContext(this.db.postgres.identity()!,new PgWorkspaceAccessStore(this.db.postgres));
        await validateDependencies(this.db,dependencies,source.id);
        if(!(await this.db.postgres.query<{ok:boolean}>('SELECT knowpilot.dependencies_are_current($1,$2) AS ok',[source.id,job.revision]))[0]?.ok)throw new AppError('permission_denied','来源已变化，未激活索引。');
        const allowed=(await this.db.postgres.query<{ok:boolean}>('SELECT knowpilot.can_edit_source($1) AS ok',[source.id]))[0]?.ok;
        if(!allowed)throw new AppError('permission_denied','索引激活前权限已变化。');
        const parseId=typeof current.metadata['parseId']==='string'?current.metadata['parseId']:null;
        if(parseId){const artifact=(await this.db.postgres.query<{source_id:string;quality:{state:string};original_hash:string}>('SELECT source_id,quality,original_hash FROM source_parse_artifacts WHERE parse_id=$1',[parseId]))[0];const doc=(await this.db.postgres.query<{content_hash:string}>('SELECT content_hash FROM documents WHERE id=$1',[source.id]))[0];if(!artifact||artifact.source_id!==source.id||artifact.quality.state!=='ready'||artifact.original_hash!==doc?.content_hash)throw new AppError('invalid_argument','解析或原件已变化，未激活。',{httpStatus:409});}
        const activated=await this.db.postgres.query(`UPDATE platform_sources SET active_generation=$3,current_revision=$2,active_parse_id=$9,pending_revision=NULL,pending_generation=NULL,
          state='published',title=$4,visibility=$5,updated_at=now() WHERE id=$1 AND pending_revision=$2 AND pending_generation=$3 AND state NOT IN ('deleted','withdrawn')
          AND current_revision=$6 AND active_generation IS NOT DISTINCT FROM $7 AND active_parse_id IS NOT DISTINCT FROM $8 RETURNING id`,
          [source.id,job.revision,job.generation,String(current.metadata['title']??source.title),visibility,source.current_revision,source.active_generation,source.active_parse_id??null,parseId]);
        if(!activated.length)return this.supersede(job);
        if(parseId){if(source.active_parse_id&&source.active_parse_id!==parseId)await this.db.postgres.query("UPDATE source_parse_artifacts SET status='archived' WHERE parse_id=$1",[source.active_parse_id]);await this.db.postgres.query("UPDATE source_parse_artifacts SET status='active' WHERE parse_id=$1",[parseId]);}
        if(source.kind==='document'&&(parseId||current.metadata['chunkPreviewId']&&job.revision!==source.current_revision))await activateDocumentChunks(this.db,source.id,job.revision);
        for(const part of parts)await this.db.postgres.query(`INSERT INTO index_points(point_id,workspace_id,source_id,revision,part_id,generation,model_key,collection_name)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(point_id) DO NOTHING`,
          [pointId(source.id,part.id,job.generation,job.model_key),job.workspace_id,source.id,job.revision,part.id,job.generation,job.model_key,this.vectors.collection(job.workspace_id)]);
        await this.db.postgres.query(`UPDATE index_outbox SET status='completed',collection_name=$3,lease_token=NULL,lease_until=NULL,error_code=NULL,diagnostics=$4::jsonb,point_count=$5,dense_count=$6,updated_at=now() WHERE id=$1 AND lease_token=$2`,
          [job.job_id,job.lease_token,this.vectors.collection(job.workspace_id),JSON.stringify([...new Set(diagnostics)]),parts.length,denseCount]);
        await this.db.postgres.query(`INSERT INTO platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES($1,$2,$3,'index.activate',$4,$5::jsonb)`,
          [randomUUID(),job.workspace_id,job.actor_id,source.id,JSON.stringify({revision:job.revision,generation:job.generation,parts:parts.length})]);
        return 'activated';
      });
    });
  }
  async renew(job:ClaimedIndexJob):Promise<void>{
    const rows=await this.db.postgres.query(`UPDATE index_outbox SET lease_until=now()+interval '2 minutes',updated_at=now() WHERE id=$1 AND lease_token=$2 AND status='processing' AND lease_until>now() RETURNING id`,[job.job_id,job.lease_token]);
    if(!rows.length)throw new AppError('invalid_argument','索引任务已失去执行权。',{httpStatus:409});
  }
  private async supersede(job:ClaimedIndexJob):Promise<'superseded'>{
    await this.db.postgres.query(`UPDATE index_outbox SET status='superseded',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2`,[job.job_id,job.lease_token]);
    if((await this.vectors.client.collectionExists(this.vectors.collection(job.workspace_id))).exists)await this.vectors.removeGeneration(job.workspace_id,job.source_id,job.generation);
    return 'superseded';
  }
  async once():Promise<boolean>{
    const job=await this.claim();if(!job)return false;
    try{await this.process(job);}catch(error){
      const reason=error instanceof AppError&&error.code==='permission_denied'?'actor_revoked':job.model_key!==this.vectors.model.key?'model_unavailable':'index_failed';
      await this.db.postgres.query('SELECT knowpilot.fail_index_job($1,$2,$3)',[job.job_id,job.lease_token,reason]);
      console.warn('索引任务未完成',{jobId:job.job_id,code:reason});
    }
    return true;
  }
}

export function startIndexWorker(worker:IndexWorker):()=>Promise<void>{
  let stopped=false,active:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>;
  const tick=async()=>{try{await worker.once();}catch{console.warn('索引服务暂不可用，将稍后重试。');}finally{if(!stopped)timer=setTimeout(()=>{active=tick();},500).unref();}};
  active=tick();
  return async()=>{stopped=true;clearTimeout(timer);await active;};
}
