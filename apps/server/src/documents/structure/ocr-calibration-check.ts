import assert from 'node:assert/strict';
import {canonicalDocumentText,validateDocumentIR} from '@knowpilot/shared';
import {normalizeDocling} from './normalize.ts';
import type {WorkerMeta} from '../parser/worker.ts';

const hash='a'.repeat(64);
function normalize(texts:string[],options:{ocr?:boolean;profile?:'paper-v1'|'regulation-v1';label?:string;labels?:string[]}={}){
 const raw={body:{children:texts.map((_,i)=>({$ref:'#/texts/'+i}))},texts:texts.map((text,i)=>({self_ref:'#/texts/'+i,label:options.labels?.[i]??options.label??'text',text,orig:text,prov:[{page_no:1,charspan:[0,Array.from(text).length],bbox:{l:10,r:500,t:800-i*60,b:750-i*60,coord_origin:'BOTTOMLEFT'}}]}))};
 const meta:WorkerMeta={version:1,requestId:'check',status:'success',pages:[{pageIndex:0,width:595,height:842,rotation:0,status:'complete'}],ocrPages:options.ocr===false?[]:[0],warnings:[],errors:[],rawSha256:hash,durationMs:0};
 return normalizeDocling(raw,meta,{parseId:'calibration-check',sourceId:'calibration-source',workspaceId:'calibration-workspace',originalSha256:hash,format:'pdf',profile:options.profile??'paper-v1',configHash:hash,modelManifestHash:hash});
}
const text='Pixel segmentation. Method | Dataset | loU (%)\nA | Example | 72.4\nThe method achieves loU 72.4% on 64 images. It does not establish robustness at night.';
const ir=normalize([text]),body=canonicalDocumentText(ir);
assert.ok(body.includes('achieves IoU 72.4%'),'metric spelling must be restored from an OCR glyph confusion');
assert.ok(body.includes('IoU (%)'));
assert.deepEqual(body.match(/\d+(?:\.\d+)?/gu),text.match(/\d+(?:\.\d+)?/gu),'numbers are unchanged');
assert.ok(body.includes('does not establish robustness at night.'));
const corrections=ir.quality.ocrCorrections;
assert.equal(corrections?.length,2);
assert.ok(corrections?.every(c=>c.original==='loU'&&c.replacement==='IoU'&&ir.nodes.find(n=>n.id===c.nodeId)!.text.slice(c.start,c.end)===c.replacement));
assert.ok(ir.quality.warnings.some(w=>w.includes('校准')));validateDocumentIR(ir);
for(const [description,unchanged]of [
 ['native layer',normalize([text],{ocr:false})],
 ['regulation',normalize([text],{profile:'regulation-v1'})],
 ['code',normalize([text],{label:'code'})],
 ['unrelated term',normalize(['The variable loU is retained; value 72.4.'])],
 ['no metric header',normalize(['Pixel segmentation uses loU 72.4%.'])],
 ['identifier',normalize([text+' The identifier myloU and variable loU_name stay unchanged.'])],
] as const){
 if(description==='identifier'){assert.ok(canonicalDocumentText(unchanged).includes('myloU and variable loU_name'));continue;}
 assert.equal(unchanged.quality.ocrCorrections?.length??0,0,description);
}
const emoji=normalize(['🧪 '+text]);validateDocumentIR(emoji);
const headerAsCode=normalize(['Pixel segmentation. Method | Dataset | IoU (%)','This method achieves loU 72.4%.'],{labels:['code','text']});assert.ok(canonicalDocumentText(headerAsCode).includes('achieves IoU 72.4%'));assert.equal(headerAsCode.nodes[0]!.text,'Pixel segmentation. Method | Dataset | IoU (%)');
assert.ok(emoji.quality.ocrCorrections?.every(c=>emoji.nodes.find(n=>n.id===c.nodeId)!.text.slice(c.start,c.end)===c.replacement),'correction offsets remain UTF-16');
const tampered=structuredClone(ir);tampered.quality.ocrCorrections![0]!.replacement='LOWERED_SCORE';assert.throws(()=>validateDocumentIR(tampered));
console.log('PASS: context-constrained OCR calibration, immutable values/negation, native/code/profile guards and auditable UTF-16 ranges');
