import assert from 'node:assert/strict';
import type {AuthUser,SubmissionChangePreview} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {asWorkspaceUser} from '../db/application.ts';
import {createSubmission,getSubmission} from './repo.ts';

type Request=(path:string,actor:string,workspace:string,method:string,body:unknown)=>Response|Promise<Response>;
export async function checkSubmissionChange(db:PgDatabase,admin:AuthUser,member:AuthUser,workspace:string,request:Request){
 const title='合成定点修改',under=<T>(fn:()=>Promise<T>)=>asWorkspaceUser(db,admin,workspace,fn);
 const create=()=>under(()=>createSubmission(db,{title,status:'pending_initial',journalName:undefined,journalField:undefined,submittedAt:'2026-01-01',notes:null,userId:admin.id},new Date().toISOString()));
 const {id}=await create(),state=()=>under(()=>getSubmission(db,id)),path='/api/v1/submissions/'+id;
 const preview=(q:string,u=admin)=>request('/api/v2/chat/submission-change-preview',u.id,workspace,'POST',{query:q});
 const confirm=(proposal:Extract<SubmissionChangePreview,{kind:'change'}>,u=admin)=>{
  const {expectedRevision,change}=proposal;
  return change.field==='status'?request(path+'/status',u.id,workspace,'POST',{expectedRevision,status:change.value})
   :request(path,u.id,workspace,'PATCH',{expectedRevision,submissionNumber:change.value});
 };
 const query='把《'+title+'》的状态改为外审',initial=await state();
 const unknown=await (await preview('把《'+title+'》的状态改成大概快录用了')).json() as SubmissionChangePreview;
 assert.equal(unknown.kind,'clarify');
 assert.equal((await preview(query,member)).status,403);
 const first=await (await preview(query)).json() as SubmissionChangePreview;
 assert.ok(first.kind==='change');
 assert.deepEqual([first.id,first.oldValue,first.change.value],[id,'待初审','under_review']);
 assert.equal((await state())!.revision,initial!.revision,'preview does not mutate');
 assert.equal((await confirm(first,member)).status,403);
 const results=await Promise.all([confirm(first),confirm(first)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const updated=await state();
 assert.equal(updated?.status,'under_review');assert.equal(updated.rounds.at(-1)?.status,'under_review');
 const edits=(await under(()=>db.prepare('SELECT to_status FROM submission_history WHERE submission_id=? AND to_status=?').all(id,'under_review')));
 assert.equal(edits.length,1,'one confirmation produces one history event despite concurrent retry');
 const numberQuery='请把稿件'+title+'的投稿号更正为 AB-018';
 const number=await (await preview(numberQuery)).json() as SubmissionChangePreview;
 assert.ok(number.kind==='change');assert.equal(number.change.value,'AB-018');
 const later=await request(path,admin.id,workspace,'PATCH',{expectedRevision:number.expectedRevision,notes:'合成并发编辑'});
 assert.equal(later.status,200);
 assert.equal((await confirm(number)).status,409);assert.equal((await state())!.submissionNumber,null);
 const fresh=await (await preview(numberQuery)).json() as SubmissionChangePreview;assert.ok(fresh.kind==='change');
 assert.equal((await confirm(fresh)).status,200);assert.equal((await confirm(fresh)).status,409);assert.equal((await state())?.submissionNumber,'AB-018');
 await create();const duplicate=await (await preview(query)).json() as SubmissionChangePreview;assert.equal(duplicate.kind,'clarify');
 console.log('PASS: controlled Web submission edits: read-only preview, exact title/field/value, duplicate titles, row permissions, stale revisions, concurrent retries, one status history event and correct round.');
}
