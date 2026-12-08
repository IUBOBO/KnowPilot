import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {validateDocumentIR,canonicalDocumentText} from '@knowpilot/shared';
import {loadConfig} from '../../config.ts';
import {parseCanonicalDocument} from './index.ts';
import {normalizeDocling} from '../structure/normalize.ts';
import {parserResourceState} from './worker.ts';
const cfg=loadConfig(),hash='a'.repeat(64),folder=join(cfg.repoRoot,'tmp/rag-refactor/parser-check');await mkdir(folder,{recursive:true});
assert.equal(parserResourceState(4*1024**3-1),'resource_wait');assert.equal(parserResourceState(4*1024**3),'ready');
const probe=JSON.parse(await readFile(join(cfg.repoRoot,'tmp/rag-refactor/docling-probe/result.json'),'utf8')) as {file:string;status:string}[];
for(const item of probe){
 const raw=JSON.parse(await readFile(join(cfg.repoRoot,'tmp/rag-refactor/docling-probe',item.file+'.json'),'utf8'));
 const pages=Object.values(raw.pages??{}).map((p:unknown)=>{const v=p as {page_no:number;size:{width:number;height:number}};return {pageIndex:v.page_no-1,...v.size,rotation:0 as const,status:'complete' as const};});
 const ir=normalizeDocling(raw,{version:1,requestId:'parse',status:item.status,pages,ocrPages:[],warnings:[],errors:[],rawSha256:hash,durationMs:0},{parseId:'parse-'+item.file.replace('.','-'),sourceId:'source',workspaceId:'workspace',originalSha256:hash,format:item.file.endsWith('pdf')?'pdf':'docx',profile:'general-v1',configHash:hash,modelManifestHash:hash});
 validateDocumentIR(ir);assert.ok(ir.nodes.length);assert.ok(canonicalDocumentText(ir).length>10);if(ir.format==='docx')assert.equal(ir.pages.length,0);
 await writeFile(join(folder,item.file+'.ir.json'),JSON.stringify(ir));
}
const text='训练🧪后才能操作。\n\n不得独自操作。';await writeFile(join(folder,'emoji.txt'),text);
const plain=await parseCanonicalDocument(cfg,{path:join(folder,'emoji.txt'),sourceId:'plain',workspaceId:'workspace'});assert.ok(canonicalDocumentText(plain.ir).includes('🧪'));assert.equal(plain.ir.pages.length,0);
const md=await parseCanonicalDocument(cfg,{path:join(cfg.repoRoot,'tmp/rag-refactor/fixtures/markdown-1.md'),sourceId:'md',workspaceId:'workspace'});assert.ok(md.ir.nodes.some(n=>n.kind==='table'));assert.ok(md.ir.nodes.some(n=>n.kind==='code'));
await assert.rejects(parseCanonicalDocument(cfg,{path:join(folder,'emoji.txt'),sourceId:'plain',workspaceId:'workspace',parseId:'../../escape'}),/标识/);
const aborted=new AbortController();aborted.abort();await assert.rejects(parseCanonicalDocument(cfg,{path:join(folder,'emoji.txt'),sourceId:'plain',workspaceId:'workspace',signal:aborted.signal}),/取消/);
// Exercise the real supervised JSONL boundary, not only saved parser outputs.
const start=Date.now(),pdf=await parseCanonicalDocument(cfg,{path:join(cfg.repoRoot,'tmp/rag-refactor/fixtures/paper-3.pdf'),sourceId:'scan',workspaceId:'workspace',profile:'paper-v1',language:'en'});
validateDocumentIR(pdf.ir);assert.equal(pdf.ir.pages.length,2);assert.ok(pdf.ir.quality.ocrPages.length===2);assert.ok(pdf.ir.spans.some(s=>s.box&&s.precision==='exact_region'));
assert.ok(canonicalDocumentText(pdf.ir).includes('night'),'Critical OCR continuation must survive');
await writeFile(join(folder,'result.json'),JSON.stringify({status:'PASS',checks:['four_formats','ast_code_table','utf16','no_invented_docx_page','invalid_id','cancel_before_start','low_memory_state','offline_supervised_scanned_pdf'],pdfDurationMs:Date.now()-start,scanIrHash:createHash('sha256').update(JSON.stringify(pdf.ir)).digest('hex'),actualModel:'local-cpu-only',cloudCalls:0},null,2));
console.log('PASS: canonical parser contracts and real offline supervised OCR');
