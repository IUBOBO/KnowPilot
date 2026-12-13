import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Client} from 'pg';
import type {AuthUser} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {asWorkspaceUser} from '../db/application.ts';

export async function checkKnowledgeScheduling(db:PgDatabase,owner:Client,user:AuthUser,workspace:string){
 const under=<T>(ws:string,f:()=>Promise<T>)=>asWorkspaceUser(db,user,ws,f);
 const today=(await owner.query("SELECT ((now() AT TIME ZONE 'UTC')::date)::text AS day")).rows[0].day;
 const used=(await owner.query('SELECT requests,tokens FROM workspace_model_days WHERE workspace_id=$1 AND day=$2',[workspace,today])).rows[0];
 const limits=(await under(workspace,()=>db.postgres.query<{limits:{revision:number}}>('SELECT knowpilot.knowledge_limits() AS limits')))[0]!.limits;
 await under(workspace,()=>db.postgres.query('SELECT knowpilot.set_knowledge_limits($1,24000,$2)',[Number(used.requests)+1,limits.revision]));
 const member={...user,id:'check-member',username:'check-member',role:'member' as const};
 await assert.rejects(asWorkspaceUser(db,member,workspace,()=>db.postgres.query('SELECT knowpilot.set_knowledge_limits(1,24000,2)')));
 const newJob=async(ws:string)=>under(ws,async()=>{
  const consent=randomUUID(),job=randomUUID();
  await db.postgres.query(`INSERT INTO model_consents(id,workspace_id,owner_id,provider,model_id,source_versions,max_requests,max_tokens,expires_at,preview,activated) VALUES($1,$2,$3,'https://fixture.invalid','mock','[]',2,24000,now()+interval '30 minutes','{}',true)`,[consent,ws,user.id]);
  await db.postgres.query(`INSERT INTO platform_jobs(id,workspace_id,owner_id,kind,idempotency_key,input_hash,input,consent_id) VALUES($1,$2,$3,'answer',$1,$4,'{}',$5)`,[job,ws,user.id,'a'.repeat(64),consent]);return {consent,job};
 });
 const quota=await newJob(workspace);
 const attempts=await Promise.all([0,1].map(()=>under(workspace,()=>db.postgres.query<{sequence:number|null}>('SELECT knowpilot.reserve_model_request($1,100) AS sequence',[quota.consent]))));
 assert.equal(attempts.filter(a=>a[0]?.sequence===1).length,1);assert.equal(attempts.filter(a=>a[0]?.sequence===null).length,1);
 await under(workspace,async()=>{await db.postgres.query('SELECT knowpilot.settle_model_request($1,1,50)',[quota.consent]);await db.postgres.query('SELECT knowpilot.settle_model_request($1,1,50)',[quota.consent]);});
 assert.equal(Number((await owner.query('SELECT tokens FROM workspace_model_days WHERE workspace_id=$1 AND day=$2',[workspace,today])).rows[0].tokens),Number(used.tokens)+50);
 await owner.query("UPDATE platform_jobs SET status='cancelled' WHERE id=$1",[quota.job]);
 const beta=randomUUID();await under(workspace,()=>db.postgres.query('SELECT knowpilot.create_workspace($1,$2)',[beta,'合成公平排队测试组']));
 const a1=await newJob(workspace),a2=await newJob(workspace),a3=await newJob(workspace),b1=await newJob(beta);
 const claim=async()=>(await db.postgres.query<{job_id:string;workspace_id:string}>('SELECT * FROM knowpilot.claim_knowledge_job()'))[0];
 const first=await claim();assert.equal(first?.job_id,b1.job,'new group must progress before the busy group');assert.equal(await claim(),undefined,'global and group concurrency must remain bounded');
 await owner.query("UPDATE platform_jobs SET status='completed',lease_token=NULL,lease_until=NULL WHERE id=$1",[b1.job]);
 const next=await claim();assert.equal(next?.job_id,a1.job);const b2=await newJob(beta);
 await owner.query("UPDATE platform_jobs SET status='completed',lease_token=NULL,lease_until=NULL WHERE id=$1",[a1.job]);
 assert.equal((await claim())?.job_id,b2.job,'round-robin fairness must survive an existing backlog');
 await owner.query("UPDATE platform_jobs SET status='cancelled',lease_token=NULL,lease_until=NULL WHERE id=ANY($1::text[])",[[a1.job,a2.job,a3.job,b1.job,b2.job]]);
 console.log('PASS: per-group daily request/token budget is atomic under concurrent reservations, settlement is idempotent, member cannot change limits, fair queue and global/group concurrency hold.');
}
