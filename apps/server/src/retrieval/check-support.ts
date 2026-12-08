import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Value } from 'typebox/value';
import { RetrievalResultV2Schema, type AuthUser } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import type { PgDatabase } from '../db/pg-database.ts';
import { asWorkspaceUser } from '../db/application.ts';
import { stageSourceVersion, type StageSourceInput } from '../indexing/sources.ts';
import { IndexWorker } from '../indexing/worker.ts';
import type { KnowledgeVectorIndex } from '../indexing/qdrant.ts';
import { readSourceRef, retrieveUnified } from './unified.ts';

export async function checkUnifiedRetrieval(db:PgDatabase,config:AppConfig,admin:AuthUser,workspace:string,vectors:KnowledgeVectorIndex):Promise<void>{
  const worker=new IndexWorker(db,config,{vectors});
  const under=<T>(run:()=>Promise<T>)=>asWorkspaceUser(db,admin,workspace,run);
  const vec=new Float32Array([1,0,0,0]);
  const index=async(input:StageSourceInput)=>{
    const staged=await under(()=>stageSourceVersion(db,input)),job=await worker.claim();assert.equal(job?.job_id,staged.jobId);await worker.process(job!);return staged;
  };
  const document=await index({sourceId:'check-doc',kind:'document',title:'合成资料',body:'合成内容',metadata:{originalHash:'a'.repeat(64)},visibility:'workspace',modelKey:vectors.model.key,
    parts:[{id:'check-chunk',body:'合成内容',locator:{chunkId:'check-chunk',page:2,sectionPath:['合成章节']},recordKind:'document_chunk',vector:vec,vectorModel:vectors.model.key}]});
  const faq=await index({kind:'faq',title:'合成样品如何保存',body:'合成样品在批准的条件下保存。',metadata:{question:'合成样品如何保存',answer:'合成样品在批准的条件下保存。',conditions:{},counterexamples:[]},visibility:'workspace',modelKey:vectors.model.key,
    parts:[{id:'faq-question',body:'合成样品如何保存',locator:{answerPartId:'faq-answer'},recordKind:'faq_question',vector:vec,vectorModel:vectors.model.key},
      {id:'faq-alias',body:'怎样保存合成样品',locator:{answerPartId:'faq-answer'},recordKind:'faq_alias',vector:vec,vectorModel:vectors.model.key},
      {id:'faq-answer',body:'合成样品在批准的条件下保存。',locator:{answerPartId:'faq-answer'},recordKind:'faq_answer',vector:vec,vectorModel:vectors.model.key}]});
  const options={vectors,embedQuery:async()=>vec};
  const request={version:2 as const,workspaceId:workspace,query:'合成',limit:30,requestedStrategy:'hybrid' as const};
  const result=await under(()=>retrieveUnified(db,{...config,rerankEnabled:false},request,options));
  assert.ok(Value.Check(RetrievalResultV2Schema,result));
  assert.deepEqual(new Set(result.hits.map(h=>h.source.kind)),new Set(['document','wiki','faq']));
  assert.equal(result.hits.filter(h=>h.source.sourceId===faq.sourceId).length,1,'FAQ question/aliases/answer must collapse before fusion');
  const doc=result.hits.find(h=>h.source.sourceId===document.sourceId)!;assert.equal(doc.source.kind,'document');
  assert.equal(doc.source.kind==='document'&&doc.source.locator.page,2);
  const selected=await under(()=>retrieveUnified(db,config,{...request,sourceIds:[faq.sourceId]},options));assert.equal(selected.hits.length,1);
  assert.equal((await under(()=>readSourceRef(db,selected.hits[0]!.source))).body,'合成样品在批准的条件下保存。');
  assert.ok(!('chunkId' in selected.hits[0]!.source.locator));
  await assert.rejects(under(()=>retrieveUnified(db,config,{...request,sourceIds:[]},options)));
  const docRef=doc.source;
  if(docRef.kind==='document')await assert.rejects(under(()=>readSourceRef(db,{...docRef,locator:{...docRef.locator,page:99}})));
  const empty=await under(()=>retrieveUnified(db,config,request,{...options,authorizedSourceIds:[]}));assert.equal(empty.hits.length,0);
  const privateBody='秘密合成条件，仅限个人';
  const wiki=(body:string,visibility:'private'|'workspace',dependencies:StageSourceInput['dependencies']=[]):StageSourceInput=>({kind:'wiki',title:'合成知识',body,metadata:{},visibility,dependencies,modelKey:vectors.model.key,
    parts:[{body,locator:{sectionId:'intro'},recordKind:'wiki_section',vector:vec,vectorModel:vectors.model.key}]});
  const personal=await index(wiki(privateBody,'private'));
  const derivedBody='一级秘密合成摘要';
  const derived=await index(wiki(derivedBody,'workspace',[{sourceId:personal.sourceId,revision:1,contentHash:createHash('sha256').update(privateBody).digest('hex')}]));
  const nested=await index(wiki('二级秘密合成摘要','workspace',[{sourceId:derived.sourceId,revision:1,contentHash:createHash('sha256').update(derivedBody).digest('hex')}]));
  const group=await under(()=>retrieveUnified(db,config,{...request,query:'秘密合成'}, {...options,publicOnly:true}));
  const privateIds=new Set([personal.sourceId,derived.sourceId,nested.sourceId]);assert.ok(group.hits.every(h=>!privateIds.has(h.source.sourceId)));
  const root=await index(wiki('合成根资料，保存条件 4 ℃','workspace'));
  const rootHash=createHash('sha256').update('合成根资料，保存条件 4 ℃').digest('hex');
  const dep=[{sourceId:root.sourceId,revision:1,contentHash:rootHash}];
  const derivedA=await index(wiki('合成根资料的手册摘要，保存条件 4 ℃','workspace',dep));
  const derivedB=await index({...wiki('合成根资料的问答摘要，保存条件 4 ℃','workspace',dep),kind:'faq',metadata:{question:'合成根资料怎样保存',answer:'合成根资料保存条件 4 ℃',aliases:[],conditions:[],counterexamples:[]},parts:[{body:'合成根资料保存条件 4 ℃',locator:{answerPartId:'root-faq-answer'},recordKind:'faq_answer',vector:vec,vectorModel:vectors.model.key}]});
  const conflict=await index(wiki('另一份合成来源明确要求 20 ℃，与 4 ℃ 的条件冲突','workspace'));
  const familyIds=[root.sourceId,derivedA.sourceId,derivedB.sourceId,conflict.sourceId];
  const family=await under(()=>retrieveUnified(db,{...config,rerankEnabled:false},{...request,sourceIds:familyIds,limit:4},options));
  assert.equal(family.originRootCount,2);assert.equal(new Set(family.hits.filter(h=>h.source.sourceId!==conflict.sourceId).map(h=>JSON.stringify(h.originRootIds))).size,1);
  const bounded=await under(()=>retrieveUnified(db,{...config,rerankEnabled:false},{...request,sourceIds:familyIds,limit:2},options));assert.ok(bounded.hits.some(h=>h.source.sourceId===conflict.sourceId),'independent conflicting source must survive derivative crowding');
  const metrics=async(result:typeof family)=>{
    let valid=0;for(const hit of result.hits){const read=await under(()=>readSourceRef(db,hit.source));if(read.body.includes(hit.excerpt))valid++;}
    return {recall:{retrieved:result.hits.length,expected:4,ratio:result.hits.length/4},ranking:{conflictingRootRank:result.hits.findIndex(h=>h.source.sourceId===conflict.sourceId)+1,sourceOrder:result.hits.map(h=>h.source.sourceId)},
      context:{originRootCount:result.originRootCount,characters:result.hits.reduce((n,h)=>n+h.excerpt.length,0),kinds:[...new Set(result.hits.map(h=>h.source.kind))]},citations:{resolvedAndExcerptMatched:valid,total:result.hits.length},answer:{status:'NOT_RUN',reason:'No real model/material/budget authorization. Mock result submission is covered separately; no semantic-support score claimed.'}};
  };
  const evalDir=join(config.repoRoot,'tmp/eval');await mkdir(evalDir,{recursive:true});
  await writeFile(join(evalDir,'platform-five-dimensions-'+Date.now()+'.json'),JSON.stringify({version:1,status:'PASS_LOCAL_RETRIEVAL',fixture:'origin-root-v1',fixtureSha256:createHash('sha256').update(JSON.stringify(['合成根资料，保存条件 4 ℃','合成根资料的手册摘要，保存条件 4 ℃','合成根资料保存条件 4 ℃','另一份合成来源明确要求 20 ℃，与 4 ℃ 的条件冲突'])).digest('hex'),query:request.query,environment:{node:process.version,postgres:'18.7',qdrant:'1.20.3',embedding:'synthetic 4-dimensional vector; not real semantic inference',rerank:false},changedParameter:'limit: 2 → 4; controlled parameter comparison, not a pre/post-main improvement claim',before:await metrics(bounded),after:await metrics(family),externalModelCalls:0},null,2));
  const intersection=await under(()=>retrieveUnified(db,config,{...request,sourceIds:[docRef.sourceId],sourceRefs:[family.hits.find(h=>h.source.sourceId===conflict.sourceId)!.source]},options));assert.equal(intersection.hits.length,0);
  await under(()=>db.postgres.query('UPDATE platform_sources SET visibility=\'private\' WHERE id=$1',[root.sourceId]));
  const revoked=await under(()=>retrieveUnified(db,config,{...request,sourceIds:familyIds},{...options,publicOnly:true}));assert.ok(revoked.hits.every(h=>!new Set([root.sourceId,derivedA.sourceId,derivedB.sourceId]).has(h.source.sourceId)),'stale Qdrant points cannot bypass recursive ACL');
  console.log('PASS: origin-root grouping, derivative context diversity, conflicting root retained, intersected scope, stale Qdrant ACL exclusion.');
  console.log('PASS: three-source hybrid retrieval, canonical page/section/FAQ locators, FAQ grouping, selected/empty scope, forged page refusal, recursive private-source exclusion from group context.');
}
