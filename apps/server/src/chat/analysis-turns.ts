import {randomUUID} from 'node:crypto';
import {AppError,type AskResponse} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import {trackResearchGap} from './question-watches.ts';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function ownedThread(db:PgDatabase,thread:string,question:string,topic:string|null){
  const actor=db.postgres.identity();
  if(!actor)throw new AppError('unauthenticated','请先登录。');
  if(!uuid.test(thread))throw new AppError('invalid_argument','会话标识无效。');
  await db.postgres.query('INSERT INTO chat_threads(id,workspace_id,owner_id,title) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[thread,actor.workspaceId,actor.userId,question.slice(0,120)]);
  if(!(await db.postgres.query('SELECT id FROM chat_threads WHERE id=$1 FOR UPDATE',[thread])).length)throw new AppError('not_found','会话不可访问。');
  const mismatched=await db.postgres.query("SELECT id FROM chat_turns WHERE thread_id=$1 AND (answer->>'topicId') IS DISTINCT FROM $2 LIMIT 1",[thread,topic]);
  if(mismatched.length)throw new AppError('invalid_argument','会话和课题不匹配。');
  return actor;
}
/** Called inside the transaction admitting a run. Its answer stays in research_runs. */
export async function bindTopicTurn(db:PgDatabase,thread:string,topic:string,id:string,question:string){
  const actor=await ownedThread(db,thread,question,topic);
  await db.postgres.query(`INSERT INTO chat_turns(id,thread_id,workspace_id,owner_id,request_key,question,answer)
    VALUES($1,$2,$3,$4,$5,$6,jsonb_build_object('format','topic-session-v1','topicId',$7::text))`,
    [id,thread,actor.workspaceId,actor.userId,'research:'+id,question,topic]);
}
/** Plain streaming analysis and quick chat share the owner-scoped thread tables. */
export async function beginAnalysisTurn(db:PgDatabase,thread:string,question:string){
  return withWriteTransaction(db,async()=>{
    const actor=await ownedThread(db,thread,question,null);
    const id=randomUUID();
    await db.postgres.query(`INSERT INTO chat_turns(id,thread_id,workspace_id,owner_id,request_key,question,answer)
      VALUES($1,$2,$3,$4,$5,$6,'{"format":"analysis-v1"}'::jsonb)`,[id,thread,actor.workspaceId,actor.userId,'analysis:'+id,question]);
    return id;
  });
}
export async function finishAnalysisTurn(db:PgDatabase,id:string,response:AskResponse|null,runId?:string,cancelled=false){
  const state=response?(response.delivery.status==='verified'?'completed':response.delivery.status):cancelled?'cancelled':'failed';
  await withWriteTransaction(db,async()=>{
    await db.postgres.query(`UPDATE chat_turns SET status=$2,updated_at=now(),
    answer=answer || jsonb_build_object('response',$3::jsonb,'state',$4::text,'runId',$5::text,
      'earlierRuns',CASE WHEN answer->>'runId' IS NOT NULL AND answer->>'runId' IS DISTINCT FROM $5::text
        THEN coalesce(answer->'earlierRuns','[]'::jsonb)||jsonb_build_array(answer->>'runId')
        ELSE coalesce(answer->'earlierRuns','[]'::jsonb) END)
    WHERE id=$1 AND answer->>'format'='analysis-v1'`,
    [id,response?'completed':'failed',response?JSON.stringify(response):null,state,response?.runId??runId??null]);
    if(response)await trackResearchGap(db,id,response);
  });
}
export async function finishResumedAnalysis(db:PgDatabase,taskId:string,response:AskResponse){
  const existing=await db.postgres.query<{id:string}>(`SELECT id FROM chat_turns WHERE answer->>'format'='analysis-v1' AND answer->'response'->'delivery'->>'taskId'=$1 LIMIT 1`,[taskId]);
  if(existing[0])await finishAnalysisTurn(db,existing[0].id,response);
}
