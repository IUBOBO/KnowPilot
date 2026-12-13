import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {AuthUser, AskResponse} from '@knowpilot/shared';
import {asWorkspaceUser} from '../db/application.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import {canonicalRef, type CanonicalPart} from '../retrieval/unified.ts';
import {remember} from './memory.ts';
import {admitRun,createTopic,privateSessionPartition} from './repo.ts';

export const memoryMarker = 'FIXTURE_MEMORY_SOURCE_ONLY';

export async function checkMemoryAccess(
  db: PgDatabase, admin: AuthUser, member: AuthUser, alpha: string, beta: string,
  request: (path:string, who?:string, workspace?:string, method?:string, body?:unknown)=>Response | Promise<Response>,
  contexts: string[],
) {
  const under = <T>(group:string, work:()=>Promise<T>) => asWorkspaceUser(db,admin,group,work);
  const thread=randomUUID();
  const partition=await under(alpha,async()=>privateSessionPartition(db,admin.id,thread));
  const privateRun=await under(alpha,()=>admitRun(db,admin,partition,'session-admission','逐份整理归档资料',undefined,{},thread));
  const peerPartition=await asWorkspaceUser(db,member,alpha,async()=>privateSessionPartition(db,member.id,thread));
  assert.notEqual(partition,peerPartition);
  assert.notEqual(partition,await under(beta,async()=>privateSessionPartition(db,admin.id,thread)));
  await assert.rejects(asWorkspaceUser(db,member,alpha,()=>admitRun(db,member,peerPartition,'same-thread','继续整理',undefined,{},thread)));
  const statusUrl='/api/v1/research-runs/'+privateRun.run.id;
  assert.equal((await request(statusUrl,member.id,alpha)).status,404);
  assert.equal((await request(statusUrl,admin.id,beta)).status,404);
  assert.equal((await request(statusUrl,admin.id,alpha)).status,200);
  const readsBefore=contexts.length;
  const history=await request('/api/v2/chat/history/research:'+privateRun.run.id,admin.id,alpha);
  assert.equal((await history.json() as {threadId:string}).threadId,thread);
  assert.equal(contexts.length,readsBefore);
  const shared = await under(beta,async()=>{
    const [part] = await db.postgres.query<CanonicalPart>(`
      SELECT s.id AS source_id,s.workspace_id,s.kind,v.revision,v.content_hash,p.locator
      FROM platform_sources s JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision
      JOIN source_parts p ON p.source_id=v.source_id AND p.revision=v.revision
      WHERE s.workspace_id=$1 AND s.title='合成知识' AND s.state='published'
        AND knowpilot.source_is_grounded(s.id,s.current_revision)
        AND NOT EXISTS (SELECT 1 FROM source_dependencies d WHERE d.source_id=s.id AND d.revision=v.revision)
      ORDER BY s.id,p.ordinal LIMIT 1`,[beta]);
    assert.ok(part);
    const source=canonicalRef(part), grant=randomUUID();
    await db.postgres.query('INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id) VALUES($1,$2,$3,$4)',[grant,beta,source.sourceId,alpha]);
    return {source,grant};
  });
  const {topic,memory,other}=await under(alpha,async()=>{
    const topic=await createTopic(db,admin.id,'跨日续研');
    const memory=await remember(db,admin.id,topic.id,'constraint',{text:memoryMarker,conditions:['OLD_CONDITION']},[
      {kind:'knowledge',source:shared.source,sourceVersion:shared.source.revision},
    ]);
    return {topic,memory,other:await createTopic(db,admin.id,'独立课题')};
  });
  const base='/api/v1/research-topics/'+topic.id;
  const api=(path:string,method='GET',body?:unknown)=>request(path,admin.id,alpha,method,body);
  assert.equal((await request(base+'/memories',member.id,alpha)).status,404);
  assert.equal((await request(base+'/memories',admin.id,beta)).status,404);
  assert.equal((await api('/api/v1/research-topics/'+other.id+'/memories/'+memory.id,'PATCH',{revision:1,text:'unrelated'})).status,404);
  const compact=await api(base+'/compact','POST');
  assert.equal(compact.status,200);
  const packed=await compact.json() as {id:string;body:{text:string}};
  assert.ok(packed.body.text.includes(memoryMarker));
  const concurrent=await Promise.all(['A','B'].map(label=>api(base+'/memories/'+memory.id,'PATCH',{revision:1,text:memoryMarker+' '+label,conditions:['CURRENT_CONDITION_'+label]})));
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  const memories=await (await api(base+'/memories')).json() as {items:{id:string;valid:boolean;body:{text:string}}[]};
  const staleSummary=memories.items.find(m=>m.id===packed.id)!;
  assert.equal(staleSummary.valid,false);
  assert.ok(!staleSummary.body.text.includes(memoryMarker));
  // Simulate reopening a previous day's topic through the same user-facing entry points.
  await under(alpha,()=>db.postgres.query("UPDATE research_topics SET created_at='2026-12-09T00:00:00.000Z' WHERE id=$1",[topic.id]));
  const body={question:'请复述已确认的适用条件',conversationId:topic.id,clientRequestId:'day-2',consentConfirmed:true};
  const before=contexts.length;
  const sync=await api('/api/v1/ask','POST',body);
  assert.equal(sync.status,200);
  const answer=await sync.json() as AskResponse;
  assert.ok(answer.answer.answer.includes(memoryMarker));
  assert.deepEqual(answer.answer.citations,[]);
  for(const [url,input] of [['/api/v1/ask/stream',body],['/api/v1/agent-tasks/'+answer.runId+'/resume',{consentConfirmed:true}]] as const){
    const stream=await api(url,'POST',input),line=(await stream.text()).split('\n').find(line=>line.startsWith('data:'));
    assert.ok(line);
    assert.deepEqual(JSON.parse(line.slice(5)).response,answer);
  }
  assert.equal(contexts.length,before+1);
  assert.ok(contexts.at(-1)!.includes('CURRENT_CONDITION_'));
  assert.ok(!contexts.at(-1)!.includes('OLD_CONDITION'));
  const note=await api('/api/v1/research-notes','POST',{title:'笔记 '+memoryMarker,body:answer.answer.answer,tags:[memoryMarker],runs:[{runId:answer.runId,mode:'answer'}]});
  assert.equal(note.status,201);
  const notePath='/api/v1/research-notes/'+(await note.json() as {id:string}).id;
  assert.ok((await (await api(notePath+'/export/md')).text()).includes(memoryMarker));
  await under(beta,()=>db.postgres.query('UPDATE resource_grants SET revoked_at=now(),revision=revision+1 WHERE id=$1',[shared.grant]));
  for (const [url,method,input,status] of [
    [base+'/memories','GET',undefined,200], [base+'/history','GET',undefined,200],
    ['/api/v1/research-runs/'+answer.runId,'GET',undefined,200],
    ['/api/v2/chat/history/research:'+answer.runId,'GET',undefined,200],
    ['/api/v1/ask-records','GET',undefined,200], [base+'/ask','POST',body,202],
    ['/api/v1/ask','POST',body,403], [notePath,'GET',undefined,200], ['/api/v1/research-notes','GET',undefined,200],
  ] as const){
    const result=await api(url,method,input);
    assert.equal(result.status,status,url);
    assert.ok(!(await result.text()).includes(memoryMarker),url);
  }
  for (const format of ['md','pdf']){
    const output=await api(notePath+'/export/'+format);
    assert.equal(output.status,200);
    assert.equal(output.headers.get('X-KnowPilot-Export-Restricted'),'true');
    assert.ok(!(await output.text()).includes(memoryMarker));
  }
  const failed=await api('/api/v1/agent-tasks/'+answer.runId+'/resume','POST',{consentConfirmed:true});
  assert.match(await failed.text(),/event: failed/);
  assert.equal(contexts.length,before+1);
  const fresh=await api('/api/v1/ask','POST',{...body,clientRequestId:'after-withdrawal',question:'再次核对当前可用条件'});
  assert.equal(fresh.status,200);
  assert.equal(contexts.length,before+2);
  assert.ok(!contexts.at(-1)!.includes(memoryMarker));
  // A first-turn legacy projection can reconstruct its inputs; later turns may have used private memory.
  const oldBody = {...body,conversationId:other.id,clientRequestId:'legacy-first'};
  const first = await (await api('/api/v1/ask','POST',oldBody)).json() as AskResponse;
  async function simulateLegacyProjection(id:string) {
    await under(alpha,()=>db.postgres.query(
      "UPDATE research_runs SET projection_json=(projection_json::jsonb - 'researchInputs')::text WHERE id=$1",[id]));
  }
  await simulateLegacyProjection(first.runId);
  assert.equal((await api('/api/v1/ask','POST',oldBody)).status,200);
  await simulateLegacyProjection(answer.runId);
  assert.equal((await api('/api/v1/ask','POST',body)).status,403);
  console.log('PASS: PG group/user/topic isolation, concurrent corrections, obsolete summary, sync/SSE/resume equality, grant withdrawal in uncited memory, history, note export and next model context.');
}
