// Product API rehearsal with two synthetic originals, real persistence and a deterministic Pi transport.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isolatedRagEnvironment } from './fixtures/rag/isolated.ts';
import { mockResearchModels } from '../apps/server/src/research/check-support.ts';
import { researchRuntime } from '../apps/server/src/research/runtime.ts';
import { createApp } from '../apps/server/src/app.ts';
import { createSession, SESSION_COOKIE } from '../apps/server/src/auth/session.ts';
import { IndexWorker } from '../apps/server/src/indexing/worker.ts';
import { startDocumentIngestWorker } from '../apps/server/src/documents/ingest-worker.ts';

const papers = [
  { title:'合成论文甲', quote:'在白天拍摄时，甲方法的准确率为 91%。' },
  { title:'合成论文乙', quote:'在白天拍摄时，乙方法的准确率为 87%。' },
];
const body = (paper:typeof papers[number]) => 'fieldtrialprobe\n'+paper.quote+'\n夜间样本未纳入试验。';
const started=performance.now(), e=await isolatedRagEnvironment('research-workflow');
process.env.QDRANT_URL='http://127.0.0.1:16433';
const cfg={...e.cfg,deepseekApiKey:'mock-transport',embedModelDir:join(e.folder,'absent-model')};
let mode:'compare'|'continue'|'post-withdraw'='compare', calls=0;
const prompts:string[]=[];
const models=mockResearchModels({toolCall:context=>{
  calls++;
  const payload=JSON.stringify(context);
  prompts.push(payload);
  if(mode==='compare' && !payload.includes('【原始文档】《合成论文'))return {name:'retrieve_evidence',arguments:{query:'fieldtrialprobe',mode:'keyword',limit:6}};
  const quotes=mode==='compare'?papers.flatMap(p=>{
    const id=payload.match(new RegExp('\\[(E[0-9]+)\\] 【原始文档】《'+p.title+'》'))?.[1];
    return id&&payload.includes(p.quote)?[{evidence_id:id,quote:p.quote}]:[];
  }):[];
  return {name:'submit_answer',arguments:{
    answer:quotes.length?quotes.map(q=>q.quote+'['+q.evidence_id+']').join('\n'):'记录本次研究范围。',
    quotes,evidence_gaps:[],limits:[],confidence_notes:[],conflicts:[],
  }};
}});
const deps={db:e.db,config:cfg,models};
const app=await createApp({...deps,schemaVersion:61,startedAt:Date.now()});
const session=async()=>SESSION_COOKIE+'='+(await createSession(e.db,{userId:e.user.id,now:new Date(),idleDays:2,maxDays:2,ip:null,userAgent:'workflow-check'})).token;
let cookie=await session();
async function request(path:string,method='GET',input?:unknown){
  const form=input instanceof FormData,headers:Record<string,string>={cookie,'x-knowpilot-workspace':e.workspace,'x-knowpilot-protocol':'2'};
  if(!form)headers['content-type']='application/json';
  const response=await app.request(path,{method,headers,...(input===undefined?{}:{body:form?input:JSON.stringify(input)})});
  if(!response.ok)throw Error(method+' '+path+' '+response.status+' '+await response.text());
  return response;
}
const json=async(path:string,method='GET',input?:unknown)=>(await request(path,method,input)).json();
const checks:{step:string;pass:boolean;ms:number}[]=[];
let last=started;
function record(step:string,pass:boolean){
  const t=performance.now();checks.push({step,pass,ms:Math.round(t-last)});last=t;
}
const result:Record<string,unknown>={corpusSha256:createHash('sha256').update(JSON.stringify(papers.map(body))).digest('hex'),model:'deterministic mockResearchModels',externalCostUsd:0,checks};
let stopIngest:(()=>Promise<void>)|undefined;
try{
  // Both workers claim globally. Only run this against a dedicated fixture database.
  const {rows:[queue]}=await e.owner.query(`SELECT
    (SELECT COUNT(*) FROM documents) AS documents,
    (SELECT COUNT(*) FROM index_outbox) AS index_jobs,
    (SELECT COUNT(*) FROM document_ingest_jobs) AS ingest_jobs`);
  assert.ok(Object.values(queue).every(n=>Number(n)===0),'requires a dedicated empty fixture database and job queues');
  const worker=new IndexWorker(e.db,cfg);
  const uploads=[];
  for(const p of papers){
    const form=new FormData();form.set('file',new File([body(p)],p.title+'.txt'));form.set('title',p.title);form.set('material','paper');form.set('consentConfirmed','true');
    uploads.push(await json('/api/v1/documents','POST',form));
  }
  stopIngest=startDocumentIngestWorker(e.db,cfg);
  for(const receipt of uploads){
    const deadline=Date.now()+15000;
    for(;;){
      const job=await json('/api/v1/document-ingest-jobs/'+receipt.job.jobId);
      if(job.status==='COMPLETED')break;
      assert.notEqual(job.status,'FAILED',JSON.stringify(job));assert.ok(Date.now()<deadline,JSON.stringify(job));await delay(100);
    }
  }
  await stopIngest();stopIngest=undefined;
  for(const receipt of uploads){
    const job=await worker.claim();assert.ok(job&&uploads.some(r=>r.document.id===job.source_id));await worker.process(job);
  }
  record('upload_parse_index',true);
  for(const [i,r] of uploads.entries()){
    assert.equal(await (await request('/api/v2/sources/'+r.document.id+'/original?revision=1')).text(),body(papers[i]!));
    await json('/api/v2/sources/'+r.document.id+'/visibility','POST',{visibility:'workspace',expectedRevision:1,expectedOrganizationRevision:1});
  }
  record('original_bytes',true);
  await e.owner.query("INSERT INTO workspace_rag_profiles(workspace_id,profile) VALUES($1,'rag-v2')",[e.workspace]);
  const topic=await json('/api/v1/research-topics','POST',{title:'合成论文比较'});
  const base='/api/v1/research-topics/'+topic.id;
  const consent={consentConfirmed:true,knowledgeProtocolVersion:3,consentVersion:3,conversationId:topic.id};
  const ask=(question:string)=>json('/api/v1/ask','POST',{...consent,clientRequestId:randomUUID(),question});
  const comparison=await ask('比较 fieldtrialprobe 两份论文在白天的准确率，并给出原句。');
  const cites=comparison.answer.citations;
  const supported=papers.filter((p,i)=>cites.some((c:any)=>c.source?.sourceId===uploads[i].document.id&&JSON.stringify(c).includes(p.quote))&&comparison.answer.answer.includes(p.quote)).length;
  result.quotes={supported,expected:2,citations:cites.length};record('comparison_and_original_support',supported===2);
  const note=await json(base+'/memories','POST',{kind:'constraint',text:'仅限白天的录像。',confirmed:true});
  const draft=await json('/api/v2/proposals','POST',{kind:'wiki',title:'白天录像比较草稿',body:comparison.answer.answer,dependencies:await Promise.all(uploads.map(async r=>{
    const {source}=await json('/api/v2/sources/'+r.document.id);return {sourceId:source.id,revision:source.revision,contentHash:source.contentHash};
  }))});
  record('draft',draft.proposal.state==='draft');
  const yesterday=new Date(Date.now()-86400000).toISOString();
  await e.owner.query('UPDATE research_runs SET started_at=$1 WHERE id=$2',[yesterday,comparison.runId]);
  await (await researchRuntime(deps)).shutdown();cookie=await session();
  const restored=await json(base+'/history');
  record('reopened_prior_day_history',restored.items.some((r:any)=>r.started_at===yesterday&&r.response?.runId===comparison.runId));
  const changed=await json(base+'/memories/'+note.id,'PATCH',{revision:note.revision,text:'仅限白天的固定机位。'});
  mode='continue';prompts.length=0;
  await ask('继续研究，复述适用范围。');
  record('condition_correction_context',changed.revision===note.revision+1&&prompts.some(p=>p.includes('仅限白天的固定机位。')));
  const submitted=await json('/api/v2/proposals/'+draft.proposal.id+'/transition','POST',{action:'submit',expectedRevision:draft.proposal.revision});
  const publication=await json('/api/v2/proposals/'+draft.proposal.id+'/transition','POST',{action:'publish-workspace',expectedRevision:submitted.proposal.revision});
  const publishJob=await worker.claim();assert.equal(publishJob?.job_id,publication.index.jobId);await worker.process(publishJob!);
  record('review_publish',(await json('/api/v2/sources/'+publication.index.sourceId)).source.state==='published');
  await json('/api/v2/sources/'+uploads[0].document.id+'/withdraw','POST',{expectedRevision:1});
  const mem=await json(base+'/memories'),history=await json(base+'/history');
  record('withdrawn_memory_and_history',![mem,history].some(v=>JSON.stringify(v).includes(papers[0]!.quote)));
  mode='post-withdraw';prompts.length=0;
  await ask('继续核对剩余资料。');
  record('withdrawn_model_context',prompts.length>0&&!prompts.some(p=>p.includes(papers[0]!.quote)));
  Object.assign(result,{workspace:e.workspace,user:e.user.id,topic:topic.id,run:comparison.runId,sourceIds:uploads.map(r=>r.document.id),publishedId:publication.index.sourceId,folder:e.folder});
} catch(error){result.error=String(error);console.error(error);process.exitCode=1;}
finally{
  await stopIngest?.();await (await researchRuntime(deps)).shutdown();await e.close();
  Object.assign(result,{mockCalls:calls,elapsedMs:Math.round(performance.now()-started)});
  await writeFile(join(e.folder,'workflow.json'),JSON.stringify(result,null,2));console.log(e.folder,JSON.stringify(result));
  if(checks.some(c=>!c.pass))process.exitCode=1;
}
