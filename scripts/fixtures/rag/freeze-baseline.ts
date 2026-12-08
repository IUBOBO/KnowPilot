import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {readFile,writeFile,readdir,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {cpus,totalmem,freemem} from 'node:os';
import {loadConfig,embeddingModelKey} from '../../../apps/server/src/config.ts';
import {rerankModelKey} from '../../../apps/server/src/documents/rerank.ts';
const cfg=loadConfig(),files=[];
async function walk(root:string):Promise<void>{
 for(const item of await readdir(root,{withFileTypes:true})){const path=join(root,item.name);if(item.isDirectory())await walk(path);else if(item.isFile()){
  if(!/\.(json|onnx|model|txt)$/u.test(item.name))continue;
  const hash=createHash('sha256');for await(const data of createReadStream(path))hash.update(data);files.push({path,bytes:(await stat(path)).size,sha256:hash.digest('hex')});
 }}
}
for(const id of [cfg.embedModelId,cfg.rerankModelId])await walk(join(cfg.embedModelDir,id));
const gold=await readFile('tmp/rag-refactor/fixtures/manifest.json'),base=JSON.parse(await readFile('tmp/rag-refactor/baseline-retrieval.json','utf8'));
await writeFile('tmp/rag-refactor/baseline-manifest.json',JSON.stringify({version:1,createdAt:new Date().toISOString(),head:'e8e69813400259df2bb9d5dfc1bebb24dc64393a',sourceCheckpoint:resolve('tmp/backups/rag-20261206-1852-source/manifest.json'),jointCheckpoint:resolve('tmp/backups/rag-20261206-1852/manifest.json'),restore:resolve('tmp/restores/rag-20261206-1852/restore-result.json'),
 hardware:{cpu:cpus()[0]?.model,logicalCPUs:cpus().length,totalMemory:totalmem(),freeMemory:freemem()},node:process.version,embedding:embeddingModelKey(cfg),reranker:rerankModelKey(cfg),legacyRerankEnabled:cfg.rerankEnabled,
 goldSha256:createHash('sha256').update(gold).digest('hex'),files,baseline:{recall20:base.recall20,mrr10:base.mrr10,queries:base.cases.length,strategies:[...new Set(base.cases.map((c:{actualStrategy:string})=>c.actualStrategy))]},realModelCalls:0},null,2));
console.log(JSON.stringify({status:'PASS',files:files.length,recall20:base.recall20,mrr10:base.mrr10}));
