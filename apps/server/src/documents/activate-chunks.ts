import {INDEX_VERSION,segmentForIndex} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {invalidateVectorCache} from './vector.ts';

/** Runs in the Qdrant-ack activation transaction. Old raw chunks remain live until this point. */
export async function activateDocumentChunks(db:PgDatabase,id:string,revision:number){
 const doc=(await db.postgres.query<{title:string;material:string;file_name:string;index_version:number}>('SELECT title,material,file_name,index_version FROM documents WHERE id=$1 FOR UPDATE',[id]))[0];
 if(!doc)throw new Error('Document disappeared before chunk activation');
 const parts=await db.postgres.query<{id:string;body:string;ordinal:number;locator:Record<string,unknown>;embedding:Uint8Array|null;embedding_model:string|null;embedding_dim:number|null}>("SELECT id,body,ordinal,locator,embedding,embedding_model,embedding_dim FROM source_parts WHERE source_id=$1 AND revision=$2 AND (record_kind='document_compat' OR parse_id IS NULL) ORDER BY ordinal",[id,revision]);
 await db.postgres.query(`INSERT INTO archived_doc_chunks(id,doc_id,ordinal,text,page,section_path,index_version,doc_title,material,file_name,archived_at)
  SELECT c.id,c.doc_id,c.ordinal,c.text,c.page,c.section_path,$2,$3,$4,$5,$6 FROM doc_chunks c WHERE c.doc_id=$1 AND NOT(c.id=ANY($7::text[])) ON CONFLICT DO NOTHING`,[id,doc.index_version,doc.title,doc.material,doc.file_name,new Date().toISOString(),parts.map(p=>p.id)]);
 await db.postgres.query('DELETE FROM doc_chunks WHERE doc_id=$1',[id]);
 for(const [ordinal,p]of parts.entries()){
  await db.postgres.query(`INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[p.id,id,ordinal,p.body,segmentForIndex(p.body),p.locator['page']??null,p.locator['tokenCount']??Math.ceil(p.body.length/2),JSON.stringify(p.locator['sectionPath']??[])]);
  if(p.embedding&&p.embedding_model&&p.embedding_dim)await db.postgres.query(`INSERT INTO chunk_embeddings(chunk_id,model,dim,vec,created_at) VALUES($1,$2,$3,$4,$5)`,[p.id,p.embedding_model,p.embedding_dim,p.embedding,new Date().toISOString()]);
 }
 await db.postgres.query("UPDATE documents SET index_version=$2,status='ready' WHERE id=$1",[id,INDEX_VERSION]);invalidateVectorCache();
}
