import {createHash} from 'node:crypto';
import {canonicalDocumentText,validUtf16Boundary,validateDocumentIR,RAG_DEFAULT_SPLIT_POLICY,type RagSplitPolicy,type DocumentIR,type DocumentNode,type SourceRange,type RetrievalUnit} from '@knowpilot/shared';
import type {TokenCount} from './tokenizer.ts';

export type SplitPolicy=RagSplitPolicy;
export const DEFAULT_SPLIT_POLICY:SplitPolicy=RAG_DEFAULT_SPLIT_POLICY;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function validateSplitPolicy(p:SplitPolicy){if(!p||typeof p!=='object'||Object.keys(p).some(k=>!['childTarget','childMax','childMin','parentTarget','parentMax','overlap'].includes(k))||![p.childTarget,p.childMax,p.childMin,p.parentTarget,p.parentMax,p.overlap].every(Number.isSafeInteger)||p.childTarget<64||p.childTarget>p.childMax||p.childMax>384||p.childMin<0||p.childMin>=p.childTarget||p.parentTarget<p.childMax||p.parentTarget>p.parentMax||p.parentMax>2000||p.overlap!==0)throw Error('Invalid parent-child split policy');}
export function rangeText(ir:DocumentIR,ranges:readonly SourceRange[]):string{const nodes=new Map(ir.nodes.map(n=>[n.id,n]));return ranges.map(r=>{const n=nodes.get(r.nodeId);if(!n||r.end<r.start||!validUtf16Boundary(n.text,r.start)||!validUtf16Boundary(n.text,r.end))throw Error('Invalid structural source range');return n.text.slice(r.start,r.end);}).join('\n\n');}
function trimmed(text:string,r:SourceRange):SourceRange{const s=text.slice(r.start,r.end),left=s.length-s.trimStart().length,right=s.length-s.trimEnd().length;return {...r,start:r.start+left,end:r.end-right};}

/** Finds source boundaries, never truncates a numeric literal or surrogate pair. */
export function splitSourceRange(nodeId:string,text:string,maxTokens:number,count:TokenCount):SourceRange[]{
 const result:SourceRange[]=[];let start=0;
 while(start<text.length){
  if(count(text.slice(start))<=maxTokens){const r=trimmed(text,{nodeId,start,end:text.length});if(r.end>r.start)result.push(r);break;}
  let low=start+1,high=text.length,cut=start;
  while(low<=high){const pivot=Math.floor((low+high)/2);let mid=pivot;if(!validUtf16Boundary(text,mid))mid--;if(mid<=start){low=pivot+1;continue;}if(count(text.slice(start,mid))<=maxTokens){cut=Math.max(cut,mid);low=pivot+1;}else high=pivot-1;}
  if(cut===start)throw Error('A source grapheme exceeds the embedding budget');
  const candidate=text.slice(start,cut),sentences=[...candidate.matchAll(/[。！？!?;；](?:\s|$)|\n/gu)],last=sentences.at(-1);
  if(last&&last.index>candidate.length*.4)cut=start+last.index+last[0].length;
  else{const breaks=[...candidate.matchAll(/[\s，,、：:]/gu)],boundary=breaks.at(-1);if(boundary&&boundary.index>candidate.length*.5)cut=start+boundary.index+boundary[0].length;}
  while(cut>start&&/[0-9.,eE+\-]/u.test(text[cut-1]!)&&/[0-9.,eE+\-]/u.test(text[cut]??''))cut--;
  if(cut===start)throw Error('An indivisible numeric value exceeds the embedding budget');
  if(!validUtf16Boundary(text,cut))cut--;
  const range=trimmed(text,{nodeId,start,end:cut});if(range.end>range.start)result.push(range);start=cut;
 }
 return result;
}
function compactMetadata(text:string,count:TokenCount,budget=32):string{if(count(text)<=budget)return text;let end=text.length;while(end>0&&count(text.slice(0,end))>budget)end=Math.floor(end*.8);while(end>0&&!validUtf16Boundary(text,end))end--;return text.slice(0,end);}
export function tableRowRanges(node:DocumentNode):SourceRange[]{
 if(!node.table)return [...node.text.matchAll(/[^\n]+/gu)].map(m=>({nodeId:node.id,start:m.index,end:m.index+m[0].length}));
 const grid=Array.from({length:node.table.rows},()=>Array<string>(node.table!.columns).fill(''));
 for(const c of node.table.cells)grid[c.row]![c.column]=c.text;
 let offset=0;return grid.map(row=>{const text=row.join(' | '),r={nodeId:node.id,start:offset,end:offset+text.length};offset+=text.length+1;return r;});
}
function tableAtoms(node:DocumentNode,max:number,count:TokenCount):SourceRange[]{
 const atoms:SourceRange[]=[];
 for(const row of tableRowRanges(node)){
  if(count(node.text.slice(row.start,row.end))<=max){atoms.push(row);continue;}
  let cellStart=row.start,group:SourceRange|undefined;
  const cells=node.text.slice(row.start,row.end).split(' | ');
  for(const cell of cells){const parts=splitSourceRange(node.id,cell,max,count).map(r=>({...r,start:r.start+cellStart,end:r.end+cellStart}));
   for(const part of parts){if(group&&count(node.text.slice(group.start,part.end))<=max)group.end=part.end;else{if(group)atoms.push(group);group={...part};}}
   cellStart+=cell.length+3;
  }
  if(group)atoms.push(group);
 }
 return atoms;
}

