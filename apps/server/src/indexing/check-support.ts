import {checkResearchKnowledge} from '../agent/knowledge-retrieval-check.ts';
import {checkChunkPreview} from '../documents/chunk-preview-check.ts';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import type { Client } from 'pg';
import type { AuthUser } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import type { PgDatabase } from '../db/pg-database.ts';
import { asWorkspaceUser } from '../db/application.ts';
import { KnowledgeVectorIndex, pointId } from './qdrant.ts';
import { IndexWorker } from './worker.ts';
import { stageSourceVersion, type StageSourceInput } from './sources.ts';
import { checkUnifiedRetrieval } from '../retrieval/check-support.ts';
import { checkKnowledgeWorkflow } from '../knowledge/workflow-check.ts';

export async function checkIndexWorkflow(db:PgDatabase,owner:Client,config:AppConfig,admin:AuthUser,alpha:string,beta:string,peer:AuthUser):Promise<void>{
  const vectors=new KnowledgeVectorIndex(process.env['KNOWPILOT_TEST_QDRANT_URL']??'http://127.0.0.1:16333',{key:'synthetic-index-v1',dimensions:4},'knowpilot_workflow_'+randomUUID().replaceAll('-','').slice(0,12));
  const worker=new IndexWorker(db,config,{vectors});
  const under=<T>(workspace:string,run:()=>Promise<T>)=>asWorkspaceUser(db,admin,workspace,run);
  const input=(body:string):StageSourceInput=>({kind:'document',title:'合成知识',body,metadata:{},visibility:'workspace',modelKey:vectors.model.key,
    parts:[{id:'section-'+createHash('sha256').update(body).digest('hex').slice(0,12),body,locator:{chunkId:'section-'+createHash('sha256').update(body).digest('hex').slice(0,12),page:1,sectionPath:['正文']},recordKind:'document_chunk',vector:new Float32Array([1,0,0,0]),vectorModel:vectors.model.key}]});
  try{
    const first=await under(alpha,()=>stageSourceVersion(db,input('第一版合成知识')));
    const claimed=await worker.claim();assert.equal(claimed?.job_id,first.jobId);
    const interrupted=new IndexWorker(db,config,{vectors,afterVectorWrite:async()=>{throw new Error('injected crash after Qdrant acknowledgment');}});
    await assert.rejects(interrupted.process(claimed!),/injected crash/);
    assert.equal((await owner.query('SELECT active_generation FROM platform_sources WHERE id=$1',[first.sourceId])).rows[0].active_generation,null);
    await owner.query("UPDATE index_outbox SET lease_until=now()-interval '1 second' WHERE id=$1",[first.jobId]);
    const recovered=await worker.claim();assert.equal(recovered?.generation,first.generation);assert.notEqual(recovered?.lease_token,claimed?.lease_token);
    assert.equal(await worker.process(recovered!),'activated');
    assert.equal((await vectors.client.count(vectors.collection(alpha),{exact:true})).count,1);
    const second=await under(alpha,()=>stageSourceVersion(db,{...input('第二版合成知识'),sourceId:first.sourceId,expectedRevision:1}));
    const old=await worker.claim();assert.equal(old?.generation,second.generation);
    const p2=input('第二版合成知识').parts[0]!;
    await vectors.upsert(alpha,[{id:pointId(first.sourceId,p2.id!,second.generation,vectors.model.key),sourceId:first.sourceId,partId:p2.id!,revision:2,generation:second.generation,kind:'document',text:p2.body,vector:[1,0,0,0]}]);
    await owner.query("UPDATE index_outbox SET status='failed' WHERE id=$1",[second.jobId]);
    const third=await under(alpha,()=>stageSourceVersion(db,{...input('第三版合成知识'),sourceId:first.sourceId,expectedRevision:1,replaceFailedGeneration:true}));
    assert.equal(await worker.process(old!),'superseded');
    assert.equal((await owner.query('SELECT current_revision FROM platform_sources WHERE id=$1',[first.sourceId])).rows[0].current_revision,1);
    const other=await under(beta,()=>stageSourceVersion(db,input('乙组独立合成知识')));
    const fair=await worker.claim();assert.equal(fair?.job_id,other.jobId,'a new workspace must not wait behind the busy workspace');await worker.process(fair!);
    const next=await worker.claim();assert.equal(next?.job_id,third.jobId);await worker.process(next!);
    assert.equal((await owner.query('SELECT current_revision FROM platform_sources WHERE id=$1',[first.sourceId])).rows[0].current_revision,3);
    await checkUnifiedRetrieval(db,config,admin,alpha,vectors);
    await checkKnowledgeWorkflow(db,owner,config,admin,alpha,vectors);
    await checkChunkPreview(db,owner,config,admin,alpha,vectors);
    const grant=randomUUID();
    await under(alpha,()=>db.postgres.query(`INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id) VALUES($1,$2,$3,$4)`,[grant,alpha,first.sourceId,beta]));
    const hash=createHash('sha256').update('第三版合成知识').digest('hex');
    const derived=await under(beta,()=>stageSourceVersion(db,{...input('来自共享资料的合成整理'),dependencies:[{sourceId:first.sourceId,revision:3,contentHash:hash}]}));
    const dependent=await worker.claim();assert.equal(dependent?.job_id,derived.jobId);await worker.process(dependent!);
    assert.equal((await under(beta,()=>db.postgres.query<{ok:boolean}>('SELECT knowpilot.source_is_grounded($1,1) AS ok',[derived.sourceId])))[0]?.ok,true);
    await under(alpha,()=>db.postgres.query('UPDATE resource_grants SET revoked_at=now(),revision=revision+1 WHERE id=$1',[grant]));
    assert.equal((await under(beta,()=>db.postgres.query<{ok:boolean}>('SELECT knowpilot.source_is_grounded($1,1) AS ok',[derived.sourceId])))[0]?.ok,false);
    const allowed=await under(beta,()=>db.postgres.query<{point_id:string}>(`SELECT p.point_id FROM index_points p JOIN platform_sources s ON s.id=p.source_id
      WHERE p.generation=s.active_generation AND knowpilot.source_is_grounded(s.id,s.current_revision)`));
    assert.deepEqual(await vectors.query(beta,allowed.map(p=>p.point_id),{text:'共享资料',limit:10}),[]);
    await under(alpha,()=>db.postgres.query('SELECT knowpilot.withdraw_source($1,3,true)',[first.sourceId]));
    const cleanup=await worker.claim();assert.equal(cleanup?.action,'delete');await worker.process(cleanup!);
    assert.equal((await vectors.client.count(vectors.collection(alpha),{exact:true,filter:{must:[{key:'source_id',match:{value:first.sourceId}}]}})).count,0);
    await checkResearchKnowledge(db,config,admin,alpha,vectors,peer);
    console.log('PASS: real PG/Qdrant outbox crash replay, idempotence, old-event suppression, retained active revision, workspace fairness, dependency grant revocation and exact cleanup.');
  }finally{
    for(const workspace of [alpha,beta])if((await vectors.client.collectionExists(vectors.collection(workspace))).exists)await vectors.client.deleteCollection(vectors.collection(workspace));
  }
}
