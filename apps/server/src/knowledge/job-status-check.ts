import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Client} from 'pg';
import {Value} from 'typebox/value';
import {KnowledgeJobV2Schema, type KnowledgeJobResponse, type KnowledgeJobV2} from '@knowpilot/shared';
import {createApp} from '../app.ts';
import {createLabModels} from '../agent/models.ts';
import {createSession, SESSION_COOKIE} from '../auth/session.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';

// Invoked only by the isolated PostgreSQL workflow check.
export async function checkKnowledgeJobStatus(db: PgDatabase, owner: Client, config: AppConfig, ws: string) {
  const otherWs=randomUUID(), member=randomUUID(), manager=randomUUID();
  await owner.query(`INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at)
    VALUES($1,$1,'合成成员','fixture','member','active','2026-01-01','2026-01-01'),
          ($2,$2,'合成管理员','fixture','admin','active','2026-01-01','2026-01-01')`,[member,manager]);
  await owner.query("INSERT INTO workspaces(id,name) VALUES ($1,'历史任务资料库')",[otherWs]);
  await owner.query("INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES($1,$3,'member'),($2,$3,'member'),($1,$4,'admin')",[ws,otherWs,member,manager]);
  const sid=randomUUID(), part=randomUUID(), quote='合成可撤权来源';
  await owner.query(`WITH source AS (
    INSERT INTO platform_sources(id,workspace_id,kind,owner_id,visibility,state,title)
    VALUES($1,$2,'document',$3,'workspace','published','合成依据') RETURNING id)
    INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
    SELECT id,1,repeat('b',64),$4,$3 FROM source`,[sid,ws,manager,quote]);
  await owner.query("INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind) VALUES($1,$2,1,0,$3,jsonb_build_object('chunkId',$1::text,'page',null,'sectionPath','[]'::jsonb),'document_chunk')",[part,sid,quote]);
  const answer={version:2,mode:'rag',text:'合成已完成回答',diagnostics:[],citations:[{source:{sourceId:sid,workspaceId:ws,kind:'document',revision:'1',contentHash:'b'.repeat(64),locator:{chunkId:part,page:null,sectionPath:[]}},title:'合成依据',excerpt:quote,verification:'excerpt_matched'}]};
  const oldJob=randomUUID(), otherKind=randomUUID();
  await owner.query(`INSERT INTO platform_jobs(id,workspace_id,owner_id,kind,idempotency_key,input_hash,input,status,result,created_at)
    VALUES($1,$2,$3,'answer',$1,repeat('b',64),'{}','completed',$4::jsonb,'2025-01-01'),
          ($5,$2,$3,'other',$5,repeat('b',64),'{}','completed',NULL,now())`,[oldJob,ws,member,JSON.stringify(answer),otherKind]);
  await owner.query(`INSERT INTO platform_jobs(id,workspace_id,owner_id,kind,idempotency_key,input_hash,input,status,result)
    SELECT $1||i,$1,$2,'answer',$1||i,repeat('b',64),'{}','completed',$3::jsonb FROM generate_series(1,105) i`,[ws,member,JSON.stringify(answer)]);

  const app=await createApp({db,config,models:createLabModels(),startedAt:Date.now(),schemaVersion:61});
  const token=async(userId:string)=>(await createSession(db,{userId,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:'fixture'})).token;
  const self=await token(member), peer=await token(manager);
  const read=(suffix:string,session=self,workspace=ws)=>app.request('/api/v2/knowledge-jobs'+suffix,{headers:{
    cookie:SESSION_COOKIE+'='+session,'x-knowpilot-workspace':workspace,'x-knowpilot-protocol':'2'}});
  const path='/'+oldJob;
  const response=await read(path);
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control')??'',/no-store/);
  const {job}=await response.json() as KnowledgeJobResponse;
  assert.ok(Value.Check(KnowledgeJobV2Schema,job));
  assert.deepEqual(job.result,answer);
  const detailSummary=await (await read(path+'?view=summary')).json() as KnowledgeJobResponse;
  assert.equal(detailSummary.job.id,oldJob);
  assert.equal(detailSummary.job.result,null);
  assert.equal((await read(path,peer)).status,404);
  assert.equal((await read(path,self,otherWs)).status,404);
  assert.equal((await read('/'+randomUUID())).status,404);
  assert.equal((await read('/'+otherKind)).status,404);
  assert.equal((await read('/bad%20id')).status,400);
  assert.equal((await read(path,'')).status,401);

  const {jobs}=await (await read('?view=summary')).json() as {jobs:KnowledgeJobV2[]};
  assert.equal(jobs.length,100);
  assert.ok(jobs.every(j=>j.id!==oldJob && j.result===null));
  const legacy=await (await read('')).json() as {jobs:KnowledgeJobV2[]};
  assert.deepEqual(legacy.jobs[0]?.result,answer);
  await owner.query("UPDATE platform_sources SET visibility='private' WHERE id=$1",[sid]);
  const hidden=await (await read(path)).json() as KnowledgeJobResponse;
  assert.ok(hidden.job.result && 'diagnostics' in hidden.job.result && hidden.job.result.diagnostics.includes('source_changed'));
  assert.deepEqual(hidden.job.result.citations,[]);
  assert.ok(!JSON.stringify(hidden).includes(answer.text));
  await owner.query("UPDATE platform_jobs SET status='running' WHERE id=$1",[oldJob]);
  assert.deepEqual(await (await read('?view=active-count')).json(),{version:2,activeCount:1});
  assert.deepEqual(await (await read('?view=active-count',peer)).json(),{version:2,activeCount:0});
  console.log('PASS: old job by primary key, active workspace/owner RLS, same-group admin isolation, live citation revocation, anonymous/missing/invalid IDs and summary/legacy list compatibility.');
}
