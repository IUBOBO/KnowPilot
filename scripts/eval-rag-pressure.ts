import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {canonicalDocumentText,type SourceRefV2} from '@knowpilot/shared';
import {loadConfig} from '../apps/server/src/config.ts';
import {parseCanonicalDocument} from '../apps/server/src/documents/parser/index.ts';
import {parserResourceState} from '../apps/server/src/documents/parser/worker.ts';
import {RagRunState} from '../apps/server/src/retrieval/run-state.ts';
import {canonicalReadPlan} from '../apps/server/src/retrieval/read-plan.ts';
import {evidenceRangeKey,coverageForRanges} from '../apps/server/src/retrieval/context-assembler.ts';
const out=resolve('tmp/rag-refactor/pressure');await mkdir(out,{recursive:true});
if(parserResourceState()==='resource_wait'){await writeFile(join(out,'result.json'),JSON.stringify({status:'NOT_RUN',reason:'resource_wait_min_4GiB',expectedPages:100,cloudCalls:0},null,2));console.log('NOT_RUN: pressure parsing is waiting for memory.');process.exitCode=2;}
else{
 try{
 const parsed=await parseCanonicalDocument(loadConfig(),{path:join(out,'pressure-100.pdf'),sourceId:'rag-pressure-document',workspaceId:'rag-pressure-workspace',profile:'general-v1',language:'en'}),ir=parsed.ir,meta=JSON.parse(await readFile(join(parsed.workDir,'result.json'),'utf8'));
 assert.equal(ir.pages.length,100);assert.equal(ir.quality.state,'ready');assert.ok(ir.pages.every(p=>p.status==='complete'));assert.ok(canonicalDocumentText(ir).includes('PRESSURE_SECTION_END_100'));
 for(let index=0;index<100;index++){const marker='PRESSURE_SECTION_END_'+String(index+1).padStart(3,'0'),node=ir.nodes.find(n=>n.text.includes(marker));assert.ok(node,`page ${index+1} end marker must be retained`);assert.ok(ir.spans.some(s=>s.nodeId===node.id&&s.pageIndex===index),`page ${index+1} provenance must match`);}
 const ref:SourceRefV2={kind:'document',sourceId:ir.sourceId,workspaceId:ir.workspaceId,revision:'1',contentHash:createHash('sha256').update(canonicalDocumentText(ir)).digest('hex'),locator:{chunkId:'pressure-unit',page:1,sectionPath:[]}};
 let state=new RagRunState({profile:'rag-v2',intent:'document_summary',allowFullDocument:true}),cursor:string|undefined,reads=0;state.bind(ref);let coverage;
 while(reads<15){const plan=canonicalReadPlan(ir,ref,state,{mode:'document',parentId:'pressure',anchorRanges:[],...(cursor?{cursor}:{})});if(!plan.ranges.length)break;const before=state.budget.usedTokens;for(const r of plan.ranges){const text=ir.nodes.find(n=>n.id===r.nodeId)!.text.slice(r.start,r.end);if(Buffer.byteLength(text)+2>state.budget.remaining)break;state.budget.remember(evidenceRangeKey(ref,ir.parseId,r.nodeId),r,'pressure-batch-'+reads,text+'\n\n');}coverage=coverageForRanges(ir,ref,plan.required,state.budget,'document');cursor=plan.cursor();reads++;if(state.budget.usedTokens===before)break;if(!cursor)break;
  state=new RagRunState({profile:'legacy',intent:'fact',snapshot:JSON.parse(JSON.stringify(state.snapshot()))});
 }
 assert.ok(reads>1);assert.ok(state.budget.usedTokens<=24000);assert.equal(coverage?.state,'partial');assert.ok(cursor,'a long document cannot be declared complete after the bounded read budget');assert.ok(meta.peakRssBytes>0&&meta.peakRssBytes<=8192*1024**2);assert.ok(meta.durationMs<=600000);
 await writeFile(join(out,'result.json'),JSON.stringify({status:'PASS',parserPages:ir.pages.length,reads,newEvidenceTokens:state.budget.usedTokens,countType:'estimated',coverage:coverage?.state,cursorRetained:!!cursor,durationMs:meta.durationMs,peakRssBytes:meta.peakRssBytes,workDir:parsed.workDir,cloudCalls:0},null,2));console.log('PASS: 100-page parse, actual coverage, budget stop and checkpoint continuation');
 }catch(error){await writeFile(join(out,'result.json'),JSON.stringify({status:'FAIL',expectedPages:100,reason:error instanceof Error?error.message:String(error),cloudCalls:0},null,2));throw error;}
}
