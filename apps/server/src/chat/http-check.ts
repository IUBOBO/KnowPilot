import assert from 'node:assert/strict';
import type {AuthUser,AskResponse,ChatHistoryResponse} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {asWorkspaceUser} from '../db/application.ts';
import {insertAskRecord} from '../agent/records.ts';

type Request=(path:string,who?:string,workspace?:string,method?:string,body?:unknown)=>Response|Promise<Response>;
export async function checkHistoryHttp(db:PgDatabase,user:AuthUser,beta:string,request:Request){
 const root='/api/v2/chat';
 assert.equal((await request(root+'/history','')).status,401);
 assert.equal((await request(root+'/history?offset=-1')).status,400);
 assert.equal((await request(root+'/resolve',user.id,'check-lab','POST',{query:'missing id'})).status,400);
 const own=await request(root+'/history?limit=100');assert.equal(own.status,200);assert.ok(own.headers.get('cache-control')?.includes('no-store'));
 const all=await own.json() as ChatHistoryResponse;assert.equal(all.version,2);const quick=all.items.find(i=>i.kind==='quick')!;assert.ok(quick);
 assert.equal((await request(root+'/history/'+encodeURIComponent(quick.id),'check-member')).status,404);
 assert.equal((await request(root+'/history/'+encodeURIComponent(quick.id),user.id,beta)).status,404);
 const research=all.items.find(i=>i.kind==='research')!;assert.ok(research);
 const read=await request(root+'/history/'+encodeURIComponent(research.id));assert.equal(read.status,200);const result=await read.json() as {response:AskResponse|null};assert.ok(result.response);
 await asWorkspaceUser(db,user,'check-lab',()=>insertAskRecord(db,{runId:'old-history',question:'旧版问答追溯',askedAt:new Date().toISOString(),consentConfirmed:true,outcome:'ok',citationCount:0,gapCount:0,rounds:1,durationMs:100,usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},warnings:[],userId:user.id,answerPreview:'从旧表保留的摘要'}));
 const legacy=await request(root+'/history/legacy:old-history');assert.equal(legacy.status,200);assert.equal((await legacy.json() as {text:string}).text,'从旧表保留的摘要');
 const payload={question:'旧版问答追溯',response:{runId:'old-history',answer:{answer:'不可信的本机正文',citations:[null]}}};
 const imported=await request(root+'/import',user.id,'check-lab','POST',{legacy:[payload,{...payload,response:{...payload.response,runId:'another-user-run'}}]});assert.equal(imported.status,200);assert.deepEqual(await imported.json(),{version:2,imported:1,skipped:1});
 const malformed=await request(root+'/history/legacy:old-history');assert.equal(malformed.status,200);assert.equal((await malformed.json() as {response:null}).response,null);
 const again=await request(root+'/import',user.id,'check-lab','POST',{legacy:[payload]});assert.equal((await again.json() as {imported:number}).imported,0);
 const unchanged=await asWorkspaceUser(db,user,'check-lab',()=>db.postgres.query<{answer_preview:string}>("SELECT answer_preview FROM ask_records WHERE run_id='old-history'"));assert.equal(unchanged[0]?.answer_preview,'从旧表保留的摘要');
 const history=await(await request(root+'/history?q='+encodeURIComponent('旧版问答追溯'))).json() as ChatHistoryResponse;assert.equal(history.items.length,1);assert.equal(history.items[0]?.originalId,'old-history');
 console.log('PASS: history HTTP auth/cross-group/protocol validation, original research and legacy IDs, retained summaries, malformed browser archive handled safely, foreign IDs skipped, no duplicated records.');
}
