import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {join} from 'node:path';
import {isolatedRagEnvironment} from './fixtures/rag/isolated.ts';
import {stageSourceVersion} from '../apps/server/src/indexing/sources.ts';
import {IndexWorker} from '../apps/server/src/indexing/worker.ts';
import {retrieveUnified} from '../apps/server/src/retrieval/unified.ts';
import type {DocumentChunk} from '../apps/server/src/documents/chunk.ts';
const env=await isolatedRagEnvironment('baseline');
const parsed=JSON.parse(await readFile('tmp/rag-refactor/baseline-parser.json','utf8')) as {results:{documentId:string;chunks?:DocumentChunk[]}[]};
const manifest=JSON.parse(await readFile('tmp/rag-refactor/fixtures/manifest.json','utf8')) as {fixtureVersion:string;documents:{id:string;title:string}[];cases:{id:string;question:string;group:string;gold:{documentId:string;nodeKey:string;quote:string}[]}[]};
const worker=new IndexWorker(env.db,env.cfg,{vectors:env.vectors}),sources=new Map<string,string>();
const normalized=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
try{
 for(const doc of manifest.documents){
  const chunks=parsed.results.find(x=>x.documentId===doc.id)?.chunks;if(!chunks?.length)continue;
  const id=env.workspace+'-'+doc.id;sources.set(doc.id,id);
  const staged=await env.under(()=>stageSourceVersion(env.db,{sourceId:id,kind:'document',title:doc.title,body:chunks.map(c=>c.text).join('\n\n'),metadata:{fixture:doc.id},visibility:'private',modelKey:env.vectors.model.key,
   parts:chunks.map((c,i)=>({id:id+'-'+i,body:c.text,recordKind:'document_chunk',locator:{chunkId:id+'-'+i,page:c.page,sectionPath:c.sectionPath}}))}));
  const job=await worker.claim();if(job?.job_id!==staged.jobId)throw Error('Unrelated pending job found; no unrelated job processed');await worker.process(job);
  console.log(JSON.stringify({indexed:doc.id,parts:chunks.length}));
 }
 const cases=[];
 for(const c of manifest.cases){const t=performance.now();const result=await env.under(()=>retrieveUnified(env.db,env.cfg,{version:2,workspaceId:env.workspace,query:c.question,limit:20,requestedStrategy:'hybrid',sourceIds:[...sources.values()]},{vectors:env.vectors}));
  const relevant=result.hits.map(h=>c.gold.some(g=>sources.get(g.documentId)===h.source.sourceId&&normalized(h.excerpt).includes(normalized(g.quote))));
  const covered=c.gold.filter(g=>result.hits.some(h=>sources.get(g.documentId)===h.source.sourceId&&normalized(h.excerpt).includes(normalized(g.quote))));
  const first=relevant.slice(0,10).findIndex(Boolean);
  cases.push({id:c.id,group:c.group,actualStrategy:result.actualStrategy,diagnostics:result.diagnostics,recall20:c.gold.length?covered.length/c.gold.length:null,mrr10:c.gold.length?(first<0?0:1/(first+1)):null,durationMs:performance.now()-t,hits:result.hits});
 }
 const comparable=cases.filter(c=>c.recall20!==null&&['fact','condition','term'].includes(c.group));
 const report={profile:'legacy',manifestVersion:manifest.fixtureVersion,environment:{workspace:env.workspace,database:'isolated-restore',qdrantPort:16433},cloudModelCalls:0,localEmbedding:true,recall20:comparable.reduce((s,c)=>s+c.recall20!,0)/comparable.length,mrr10:comparable.reduce((s,c)=>s+c.mrr10!,0)/comparable.length,cases};
 await writeFile('tmp/rag-refactor/baseline-retrieval.json',JSON.stringify(report,null,2));await writeFile(join(env.folder,'result.json'),JSON.stringify({...report,cases:undefined},null,2));
 console.log(JSON.stringify({recall20:report.recall20,mrr10:report.mrr10,cases:cases.length}));
}finally{await env.close();}
