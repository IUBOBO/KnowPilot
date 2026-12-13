import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isolatedRagEnvironment} from './fixtures/rag/isolated.ts';
import {pointId} from '../apps/server/src/indexing/qdrant.ts';
import {EvidencePool} from '../apps/server/src/agent/evidence.ts';
import {retrieveResearchKnowledge} from '../apps/server/src/agent/knowledge-retrieval.ts';
import {RagRunState} from '../apps/server/src/retrieval/run-state.ts';
import {claimResume,commitCheckpoint,createTask,finishTask,getLatestCheckpoint,parseCheckpoint,startAttempt} from '../apps/server/src/agent/task-store.ts';
import {readSourceRef} from '../apps/server/src/retrieval/unified.ts';
import {mockResearchModels} from '../apps/server/src/research/check-support.ts';
import {ResearchRuntime} from '../apps/server/src/research/runtime.ts';
import {admitRun,createTopic} from '../apps/server/src/research/repo.ts';

const env=await isolatedRagEnvironment('search-resume');
const {db,vectors,owner,workspace,user}=env;
const query='lateonlyterm',expected='复检截止时间为周五十七点。',question={query,mode:'keyword' as const,limit:1};
const sources=Array.from({length:2049},(_,index)=>{
  const sourceId=workspace+'-'+String(index+1).padStart(4,'0'),generation=randomUUID(),partId=sourceId+'-section';
  const text=index===2048?query+' '+expected:'常规会议的记录。';
  return {id:pointId(sourceId,partId,generation,vectors.model.key),sourceId,partId,generation,revision:1,kind:'wiki',text,hash:createHash('sha256').update(text).digest('hex')};
});
try{
  await owner.query('BEGIN');
  await owner.query('CREATE TEMP TABLE corpus(id uuid, source_id text,part_id text,generation text,body text,hash text) ON COMMIT DROP');
  await owner.query('INSERT INTO corpus SELECT * FROM unnest($1::uuid[],$2::text[],$3::text[],$4::text[],$5::text[],$6::text[])',[
    sources.map(s=>s.id),sources.map(s=>s.sourceId),sources.map(s=>s.partId),sources.map(s=>s.generation),sources.map(s=>s.text),sources.map(s=>s.hash)]);
  await owner.query("INSERT INTO platform_sources(id,workspace_id,owner_id,kind,title,state,visibility,active_generation) SELECT source_id,$1,$2,'wiki','流程记录','published','workspace',generation FROM corpus",[workspace,user.id]);
  await owner.query('INSERT INTO source_versions(source_id,revision,content_hash,body,author_id) SELECT source_id,1,hash,body,$1 FROM corpus',[user.id]);
  await owner.query("INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind) SELECT part_id,source_id,1,0,body,jsonb_build_object('sectionId',part_id),'wiki_section' FROM corpus");
  await owner.query("INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,model_key,status,collection_name,point_count,dense_count) SELECT generation,$1,source_id,1,generation,'upsert',$2,'completed',$3,1,0 FROM corpus",[workspace,vectors.model.key,vectors.collection(workspace)]);
  await owner.query('INSERT INTO index_points(point_id,workspace_id,source_id,revision,part_id,generation,model_key,collection_name) SELECT id,$1,source_id,1,part_id,generation,$2,$3 FROM corpus',[workspace,vectors.model.key,vectors.collection(workspace)]);
  await owner.query('COMMIT');
  await vectors.upsert(workspace,sources);

  await env.under(async()=>{
    const taskId=randomUUID(),attemptId=randomUUID(),now=()=>new Date().toISOString();
    const cumulative={queryCalls:1,toolCalls:1,tokens:0,costUsd:0};
    const config={...env.cfg,embedModelDir:join(env.folder,'missing-model-fixture')};
    // Exercise the product loop: the model tries to finish after page one, without asking to paginate.
    process.env['QDRANT_URL']='http://127.0.0.1:16433';
    let calls=0;
    const boundary=Promise.withResolvers<void>();
    const initialModels=mockResearchModels({
      get hang(){return calls===2;},
      onCall:()=>{if(calls===2)boundary.resolve();},
      toolCall:()=>{calls++;return {name:'retrieve_evidence',arguments:question};},
    });
    const runtimeConfig={...config,deepseekApiKey:'synthetic-no-network'};
    const initial=new ResearchRuntime({db,config:runtimeConfig,models:initialModels});
    await db.postgres.query("INSERT INTO workspace_rag_profiles(workspace_id,profile) VALUES($1,'rag-v2')",[workspace]);
    const topic=await createTopic(db,user.id,'末批原文核对');
    const {run}=await admitRun(db,user,topic.id,randomUUID(),query,undefined,{knowledgeProtocolVersion:3,consentVersion:3});
    const started=performance.now(),paused=initial.execute(user.id,run.id);
    try{
      await Promise.race([boundary.promise,paused.then(()=>{throw Error('Executor returned before the pause boundary');})]);
    }finally{await initial.shutdown();}
    await assert.rejects(paused);
    assert.equal((await db.prepare('SELECT status FROM research_runs WHERE id=?').get(run.id))?.status,'paused');
    const models=mockResearchModels({toolCall:context=>{
      calls++;
      const found=JSON.stringify(context).includes(expected);
      return {name:'submit_answer',arguments:{answer:found?expected+'[E1]':'尚无原文',quotes:found?[{evidence_id:'E1',quote:expected}]:[],
        evidence_gaps:found?[]:['截止时间'],limits:[],confidence_notes:[],conflicts:[]}};
    }});
    const resumedRuntime=new ResearchRuntime({db,config:runtimeConfig,models});
    try{
      const answer=await resumedRuntime.execute(user.id,run.id,true),citation=answer.answer.citations[0];
      const budget=await db.prepare('SELECT queries FROM research_budgets WHERE run_id=?').get(run.id);
      const result={durableRun:run.id,pausedThenResumed:true,queries:budget?.queries,mockCalls:calls,quoted:citation?.evidenceReference?.quote??null,
        citations:answer.answer.citations.length,externalCalls:0,costUsd:0,elapsedMs:Math.round(performance.now()-started)};
      await writeFile(join(env.folder,'executor.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
      assert.ok(citation?.sourceType==='knowledge'&&citation.source.sourceId===sources.at(-1)!.sourceId);
      assert.equal(citation.evidenceReference?.quote,expected);
      assert.equal(budget?.queries,2,'the resumed executor must continue rather than replay page one');
    }finally{await resumedRuntime.shutdown();}
    const retrieve=(ragState:RagRunState,pool:EvidencePool)=>retrieveResearchKnowledge({db,config,pool,ragState},question,{vectors});
    await createTask(db,{taskId,runId:randomUUID(),ownerId:user.id,question:query,now:now()});
    await startAttempt(db,{taskId,attemptId,now:now()});
    const start=performance.now();
    const state=new RagRunState({profile:'rag-v2',intent:'fact'}),first=await retrieve(state,new EvidencePool());
    assert.equal(first.details.hitCount,0);assert.equal(first.details.rag?.coverage.state,'partial');
    assert.ok(first.details.rag?.coverage.missing.includes('没有可核对资料'));
    await commitCheckpoint(db,{taskId,attemptId,now:now(),data:{rag:state.snapshot(),coverage:'partial',coverageRatio:0,
      subgoals:[],documents:[],records:[],pendingStepIds:[],queryHistory:[query],rewriteEvents:[],rewriteRounds:0,cumulative,stopReason:'wall'}});
    await finishTask(db,{taskId,attemptId,now:now(),status:'interrupted',attemptState:'timeout',stopReason:'wall',cumulative});
    const claimed=await claimResume(db,{taskId,ownerId:user.id,attemptId:randomUUID(),now:now()});assert.ok(claimed.ok);
    const checkpoint=parseCheckpoint((await getLatestCheckpoint(db,taskId))!);
    assert.ok(checkpoint.plan.rag);assert.ok(!JSON.stringify(checkpoint).includes(expected));
    const restore=()=>new RagRunState({profile:'legacy',intent:'fact',snapshot:checkpoint.plan.rag!});
    const resumed=restore(),pool=new EvidencePool(),last=await retrieve(resumed,pool);
    const hit=pool.all().find(e=>e.kind==='knowledge'&&e.text.includes(expected));
    const supported=hit?.kind==='knowledge'&&(await readSourceRef(db,hit.source)).body.includes(expected);
    const receipt={workspace,taskId,query,corpus:2049,corpusDigest:createHash('sha256').update(JSON.stringify(sources.map(s=>s.text))).digest('hex'),
      budget:{calls:2,limit:1,runEvidenceTokens:24000},firstHits:first.details.hitCount,resumedHits:last.details.hitCount,
      firstCoverage:first.details.rag?.coverage,finalCoverage:last.details.rag?.coverage,finalSource:hit?.kind==='knowledge'?hit.source.sourceId:null,
      supportsExpectedClause:!!supported,elapsedMs:Math.round(performance.now()-start),model:'none / keyword + fixed missing reranker',costUsd:0};
    await writeFile(join(env.folder,'result.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
    assert.ok(supported,'resumed search must find the only supporting original in source 2049');
    assert.equal(last.details.rag?.coverage.state,'complete');assert.equal(resumed.pendingSearch,undefined);
    const missingQuery='absentfollowupterm';
    const followUp=await retrieveResearchKnowledge({db,config,pool,ragState:resumed},{...question,query:missingQuery},
      {vectors,authorizedSourceIds:[sources.at(-1)!.sourceId]});
    assert.equal(followUp.details.hitCount,0);
    assert.ok(followUp.details.rag?.coverage.missing.some(gap=>gap.includes(missingQuery)));
    assert.ok(!followUp.details.rag?.coverage.missing.includes('没有可核对资料'));
    assert.equal(pool.get(hit!.id),hit,'a missing follow-up preserves the original evidence and citation ID');

    const retryState=restore(),beforeRetry=retryState.snapshot().searchPages;
    const clientQuery=vectors.client.query.bind(vectors.client);
    vectors.client.query=async()=>{throw new Error('synthetic temporary search outage');};
    try{
      const failed=await retrieve(retryState,new EvidencePool());
      assert.equal(failed.details.scopeAdvanced,false);
      assert.deepEqual(retryState.snapshot().searchPages,beforeRetry);
    }finally{vectors.client.query=clientQuery;}
    const retried=await retrieve(retryState,new EvidencePool());
    assert.equal(retried.details.hitCount,1);

    await owner.query("UPDATE platform_sources SET state='withdrawn' WHERE id=$1",[sources.at(-1)!.sourceId]);
    const denied=await retrieve(restore(),new EvidencePool());assert.equal(denied.details.hitCount,0);
  });
}finally{await env.close();}
