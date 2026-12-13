import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Client} from 'pg';
import {emptyClaimVerification,type AskResponse,type HomeOverviewResponse,type QuestionWatchItem} from '@knowpilot/shared';
import {beginAnalysisTurn,finishAnalysisTurn} from './analysis-turns.ts';
import {asPersistedJobOwner} from '../db/application.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import {runQuestionWatchChecks} from './question-watches.ts';
import {archiveGap,archiveEvidence} from './archive-attachments.ts';

type Request=(path:string,who?:string,workspace?:string,method?:string,body?:unknown)=>Promise<Response>|Response;

// Called from an isolated PostgreSQL DB; use application HTTP and non-owner connections for every assertion.
export async function checkQuestionWatches(db:PgDatabase,sql:Client,request:Request,admin:string,member:string,ws:string,otherLab:string){
  const question='2026年学位论文归档需要哪些电子附件？';
  assert.equal(archiveGap(question)?.year,2026);
  assert.equal(archiveGap('我上周问过什么？'),undefined);
  assert.equal(archiveEvidence({year:2026,audience:''},'2025年学位归档','附件清单：论文、授权书。'),undefined);
  assert.equal(archiveEvidence({year:2026,audience:''},'2026年学位归档','无需提交如下附件清单：论文、授权书。'),undefined);
  const ask=async(year=2026)=>{
    const res=await request('/api/v2/chat/resolve',member,ws,'POST',{requestId:randomUUID(),query:question.replace('2026',String(year))});
    assert.equal(res.status,200);
    const result=await res.json() as {turnId:string;answer:{diagnostics:string[]}};
    return result.turnId;
  };
  const list=async (turn:string,user=member,lab:string=ws)=>{
    const r=await request('/api/v2/question-watches?turnId='+turn,user,lab);
    assert.equal(r.status,200);
    return (await r.json() as {items:QuestionWatchItem[]}).items;
  };
  const home=async()=>{
    const r=await request('/api/v1/me/overview?view=home',member,ws);
    assert.equal(r.status,200);
    return (await r.json() as HomeOverviewResponse).reviewQueue.filter(i=>i.kind==='watch');
  };
  async function publish(title:string,body:string,visibility:'workspace'|'private'='workspace'){
    const id=randomUUID();
    await sql.query(`INSERT INTO documents(id,workspace_id,uploaded_by,title,material,content_hash,status,created_at)
      VALUES($1,$2,$3,$4,'rule',$1,'ready',now())`,[id,ws,admin,title]);
    await sql.query(`WITH s AS (INSERT INTO platform_sources(id,workspace_id,kind,owner_id,visibility,state,title)
      VALUES($1,$2,'document',$3,$6,'draft',$4) RETURNING *)
      INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
      SELECT id,1,repeat('a',64),$5,owner_id FROM s`,[id,ws,admin,title,body,visibility]);
    await sql.query("INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind) VALUES($1,$2,1,0,$3,'{\"page\":3}','document_chunk')",[randomUUID(),id,body]);
    await sql.query("UPDATE platform_sources SET state='published',active_generation=$1 WHERE id=$1",[id]);
    return id;
  }
  const turn=await ask(),watch=(await list(turn))[0]!;
  assert.equal(watch?.status,'waiting');
  assert.deepEqual(await list(turn,admin),[]);
  assert.equal((await request('/api/v2/question-watches?turnId='+turn,admin,otherLab)).status,404);
  const other=await ask(),cancelled=(await list(other))[0]!;
  const cancelUrl='/api/v2/question-watches/'+cancelled.id;
  assert.equal((await request(cancelUrl,admin,ws,'PATCH',{action:'cancel'})).status,404);
  for(let i=0;i<2;i++)assert.equal((await request(cancelUrl,member,ws,'PATCH',{action:'cancel'})).status,200);
  // Cancelling a follow-up keeps the original question, while deleting the original turn cascades the private task.
  const cancelledHistory='/api/v2/chat/history/quick:'+other;
  assert.equal((await request(cancelledHistory,member,ws)).status,200);
  assert.equal((await request(cancelledHistory,admin,ws,'DELETE')).status,404);
  const parent=(await sql.query<{thread_id:string}>('SELECT thread_id FROM chat_turns WHERE id=$1',[other])).rows[0]!;
  const childResponse=await request('/api/v2/chat/resolve',member,ws,'POST',{
    requestId:randomUUID(),parentTurnId:other,threadId:parent.thread_id,query:'这个资料库有什么内容？'});
  assert.equal(childResponse.status,200);
  const child=await childResponse.json() as {turnId:string};
  assert.equal((await request(cancelledHistory,member,ws,'DELETE')).status,200);
  assert.equal((await request(cancelledHistory,member,ws)).status,404);
  assert.equal((await sql.query('SELECT 1 FROM question_watches WHERE turn_id=$1',[other])).rowCount,0);
  assert.equal((await request('/api/v2/chat/history/quick:'+child.turnId,member,ws)).status,200);
  assert.equal((await sql.query('SELECT parent_turn_id FROM chat_turns WHERE id=$1',[child.turnId])).rows[0].parent_turn_id,null);
  assert.notEqual((await sql.query('SELECT title FROM chat_threads WHERE id=$1',[parent.thread_id])).rows[0].title,question);

  const turns=new Map<number,string>([[2026,turn]]);
  for(const year of [2025,2027,2028])turns.set(year,await ask(year));
  const keywordDelivered=new Set<number>();
  type Row={event:string;gold:number[];keyword:number[];verified:number[];workerToInboxMs:number};
  const rows:Row[]=[];
  async function observe(event:string,sourceId:string,gold:number[],concurrent=false){
    // Isolate the measured interval from publication and baseline computation. Start at worker invocation;
    // include the actual post-commit authorization and the first /me/overview round trip.
    const before=performance.now();
    if(concurrent)await Promise.all([runQuestionWatchChecks(db),runQuestionWatchChecks(db)]);
    else await runQuestionWatchChecks(db);
    const inbox=await home();
    const workerToInboxMs=Math.round((performance.now()-before)*100)/100;
    const verified=Array.from(turns.entries()).filter(([,id])=>inbox.some(item=>item.kind==='watch'&&item.turnId===id)).map(([year])=>year).sort();
    assert.equal(verified.length,inbox.length,'unexpected watch in the isolated inbox');
    for(const item of inbox){
      assert.equal((await request('/api/v2/question-watches/'+item.id,member,ws,'PATCH',{action:'read'})).status,200);
    }
    // The deliberately simple baseline uses the same user's permission-checked source API and the same
    // ordered publications; both systems can notify at most once per unresolved watch.
    const response=await request('/api/v2/sources/'+sourceId,member,ws);
    assert.ok([200,404].includes(response.status));
    const keyword:number[]=[];
    if(response.status===200){
      const data=await response.json() as {source:{title:string;body:string}};
      const text=data.source.title+' '+data.source.body;
      for(const year of turns.keys()){
        if(!keywordDelivered.has(year)&&text.includes(String(year))&&/归档/u.test(text)&&/附件|材料/u.test(text)){
          keyword.push(year);keywordDelivered.add(year);
        }
      }
    }
    rows.push({event,gold,keyword:keyword.sort(),verified,workerToInboxMs});
    assert.deepEqual(verified,gold,event);
  }
  await observe('wrong-year',await publish('2023年学位论文归档附件通知','附件清单：论文定稿、授权书。'),[]);
  await observe('title-match-only',await publish('2025年学位归档附件清单','具体内容以随后公布的文件为准。'),[]);
  await observe('deadline-only',await publish('2026年学位论文归档附件通知','截止日期为六月十日，附件见后续通知。'),[]);
  await observe('private-matching-list',await publish('2027年学位归档','归档附件：论文、答辩记录。','private'),[]);
  const notice=(year:number)=>year+'年学位论文归档的附件清单：论文定稿、授权书、答辩记录。';
  for(const year of [2027,2025,2028]){
    await observe('published-list-'+year,await publish('办理说明',notice(year)),[year]);
  }
  const source=await publish('毕业手续补充说明',notice(2026));
  await observe('different-title-full-list',source,[2026],true);
  const [result]=await list(turn);
  assert.equal(result?.sourceId,source);assert.match(result!.answer!,/授权书/);assert.equal(result?.locator?.page,3);
  // Re-deliver the very same event and then publish an identical copy under another source ID.
  await sql.query('INSERT INTO question_watch_events(workspace_id,source_id,revision) VALUES($1,$2,1)',[ws,source]);
  await observe('event-redelivery',source,[]);
  const duplicate=await publish('毕业手续补充说明',notice(2026));
  await observe('duplicate-content-new-file',duplicate,[]);
  await sql.query("UPDATE platform_sources SET visibility='private' WHERE id=ANY($1)",[[source,duplicate]]);
  const [hidden]=await list(turn);assert.equal(hidden?.status,'waiting');assert.equal(hidden?.excerpt,undefined);
  await observe('permission-revoked',source,[]);

  function score(policy:'keyword'|'verified'){
    let tp=0,fp=0,fn=0,duplicateAlerts=0,unauthorizedAlerts=0;
    for(const row of rows){
      tp+=row[policy].filter(year=>row.gold.includes(year)).length;
      fp+=row[policy].filter(year=>!row.gold.includes(year)).length;
      fn+=row.gold.filter(year=>!row[policy].includes(year)).length;
      if(row.event==='event-redelivery'||row.event==='duplicate-content-new-file')duplicateAlerts+=row[policy].length;
      if(row.event==='private-matching-list'||row.event==='permission-revoked')unauthorizedAlerts+=row[policy].length;
    }
    return {tp,fp,fn,actualAlerts:tp+fp,expectedAlerts:tp+fn,precision:tp+fp?tp/(tp+fp):null,
      recall:tp+fn?tp/(tp+fn):null,duplicateAlerts,unauthorizedAlerts};
  }
  const positiveTimes=rows.filter(r=>r.gold.length).map(r=>r.workerToInboxMs).sort((a,b)=>a-b);
  const report={dataset:'archive-attachment-watch-replay-v1',type:'synthetic',watches:turns.size,events:rows.length,
    watchEventPairs:turns.size*rows.length,keyword:score('keyword'),verified:score('verified'),
    latency:{metric:'immediate-worker-invocation-through-authorized-home-HTTP-response',sampleSize:positiveTimes.length,
      p95Ms:positiveTimes[Math.ceil(positiveTimes.length*0.95)-1],excludes:['file upload','parsing/indexing','poll interval','client rendering']},
    externalModelCalls:0,rows};
  assert.equal(report.verified.precision,1);assert.equal(report.verified.recall,1);
  const reply:AskResponse={runId:randomUUID(),question,delivery:{status:'partial',stopReason:'completed',evidenceCount:0,contextChars:0,
    verifiedClaimIds:[],unverifiedClaimIds:[]},answer:{answer:'尚缺当年的附件清单。',citations:[],evidenceGaps:['清单'],limits:[],
    confidenceNotes:[],conflicts:[],warnings:[],verification:emptyClaimVerification(),rounds:1,durationMs:10,
    usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0}}};
  const analysis=await asPersistedJobOwner(db,member,ws,async()=>{
    const id=await beginAnalysisTurn(db,randomUUID(),question);
    await finishAnalysisTurn(db,id,reply);
    return id;
  });
  const byRun=await request('/api/v2/question-watches?runId='+reply.runId,member,ws);
  const {items}=await byRun.json() as {items:QuestionWatchItem[]};
  assert.equal(items.length,1);assert.equal(items[0]?.turnId,analysis);assert.equal(items[0]?.historyKind,'analysis');
  assert.deepEqual(await list(analysis,admin),[]);
  console.log('PASS question-watch replay',JSON.stringify(report));
  return report;
}
