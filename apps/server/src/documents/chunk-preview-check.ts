import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Client} from 'pg';
import {DEFAULT_CHUNK_CONFIG,type AuthUser} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {asWorkspaceUser} from '../db/application.ts';
import {stageSourceVersion,embeddingInput,embeddingHash} from '../indexing/sources.ts';
import {IndexWorker} from '../indexing/worker.ts';
import type {KnowledgeVectorIndex} from '../indexing/qdrant.ts';
import {vecToBlob} from './embed.ts';
import {previewDocumentChunks,confirmDocumentChunks,cancelDocumentChunks} from './chunk-preview.ts';

export async function checkChunkPreview(db:PgDatabase,owner:Client,cfg:AppConfig,user:AuthUser,workspace:string,vectors:KnowledgeVectorIndex){
 const dir=join(cfg.repoRoot,'tmp/checks/chunk-preview-'+Date.now());await mkdir(dir,{recursive:true});
 const text='合成分块验收资料，仅用于软件测试。'.repeat(100),path=join(dir,'fixture.txt'),hash=createHash('sha256').update(text).digest('hex');await writeFile(path,text);
 const config={...cfg,uploadDir:dir,documentSourceRoot:dir,embedModelDir:'fixture-missing-model'},under=<T>(f:()=>Promise<T>)=>asWorkspaceUser(db,user,workspace,f),worker=new IndexWorker(db,config,{vectors});
 const staged=await under(async()=>{
  await db.postgres.query(`INSERT INTO documents(id,material,title,file_name,content_hash,source_path,uploaded_by,status,created_at) VALUES('check-rechunk','M-PAPER','合成分块','fixture.txt',$1,'fixture.txt',$2,'ready',$3)`,[hash,user.id,new Date().toISOString()]);
  await db.postgres.query(`INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES('rechunk-old','check-rechunk',0,$1,$1,NULL,500,'[]')`,[text]);
  return stageSourceVersion(db,{sourceId:'check-rechunk',kind:'document',title:'合成分块',body:text,metadata:{originalHash:hash,fileName:'fixture.txt'},visibility:'private',modelKey:vectors.model.key,parts:[{id:'rechunk-old',body:text,recordKind:'document_chunk',locator:{chunkId:'rechunk-old',page:null,sectionPath:[]},vector:new Float32Array([1,0,0,0]),vectorModel:vectors.model.key}]});
 });
 const first=await worker.claim();assert.equal(first?.job_id,staged.jobId);await worker.process(first!);
 const input={...DEFAULT_CHUNK_CONFIG,cjkMaxChars:200,minChars:20};
 const cancelled=await under(()=>previewDocumentChunks(db,config,'check-rechunk',input));assert.ok(cancelled.chunkCount>1);
 await under(()=>cancelDocumentChunks(db,cancelled.previewId));await assert.rejects(under(()=>confirmDocumentChunks(db,config,cancelled.previewId)));
 assert.equal((await owner.query("SELECT count(*)::integer AS n FROM doc_chunks WHERE doc_id='check-rechunk'")).rows[0].n,1);
 const preview=await under(()=>previewDocumentChunks(db,config,'check-rechunk',input));
 const confirmed=await under(()=>confirmDocumentChunks(db,config,preview.previewId)) as {jobId:string;sourceId:string;revision:number};
 assert.deepEqual(await under(()=>confirmDocumentChunks(db,config,preview.previewId)),confirmed);
 await owner.query('UPDATE index_outbox SET model_key=$2 WHERE id=$1',[confirmed.jobId,vectors.model.key]);const failed=await worker.claim();assert.equal(failed?.job_id,confirmed.jobId);
 await assert.rejects(worker.process(failed!),/active generation is retained/);
 assert.equal((await owner.query("SELECT current_revision FROM platform_sources WHERE id='check-rechunk'")).rows[0].current_revision,1);
 assert.equal((await owner.query("SELECT count(*)::integer AS n FROM doc_chunks WHERE doc_id='check-rechunk'")).rows[0].n,1);
 const parts=(await owner.query('SELECT id,body,locator FROM source_parts WHERE source_id=$1 AND revision=$2',[confirmed.sourceId,confirmed.revision])).rows;
 for(const p of parts)await owner.query('UPDATE source_parts SET embedding=$3,embedding_model=$4,embedding_dim=4,embedding_hash=$5 WHERE source_id=$1 AND revision=$2 AND id=$6',[confirmed.sourceId,confirmed.revision,vecToBlob(new Float32Array([1,0,0,0])),vectors.model.key,embeddingHash(embeddingInput('合成分块',p.body,p.locator)),p.id]);
 await owner.query("UPDATE index_outbox SET status='queued',lease_token=NULL,lease_until=NULL WHERE id=$1",[confirmed.jobId]);const retried=await worker.claim();assert.equal(retried?.job_id,confirmed.jobId);await worker.process(retried!);
 assert.equal((await owner.query("SELECT count(*)::integer AS n FROM doc_chunks WHERE doc_id='check-rechunk'")).rows[0].n,preview.chunkCount);
 assert.equal((await owner.query("SELECT count(*)::integer AS n FROM archived_doc_chunks WHERE id='rechunk-old'")).rows[0].n,1);
 assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),hash);
 console.log('PASS: chunk preview/cancel/idempotent confirmation, dense failure preserves active/raw chunks, acknowledgment switches atomically, old citation archived, original unchanged.');
}
