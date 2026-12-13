import {checkKnowledgeJobStatus} from './job-status-check.ts';
import assert from 'node:assert/strict';
import {checkChatHistory} from '../chat/check-support.ts';
import {checkKnowledgeScheduling} from './scheduling-check.ts';
import {randomUUID} from 'node:crypto';
import type {Client} from 'pg';
import type {AuthUser} from '@knowpilot/shared';
import {createAssistantMessageEventStream,type AssistantMessage} from '@earendil-works/pi-ai';
import {createLabModels} from '../agent/models.ts';
import type {AppConfig} from '../config.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import {asWorkspaceUser} from '../db/application.ts';
import type {KnowledgeVectorIndex} from '../indexing/qdrant.ts';
import {previewKnowledgeModel,confirmKnowledgeModel,executeKnowledgeJob} from './model-workflow.ts';

export async function checkKnowledgeWorkflow(db:PgDatabase,owner:Client,config:AppConfig,admin:AuthUser,workspace:string,vectors:KnowledgeVectorIndex){
 const under=<T>(run:()=>Promise<T>)=>asWorkspaceUser(db,admin,workspace,run);
 let calls=0;const models=createLabModels();models.streamSimple=(model,context)=>{
   calls++;const stream=createAssistantMessageEventStream();const message=context.messages.at(-1)!;
   const content='content' in message?message.content:'';const text=typeof content==='string'?content:Array.isArray(content)?content.filter(p=>p.type==='text').map(p=>p.text).join(''):'';
   const input=JSON.parse(text);
   assert.equal(input.task,'answer');assert.deepEqual(new Set(input.evidence.map((s:{kind:string})=>s.kind)),new Set(['document']));
   const output:AssistantMessage={role:'assistant',api:model.api,provider:model.provider,model:model.id,content:[{type:'toolCall',id:randomUUID(),name:'submit_verified_result',arguments:{text:'引用合成资料。',citations:input.evidence.map((s:{key:string;text:string})=>({key:s.key,excerpt:s.text.slice(0,5)}))}}],usage:{input:100,output:50,cacheRead:0,cacheWrite:0,totalTokens:150,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'toolUse',timestamp:Date.now()};
   queueMicrotask(()=>{stream.push({type:'done',reason:'toolUse',message:output});stream.end();});return stream;
 };
 const deps={db,config:{...config,embedModelDir:'does-not-exist',rerankEnabled:false},models};
 const input={question:'合成内容',sourceIds:['check-doc'],maxRequests:1,maxTokens:24000};
 for(const kind of ['wiki','faq'])await assert.rejects(under(()=>previewKnowledgeModel(deps,{...input,kind})));
 const preview=await under(()=>previewKnowledgeModel(deps,{...input,kind:'answer'}));assert.equal(calls,0);
 const queued=await under(()=>confirmKnowledgeModel(db,preview.consentId,'fixture-answer'));
 assert.deepEqual(await under(()=>confirmKnowledgeModel(db,preview.consentId,'fixture-answer')),queued);
 const claim=(await db.postgres.query<{job_id:string;token:string}>('SELECT * FROM knowpilot.claim_knowledge_job()'))[0]!;
 await under(()=>executeKnowledgeJob(deps,claim.job_id,claim.token,undefined,{vectors,embedQuery:async()=>new Float32Array([1,0,0,0])}));
 assert.equal(calls,1);
 await checkChatHistory(db,owner,deps.config,admin,workspace,'check-doc',queued.jobId);
 await checkKnowledgeScheduling(db,owner,admin,workspace);
 await checkKnowledgeJobStatus(db,owner,config,workspace);
 console.log('PASS: answer authorization and job idempotence, verified document citations, retired generation types rejected.');
}