export function splitCanonicalDocument(ir:DocumentIR,title:string,count:TokenCount,policy:SplitPolicy=DEFAULT_SPLIT_POLICY):{units:RetrievalUnit[];warnings:string[];policyHash:string;canonicalText:string}{
 validateDocumentIR(ir);validateSplitPolicy(policy);const units:RetrievalUnit[]=[],warnings:string[]=[],nodes=new Map(ir.nodes.map(n=>[n.id,n])),parents:{key:string;ranges:SourceRange[]}[]=[];
 const atomicMax=Math.min(policy.childTarget,policy.childMax-48);
 for(const node of [...ir.nodes].sort((a,b)=>a.order-b.order)){
  if(!node.text.trim())continue;
  let atoms:SourceRange[];
  try{atoms=node.kind==='table'?tableAtoms(node,atomicMax,count):splitSourceRange(node.id,node.text,atomicMax,count);}catch(error){warnings.push(`${node.id}: ${error instanceof Error?error.message:'non_indexable_structure'}`);continue;}
  const key=JSON.stringify(node.kind==='heading'?[...node.sectionPath,node.text.replace(/^#+\s*/u,'')]:node.sectionPath);
  // Tables retain their own parent; header context is attached by the assembler.
  if(node.kind==='table'){
   let current:SourceRange[]=[];
   for(const atom of atoms){if(current.length&&count(rangeText(ir,[...current,atom]))>policy.parentTarget){parents.push({key:node.id,ranges:current});current=[];}current.push(atom);}
   if(current.length)parents.push({key:node.id,ranges:current});continue;
  }
  for(const atom of atoms){let parent=parents.at(-1);if(!parent||parent.key!==key||count(rangeText(ir,[...parent.ranges,atom]))>policy.parentTarget){parent={key,ranges:[]};parents.push(parent);}parent.ranges.push(atom);}
 }
 const policyHash=hash(policy);
 for(const parent of parents){
  if(count(rangeText(ir,parent.ranges))>policy.parentMax)throw Error('Parent context exceeds embedding policy');
  const parentId='parent-'+hash([ir.parseId,policyHash,parent.ranges]).slice(0,24);
  let ranges:SourceRange[]=[];
  const flush=()=>{
   if(!ranges.length)return;
   const first=nodes.get(ranges[0]!.nodeId)!,body=rangeText(ir,ranges),metadata=compactMetadata(title+'\n'+first.sectionPath.join(' / '),count);
   const retrievalText=metadata+'\n'+body;
   if(count(retrievalText)>policy.childMax)throw Error('Enriched child exceeds actual tokenizer maximum');
   const spanIds=ir.spans.filter(s=>ranges.some(r=>r.nodeId===s.nodeId&&r.start<s.end&&r.end>s.start)).map(s=>s.id);
   units.push({unitId:'unit-'+hash([ir.parseId,policyHash,ranges]).slice(0,32),parseId:ir.parseId,parentId,body,retrievalText,ranges:[...ranges],parentRanges:parent.ranges,spanIds,sectionPath:first.sectionPath,embeddingTokens:count(retrievalText),policyVersion:'parent-child-v1'});ranges=[];
  };
  for(const atom of parent.ranges){const text=rangeText(ir,[...ranges,atom]);if(ranges.length&&count(text)>policy.childTarget)flush();ranges.push(atom);}flush();
  // A short final range is merged only if the real enriched input still fits.
  const last=units.at(-1),previous=units.at(-2);
  if(last&&previous&&last.parentId===previous.parentId&&count(last.body)<policy.childMin){const mergedRanges=[...previous.ranges,...last.ranges],body=rangeText(ir,mergedRanges),metadata=previous.retrievalText.slice(0,previous.retrievalText.length-previous.body.length);if(count(metadata+body)<=policy.childMax){previous.ranges=mergedRanges;previous.body=body;previous.retrievalText=metadata+body;previous.embeddingTokens=count(previous.retrievalText);previous.spanIds=[...new Set([...previous.spanIds,...last.spanIds])];previous.unitId='unit-'+hash([ir.parseId,policyHash,mergedRanges]).slice(0,32);units.pop();}}
 }
 return {units,warnings,policyHash,canonicalText:canonicalDocumentText(ir)};
}
