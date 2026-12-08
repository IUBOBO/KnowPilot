import { createHash, randomUUID } from 'node:crypto';
import type { ClientBase } from 'pg';
import type { AppConfig } from '../config.ts';
import { embeddingModelKey } from '../config.ts';
import { EMBED_DIM } from '../documents/embed.ts';
import { embeddingHash, embeddingInput } from './sources.ts';

/** Only the frozen SQLite import inventory is eligible; reruns never promote newer private uploads. */
export async function bootstrapLegacySources(owner:ClientBase,inventory:readonly {id:string;contentHash:string}[],config:AppConfig):Promise<{sources:number;parts:number;cachedVectors:number}> {
  let sources=0,parts=0,cachedVectors=0;
  for(const item of inventory){
    const document=(await owner.query<{id:string;workspace_id:string;title:string;content_hash:string;uploaded_by:string|null;file_name:string|null;index_version:string}>(`SELECT id,workspace_id,title,content_hash,uploaded_by,file_name,index_version FROM documents WHERE id=$1 AND status='ready'`,[item.id])).rows[0];
    if(!document||document.content_hash!==item.contentHash||(await owner.query('SELECT id FROM platform_sources WHERE id=$1',[document.id])).rowCount)continue;
    const chunks=(await owner.query<{id:string;ordinal:number;text:string;page:number|null;section_path:string|null;vec:Buffer|null}>(`SELECT c.id,c.ordinal,c.text,c.page,c.section_path,e.vec FROM doc_chunks c
      LEFT JOIN chunk_embeddings e ON e.chunk_id=c.id AND e.model=$2 AND e.dim=$3 WHERE c.doc_id=$1 ORDER BY c.ordinal`,[document.id,embeddingModelKey(config),EMBED_DIM])).rows;
    if(!chunks.length)continue;
    const curator=(await owner.query<{id:string}>(`SELECT u.id FROM users u JOIN workspace_memberships m ON m.user_id=u.id WHERE m.workspace_id=$1 AND m.status='active' AND u.status='active' AND m.role IN ('admin','mentor')
      ORDER BY (m.role='admin') DESC,u.created_at,u.id LIMIT 1`,[document.workspace_id])).rows[0];
    if(!curator)throw new Error('Legacy workspace has no active knowledge curator');
    const body=chunks.map(c=>c.text).join('\n\n'),contentHash=createHash('sha256').update(body).digest('hex'),generation=randomUUID();
    await owner.query('BEGIN');
    try{
      await owner.query(`INSERT INTO platform_sources(id,workspace_id,kind,owner_id,title,visibility,state,pending_revision,pending_generation) VALUES($1,$2,'document',$3,$4,'workspace','published',1,$5)`,
       [document.id,document.workspace_id,document.uploaded_by??curator.id,document.title,generation]);
      await owner.query(`INSERT INTO source_versions(source_id,revision,content_hash,body,metadata,author_id) VALUES($1,1,$2,$3,$4::jsonb,$5)`,
       [document.id,contentHash,body,JSON.stringify({title:document.title,visibility:'workspace',origin:'legacy-import',originalHash:document.content_hash,indexVersion:document.index_version,fileName:document.file_name,dependencyCount:0}),curator.id]);
      for(const chunk of chunks){
        const locator={chunkId:chunk.id,page:chunk.page,sectionPath:chunk.section_path?JSON.parse(chunk.section_path) as string[]:[]};
        await owner.query(`INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind,embedding,embedding_model,embedding_dim,embedding_hash)
         VALUES($1,$2,1,$3,$4,$5::jsonb,'document_chunk',$6,$7,$8,$9)`,[chunk.id,document.id,chunk.ordinal,chunk.text,JSON.stringify(locator),chunk.vec,
           chunk.vec?embeddingModelKey(config):null,chunk.vec?EMBED_DIM:null,chunk.vec?embeddingHash(embeddingInput(document.title,chunk.text,locator)):null]);
        parts++;if(chunk.vec)cachedVectors++;
      }
      await owner.query(`INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,model_key) VALUES($1,$2,$3,1,$4,'upsert',$5)`,[randomUUID(),document.workspace_id,document.id,generation,embeddingModelKey(config)]);
      await owner.query('COMMIT');sources++;
    }catch(error){await owner.query('ROLLBACK');throw error;}
  }
  return {sources,parts,cachedVectors};
}
