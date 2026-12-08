import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';
import { stageSourceVersion } from '../indexing/sources.ts';
import { embeddingModelKey,type AppConfig } from '../config.ts';
import { blobToVec,EMBED_DIM } from './embed.ts';

/** Called inside the raw-document publication transaction. Outbox and chunks commit together. */
export async function stageDocumentSource(db:Db,cfg:AppConfig,id:string):Promise<void>{
  if(!(db instanceof PgDatabase))return;
  const doc=(await db.postgres.query<{title:string;content_hash:string;file_name:string;index_version:number}>('SELECT title,content_hash,file_name,index_version FROM documents WHERE id=$1',[id]))[0];
  if(!doc)throw new Error('Document publication disappeared');
  const prior=(await db.postgres.query<{current_revision:number;visibility:'private'|'workspace'}>('SELECT current_revision,visibility FROM platform_sources WHERE id=$1',[id]))[0];
  const chunks=await db.postgres.query<{id:string;text:string;page:number|null;section_path:string|null;vec:Uint8Array|null}>(`SELECT c.id,c.text,c.page,c.section_path,e.vec FROM doc_chunks c LEFT JOIN chunk_embeddings e ON e.chunk_id=c.id AND e.model=$2 AND e.dim=$3 WHERE c.doc_id=$1 ORDER BY c.ordinal`,[id,embeddingModelKey(cfg),EMBED_DIM]);
  await stageSourceVersion(db,{sourceId:id,kind:'document',title:doc.title,body:chunks.map(c=>c.text).join('\n\n'),visibility:prior?.visibility??'private',
    ...(prior?{expectedRevision:prior.current_revision}:{}),replaceFailedGeneration:true,modelKey:embeddingModelKey(cfg),
    metadata:{originalHash:doc.content_hash,fileName:doc.file_name,indexVersion:doc.index_version},parts:chunks.map(c=>({id:c.id,body:c.text,recordKind:'document_chunk',
      locator:{chunkId:c.id,page:c.page,sectionPath:c.section_path?JSON.parse(c.section_path) as string[]:[]},...(c.vec?{vector:blobToVec(c.vec,EMBED_DIM),vectorModel:embeddingModelKey(cfg)}:{})}))});
}
