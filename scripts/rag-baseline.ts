import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute} from 'node:path';
import {extractDocument} from '../apps/server/src/documents/extract.ts';
import {chunkDocument} from '../apps/server/src/documents/chunk.ts';
const path=resolve(process.argv[2]??'');
const rel=relative(resolve('tmp'),path);if(rel.startsWith('..')||isAbsolute(rel))throw Error('Use an isolated manifest under tmp.');
const manifest=JSON.parse(await readFile(path,'utf8')) as {documents:{id:string;file:string;sha256:string}[];cases:unknown[]};
const results=[];
for(const doc of manifest.documents){
 const start=Date.now();try{const parsed=await extractDocument(doc.file,{ocr:{enabled:true,maxPages:50}});results.push({documentId:doc.id,originalHash:doc.sha256,parsed,chunks:chunkDocument(parsed.blocks),durationMs:Date.now()-start,state:'parsed'});}
 catch(error){results.push({documentId:doc.id,originalHash:doc.sha256,state:'failed',error:error instanceof Error?error.message:String(error),durationMs:Date.now()-start});}
 console.log(JSON.stringify({id:doc.id,state:results.at(-1)!.state}));
}
const out=join(resolve('tmp/rag-refactor'),'baseline-parser.json');await mkdir(resolve('tmp/rag-refactor'),{recursive:true});
await writeFile(out,JSON.stringify({profile:'legacy-frozen-before-refactor',createdAt:new Date().toISOString(),realModelCalls:0,results},null,2));
console.log('Saved '+out);
