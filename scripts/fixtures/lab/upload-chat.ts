import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {serve} from '@hono/node-server';
import type {
  ChatTurnResult, DocumentIngestJob, ListKnowledgeSourcesResponse, RetrievalResultV2, UploadDocumentResponse,
} from '@knowpilot/shared';
import {createApp} from '../../../apps/server/src/app.ts';
import {SESSION_COOKIE} from '../../../apps/server/src/auth/session.ts';
import {createLabModels} from '../../../apps/server/src/agent/models.ts';
import {embeddingModelKey,loadConfig} from '../../../apps/server/src/config.ts';
import type {PgDatabase} from '../../../apps/server/src/db/pg-database.ts';
import {EMBED_DIM,isModelReady} from '../../../apps/server/src/documents/embed.ts';
import {startDocumentIngestWorker} from '../../../apps/server/src/documents/ingest-worker.ts';
import {IndexWorker,startIndexWorker} from '../../../apps/server/src/indexing/worker.ts';
import {KnowledgeVectorIndex} from '../../../apps/server/src/indexing/qdrant.ts';

/** The caller provides its newly created synthetic database, workspace, session and private file root. */
export async function checkUploadedDocument(db:PgDatabase,workspace:string,session:string,folder:string){
  const {databaseConfigFile:_,...defaults}=loadConfig();
  const config={...defaults,repoRoot:folder,dbPath:join(folder,'anchor.sqlite'),dataRoot:join(folder,'datasets'),
    documentSourceRoot:folder,uploadDir:join(folder,'uploads'),documentArtifactSourceRoot:folder,
    documentArtifactRoot:join(folder,'document-artifacts'),deepseekApiKey:undefined};
  const models=createLabModels();
  models.streamSimple=()=>{throw Error('The upload fixture must not send data to an external model');};
  const app=await createApp({db,config,models,schemaVersion:61,startedAt:Date.now()});
  const server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
  await once(server,'listening');
  const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const vectors=new KnowledgeVectorIndex(process.env.QDRANT_URL??'http://127.0.0.1:16333',
    {key:embeddingModelKey(config),dimensions:EMBED_DIM},'kp_upload_'+randomUUID().replaceAll('-',''));
  const headers={cookie:SESSION_COOKIE+'='+session,'x-knowpilot-workspace':workspace,'x-knowpilot-protocol':'2'};
  async function request(path:string,input?:object|FormData,expected=200){
    const form=input instanceof FormData;
    const response=await fetch(origin+path,{method:input===undefined?'GET':'POST',
      headers:form?headers:{...headers,'content-type':'application/json'},
      ...(input!==undefined&&{body:form?input:JSON.stringify(input)})});
    if(response.status!==expected)throw Error(path+' returned '+response.status+' '+await response.text());
    return response;
  }
  const text='合成项目 Rosetta 的归档口令是紫色松果七号。\n归档时由数据值班员复核。';
  const start=performance.now();
  let stopParse:(()=>Promise<void>)|undefined,stopIndex:(()=>Promise<void>)|undefined;
  try{
    const form=new FormData();
    form.set('file',new File([text],'归档说明.txt',{type:'text/plain;charset=utf-8'}));
    form.set('title','Rosetta 归档说明');form.set('material','knowledge');form.set('consentConfirmed','true');
    const receipt=await (await request('/api/v1/documents',form,201)).json() as UploadDocumentResponse;
    assert.equal(receipt.duplicated,false);assert.equal(receipt.job.status,'QUEUED');
    stopParse=startDocumentIngestWorker(db,config);
    stopIndex=startIndexWorker(new IndexWorker(db,config,{vectors}));
    const id=receipt.document.id,deadline=Date.now()+120_000;
    let job:DocumentIngestJob;
    for(;;){
      job=await (await request('/api/v1/document-ingest-jobs/'+receipt.job.jobId)).json() as DocumentIngestJob;
      assert.notEqual(job.status,'FAILED',JSON.stringify(job));
      if(job.status==='COMPLETED')break;
      assert.ok(Date.now()<deadline,JSON.stringify(job));await delay(250);
    }
    const query='Rosetta 的归档口令是什么？',sourceIds=[id];
    let indexState:string;
    for(;;){
      const library=await (await request('/api/v2/sources?kind=document&q=Rosetta')).json() as ListKnowledgeSourcesResponse;
      const item=library.sources.find(s=>s.id===id);
      if(item?.grounded&&['ready','partial'].includes(item.indexState)){indexState=item.indexState;break;}
      assert.notEqual(item?.indexState,'failed',JSON.stringify(item));
      assert.ok(Date.now()<deadline,JSON.stringify(item));await delay(250);
    }
    const retrieval=await (await request('/api/v2/retrieval',{version:2,workspaceId:workspace,requestedStrategy:'hybrid',query,limit:4,sourceIds})).json() as RetrievalResultV2;
    assert.ok(retrieval.hits.some(hit=>hit.source.sourceId===id&&hit.excerpt.includes('紫色松果七号')),JSON.stringify(retrieval));
    const turn=await (await request('/api/v2/chat/resolve',{query,sourceIds,requestId:randomUUID()})).json() as ChatTurnResult;
    const citation=turn.answer.citations.find(c=>c.source.sourceId===id&&c.excerpt.includes('紫色松果七号'));
    assert.ok(citation,JSON.stringify(turn.answer));assert.match(turn.answer.text,/紫色松果七号/);
    assert.ok(turn.answer.citations.every(c=>c.source.sourceId===id));
    const opened=await (await request('/api/v2/sources/read',{version:2,source:citation.source})).json() as {body:string};
    assert.ok(opened.body.includes(citation.excerpt));
    const original=await request('/api/v2/sources/'+id+'/original?revision='+citation.source.revision);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(text));
    return {uploadStatus:201,job:job.status,indexState,parsedChunks:job.ingest?.chunkCount,modelInstalled:isModelReady(config),
      model:embeddingModelKey(config),search:retrieval.actualStrategy,matchedBy:retrieval.hits[0]!.matchedBy,answerMode:turn.answer.mode,
      citations:turn.answer.citations.length,excerpt:citation.excerpt,revision:citation.source.revision,
      originalBytes:Buffer.byteLength(text),elapsedMs:Math.round(performance.now()-start)};
  }finally{
    try{await stopParse?.();await stopIndex?.();}
    finally{
      await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
      const collection=vectors.collection(workspace);
      if((await vectors.client.collectionExists(collection)).exists)await vectors.client.deleteCollection(collection);
    }
  }
}
