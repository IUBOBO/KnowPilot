import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {isolatedRagEnvironment} from './fixtures/rag/isolated.ts';
import {applyPlatformUpgrades} from '../apps/server/src/db/platform-upgrades.ts';
import {stageSourceVersion} from '../apps/server/src/indexing/sources.ts';
import {KnowledgeVectorIndex} from '../apps/server/src/indexing/qdrant.ts';
import {IndexWorker} from '../apps/server/src/indexing/worker.ts';
import {mockResearchModels} from '../apps/server/src/research/check-support.ts';
import {runAsk} from '../apps/server/src/agent/ask-run.ts';
import {ResearchRuntime} from '../apps/server/src/research/runtime.ts';
import {createTopic,admitRun} from '../apps/server/src/research/repo.ts';
import {getLatestCheckpoint,parseCheckpoint} from '../apps/server/src/agent/task-store.ts';
import {admitRagState,parseRagConsent} from '../apps/server/src/retrieval/admission.ts';
import {assertRagSourcesCurrent} from '../apps/server/src/agent/rag-knowledge.ts';
import {legacyResponse} from '../apps/server/src/chat/service.ts';
const e=await isolatedRagEnvironment('research-v3');
try{
 await applyPlatformUpgrades(e.owner);process.env['QDRANT_URL']='http://127.0.0.1:16433';
 const cfg={...e.cfg,embedModelDir:join(e.folder,'missing-model-fixture'),deepseekApiKey:'synthetic-no-network'};
 const vectors=new KnowledgeVectorIndex(process.env['QDRANT_URL'],e.vectors.model),worker=new IndexWorker(e.db,cfg,{vectors});
 const token='jointresearchv3probe',bodies={document:token+' 原始资料规定样品须保持四摄氏度。',wiki:token+' 手册要求交接时核对保存记录。',faq:token+' 标准答案要求先完成培训再操作。'};
 await e.under(async()=>{
  await e.db.postgres.query("INSERT INTO workspace_rag_profiles(workspace_id,profile) VALUES($1,'rag-v2')",[e.workspace]);
  assert.equal((await admitRagState(e.db,'测试')).profile,'legacy');
  assert.throws(()=>parseRagConsent({knowledgeProtocolVersion:3,consentConfirmed:true}));
  for(const kind of ['document','wiki','faq'] as const){const id='research-v3-'+kind+'-'+randomUUID(),vector=new Float32Array(1024);vector[0]=1;
   const staged=await stageSourceVersion(e.db,{...(kind==='document'?{sourceId:id}:{}),kind,title:kind+'合成资料',body:bodies[kind],visibility:'private',modelKey:vectors.model.key,
    metadata:kind==='faq'?{question:'合成样品怎么操作',answer:bodies.faq,conditions:['仅限已培训人员'],counterexamples:['未经批准不可操作']}: {},
    parts:[{id:id+'-part',body:bodies[kind],recordKind:kind==='document'?'document_chunk':kind==='wiki'?'wiki_section':'faq_answer',locator:kind==='document'?{chunkId:id+'-part',page:null,sectionPath:['合成章节']}:kind==='wiki'?{sectionId:id+'-part'}:{answerPartId:id+'-part'},vector,vectorModel:vectors.model.key}]});
   const job=await worker.claim();assert.equal(job?.job_id,staged.jobId);assert.equal(await worker.process(job!),'activated');
  }
 });
 const consent={knowledgeProtocolVersion:3 as const,consentVersion:3 as const,allowFullDocumentRead:false};let calls=0;
 const makeModels=()=>{let searched=false;return mockResearchModels({toolCall:context=>{calls++;
  if(!searched){searched=true;return {name:'retrieve_evidence',arguments:{query:token,mode:'keyword',limit:8}};}
  const payload=JSON.stringify(context),ids=[...payload.matchAll(/\[(E\d+)\] 【(原始文档|Wiki 章节|FAQ 标准问答)】/gu)];const byKind=new Map(ids.map(m=>[m[2]!,m[1]!]));assert.equal(byKind.size,3,'all three kinds reach actual model context');assert.ok(payload.includes('仅限已培训人员')&&payload.includes('未经批准不可操作'));
  return {name:'submit_answer',arguments:{answer:[...byKind].map(([kind,id])=>kind+'参与分析['+id+']').join('\n'),quotes:[...byKind].map(([kind,id])=>({evidence_id:id,quote:bodies[kind==='原始文档'?'document':kind==='Wiki 章节'?'wiki':'faq']})),evidence_gaps:[],limits:['模拟流程验收'],confidence_notes:[],conflicts:[]}};
 }});};
 await e.under(async()=>{
  const answer=await runAsk({db:e.db,config:cfg,models:makeModels()},{question:'分析'+token+'相关保存要求',user:e.user,consentConfirmed:true,...consent});
  assert.equal(answer.answer.citations.length,3);assert.ok(answer.answer.citations.every(c=>c.evidenceReference?.version===3));
  const checkpoint=parseCheckpoint((await getLatestCheckpoint(e.db,answer.delivery.taskId!))!);assert.equal(checkpoint.plan.rag?.profile,'rag-v2');assert.equal(checkpoint.evidence.ragEvidence?.length,3);assert.ok(!JSON.stringify(checkpoint).includes(bodies.document),'checkpoint excludes original material');
 });
 const runtime=new ResearchRuntime({db:e.db,config:cfg,models:makeModels()});
 try{await e.under(async()=>{
  const topic=await createTopic(e.db,e.user.id,'新版联合研究合成验收'),{run}=await admitRun(e.db,e.user,topic.id,randomUUID(),'分析'+token+'相关保存要求',undefined,consent);
  assert.equal(JSON.parse(run.rag_profile_json!).profile,'rag-v2');const answer=await runtime.execute(e.user.id,run.id);assert.equal(answer.answer.citations.length,3);assert.ok(answer.answer.citations.every(c=>c.evidenceReference?.version===3));
  const before=calls;await runtime.execute(e.user.id,run.id);assert.equal(calls,before,'history does not replay model calls');
  const wiki=answer.answer.citations.find(c=>c.sourceType==='knowledge'&&c.source.kind==='wiki');assert.ok(wiki?.sourceType==='knowledge');if(wiki.sourceType!=='knowledge')throw Error();const vector=new Float32Array(1024);vector[0]=1;
  const update=await stageSourceVersion(e.db,{sourceId:wiki.source.sourceId,expectedRevision:1,kind:'wiki',title:'新版手册',body:bodies.wiki+'新增条件。',visibility:'private',metadata:{},modelKey:vectors.model.key,parts:[{id:'new-wiki-part',body:bodies.wiki+'新增条件。',recordKind:'wiki_section',locator:{sectionId:'new-wiki-part'},vector,vectorModel:vectors.model.key}]});const updatedJob=await worker.claim();assert.equal(updatedJob?.job_id,update.jobId);await worker.process(updatedJob!);const historical=await legacyResponse(e.db,cfg,e.user,answer);assert.ok(historical);assert.ok(historical.answer.citations.find(c=>c.sourceType==='knowledge'&&c.source.kind==='wiki')?.evidenceReference?.historical);const oldCalls=calls;await runtime.execute(e.user.id,run.id);assert.equal(calls,oldCalls,'changed but authorized historical revisions are read without replay');
  const state=await admitRagState(e.db,'查找',consent),ref=answer.answer.citations.find(c=>c.sourceType==='knowledge')!;assert.equal(ref.sourceType,'knowledge');if(ref.sourceType!=='knowledge')throw Error();state.bind(ref.source);
  await e.db.postgres.query("UPDATE platform_sources SET state='withdrawn' WHERE id=$1",[ref.source.sourceId]);await assert.rejects(assertRagSourcesCurrent(e.db,state),/原任务已保留/);
  await assert.rejects(runtime.execute(e.user.id,run.id),/不可访问|依据已变化/);assert.equal(calls,oldCalls,'withdrawn answers do not replay model calls');
 });}finally{await runtime.shutdown();}
 await writeFile(join(e.folder,'result.json'),JSON.stringify({status:'PASS',checks:['new_protocol_opt_in','old_admission_legacy','temporary_three_sources','durable_three_sources','v3_quote_refs','checkpoint_without_body','history_no_replay','stale_source_rebase'],generation:'mock_only',ranking:'missing_model_fallback_fixture',cloudCalls:0},null,2));console.log('PASS RAG research v3: dual runtimes, protocol, checkpoints, original quote refs and rebase');
}finally{await e.close();}
