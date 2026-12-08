import assert from 'node:assert/strict';
import {writeFile,mkdir,copyFile} from 'node:fs/promises';
import {join,resolve,relative,dirname} from 'node:path';
import {Hono} from 'hono';
import {AppError,type AuthUser} from '@knowpilot/shared';
import {isolatedRagEnvironment} from './fixtures/rag/isolated.ts';
import {applyPlatformUpgrades} from '../apps/server/src/db/platform-upgrades.ts';
import {uploadDocument} from '../apps/server/src/documents/upload.ts';
import {createParseRequest,getParseRequest,processRagIngest,activateParseRequest,previewParseRequest,cancelParseRequest} from '../apps/server/src/documents/parse-jobs.ts';
import {claimDocumentIngestJob,withDocumentIngestLease} from '../apps/server/src/documents/ingest-jobs.ts';
import {IndexWorker} from '../apps/server/src/indexing/worker.ts';
import {embeddingInput,embeddingHash} from '../apps/server/src/indexing/sources.ts';
import {vecToBlob} from '../apps/server/src/documents/embed.ts';
import {documentRoutesV3} from '../apps/server/src/documents/routes-v3.ts';
import {loadParseArtifact} from '../apps/server/src/documents/structure/store.ts';
import {startDocumentIngestWorker} from '../apps/server/src/documents/ingest-worker.ts';
const e=await isolatedRagEnvironment('parse-jobs');
try{
 await e.owner.query('BEGIN');await applyPlatformUpgrades(e.owner);await e.owner.query('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app');await e.owner.query('COMMIT');
 await e.under(async()=>{
  const original='# 合成制度\n\n第七条：周末使用设备须完成培训，经负责人批准，且至少两人同行。\n\n涉及高压实验时，必须有值班教师在场，禁止独自操作。\n\n本文件只用于离线验收。';
  const upload=await uploadDocument(e.db,e.cfg,{file:new File([original],'synthetic-rule.md'),material:'rule',uploadedBy:e.user.id,consentConfirmedBy:null});
  const request=await createParseRequest(e.db,upload.documentId,{requestId:'stable-preview',profile:'regulation-v1',language:'ch',expectedRevision:0});
  assert.equal((await createParseRequest(e.db,upload.documentId,{requestId:'stable-preview',profile:'regulation-v1',language:'ch',expectedRevision:0})).id,request.id);
  await assert.rejects(createParseRequest(e.db,upload.documentId,{requestId:'stable-preview',profile:'paper-v1',language:'ch',expectedRevision:0}),/参数不同/);
  await assert.rejects(createParseRequest(e.db,upload.documentId,{requestId:'bad-policy',policy:{childTarget:256}}),/参数无效/);
  const job=await claimDocumentIngestJob(e.db);assert.equal(job?.documentId,upload.documentId);await withDocumentIngestLease(job!.lease,()=>processRagIngest(e.db,e.cfg,upload.documentId,job!.lease));
  assert.equal((await getParseRequest(e.db,request.id)).progress.state,'preview_ready');assert.equal((await e.db.postgres.query('SELECT id FROM platform_sources WHERE id=$1',[upload.documentId])).length,0,'preview does not publish new source');
  const preview=await previewParseRequest(e.db,e.cfg,request.id);assert.ok(preview.split.units.length);assert.ok(preview.ir.nodes.some(n=>n.text.includes('禁止独自操作')));assert.ok(preview.ir.spans.every(s=>s.pageIndex===null));
  const artifact=await loadParseArtifact(e.db,e.cfg,request.options.parseId),restoreRoot=join(e.folder,'restore-view'),restored=resolve(restoreRoot,artifact.row.artifact_uri);await mkdir(dirname(restored),{recursive:true});await copyFile(resolve(e.cfg.repoRoot,artifact.row.artifact_uri),restored);const restoredConfig={...e.cfg,documentArtifactSourceRoot:restoreRoot,documentArtifactRoot:resolve(restoreRoot,relative(e.cfg.repoRoot,e.cfg.documentArtifactRoot!))};assert.deepEqual((await loadParseArtifact(e.db,restoredConfig,request.options.parseId)).ir,preview.ir,'retained URI resolves under the restored root without changing code/model root');
  const staged=await activateParseRequest(e.db,e.cfg,request.id);assert.equal(staged.progress.state,'indexing');assert.equal((await e.db.postgres.query<{active_generation:string|null}>('SELECT active_generation FROM platform_sources WHERE id=$1',[upload.documentId]))[0]?.active_generation,null);
  // Unit vectors exercise atomic activation without pretending to test semantic quality.
  const parts=await e.db.postgres.query<{id:string;body:string;locator:Record<string,unknown>}>('SELECT id,body,locator FROM source_parts WHERE source_id=$1 AND record_kind=\'document_child\'',[upload.documentId]),vector=new Float32Array(1024);vector[0]=1;
  for(const p of parts)await e.db.postgres.query('UPDATE source_parts SET embedding=$3,embedding_model=$4,embedding_dim=1024,embedding_hash=$5 WHERE source_id=$1 AND id=$2',[upload.documentId,p.id,vecToBlob(vector),e.vectors.model.key,embeddingHash(embeddingInput('synthetic-rule',p.body,p.locator))]);
  const sourceTitle=(await e.db.postgres.query<{title:string}>('SELECT title FROM platform_sources WHERE id=$1',[upload.documentId]))[0]!.title;
  for(const p of parts)await e.db.postgres.query('UPDATE source_parts SET embedding_hash=$3 WHERE source_id=$1 AND id=$2',[upload.documentId,p.id,embeddingHash(embeddingInput(sourceTitle,p.body,p.locator))]);
  const worker=new IndexWorker(e.db,e.cfg,{vectors:e.vectors}),index=await worker.claim();assert.equal(index?.job_id,staged.progress.jobId);assert.equal(await worker.process(index!),'activated');assert.equal((await getParseRequest(e.db,request.id)).progress.state,'ready');
  const before=(await e.db.postgres.query('SELECT current_revision,active_generation,active_parse_id FROM platform_sources WHERE id=$1',[upload.documentId]))[0];
  const second=await createParseRequest(e.db,upload.documentId,{requestId:'cancel-before-parse',expectedRevision:1});assert.equal((await cancelParseRequest(e.db,second.id)).progress.state,'cancelled');assert.deepEqual((await e.db.postgres.query('SELECT current_revision,active_generation,active_parse_id FROM platform_sources WHERE id=$1',[upload.documentId]))[0],before);
  const third=await createParseRequest(e.db,upload.documentId,{requestId:'cancel-index',expectedRevision:1}),parseJob=await claimDocumentIngestJob(e.db);await withDocumentIngestLease(parseJob!.lease,()=>processRagIngest(e.db,e.cfg,upload.documentId,parseJob!.lease));const pending=await activateParseRequest(e.db,e.cfg,third.id);assert.equal(pending.progress.state,'indexing');await cancelParseRequest(e.db,third.id);assert.deepEqual((await e.db.postgres.query('SELECT current_revision,active_generation,active_parse_id FROM platform_sources WHERE id=$1',[upload.documentId]))[0],before);assert.equal((await e.db.postgres.query<{status:string}>('SELECT status FROM index_outbox WHERE id=$1',[pending.progress.jobId]))[0]?.status,'cancelled');
  const app=new Hono<{Variables:{user:AuthUser|null}}>();app.onError((error,c)=>c.json({error:error.message},error instanceof AppError?error.httpStatus as 400:500));app.use('*',async(c,next)=>{c.set('user',e.user);await next();});app.route('/api/v3',documentRoutesV3(e.db,e.cfg));assert.equal((await app.request('/api/v3/parse-jobs/'+request.id)).status,400);assert.equal((await app.request('/api/v3/parse-jobs/'+request.id,{headers:{'x-knowpilot-protocol':'3'}})).status,200);
  const reused=await createParseRequest(e.db,upload.documentId,{requestId:'reuse-ir-policy',reuseRequestId:request.id,profile:'regulation-v1',language:'ch',policy:{childTarget:128,childMax:384,childMin:64,parentTarget:600,parentMax:2000,overlap:0}}),reuseJob=await claimDocumentIngestJob(e.db);await withDocumentIngestLease(reuseJob!.lease,()=>processRagIngest(e.db,e.cfg,upload.documentId,reuseJob!.lease));const resplit=await previewParseRequest(e.db,e.cfg,reused.id);assert.equal(resplit.ir.parseId,preview.ir.parseId);assert.deepEqual(resplit.ir.nodes,preview.ir.nodes);assert.notEqual(resplit.split.policyHash,preview.split.policyHash);await cancelParseRequest(e.db,reused.id);
  const unrelated=(await e.owner.query("SELECT count(*)::integer AS n FROM document_ingest_jobs WHERE status IN ('QUEUED','PROCESSING','INDEXING') AND document_id<>$1",[upload.documentId])).rows[0].n;assert.equal(unrelated,0,'global worker check refuses unrelated pending fixture jobs');
  const dispatched=await createParseRequest(e.db,upload.documentId,{requestId:'actual-worker-in-legacy',profile:'regulation-v1',language:'ch'}),stopWorker=startDocumentIngestWorker(e.db,e.cfg);try{for(let attempt=0;attempt<40;attempt++){const status=await getParseRequest(e.db,dispatched.id);if(status.progress.state==='preview_ready')break;if(status.progress.state==='failed')throw Error(status.progress.message);await new Promise(r=>setTimeout(r,250));}assert.equal((await getParseRequest(e.db,dispatched.id)).progress.state,'preview_ready','manual v3 jobs use the actual new worker while default retrieval stays legacy');assert.deepEqual((await e.db.postgres.query('SELECT current_revision,active_generation,active_parse_id FROM platform_sources WHERE id=$1',[upload.documentId]))[0],before);}finally{await stopWorker();}await cancelParseRequest(e.db,dispatched.id);
  await e.peerUnder(()=>assert.rejects(getParseRequest(e.db,request.id),/不存在或不可访问/));
 });
 await writeFile(join(e.folder,'result.json'),JSON.stringify({status:'PASS',checks:['reuse_ingest_lease','idempotency','strict_split_policy','preview_not_publish','true_md_structure','atomic_activate','cancel_before_parse','cancel_index_keeps_three_pointers','protocol_opt_in','cross_group_denied'],semanticVectors:'synthetic_unit_vectors',cloudCalls:0},null,2));console.log('PASS parse jobs: reuse leases, preview, activation/cancel, idempotency, protocol and original data');
}finally{await e.close();}
