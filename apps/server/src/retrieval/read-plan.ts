import {AppError,type DocumentIR,type SourceRange,type SourceRefV2} from '@knowpilot/shared';
import {splitSourceRange} from '../documents/structure/split.ts';
import {estimateEvidenceTokens} from './evidence-budget.ts';
import {RagRunState,RagRebaseRequired,type ReadCursor} from './run-state.ts';
import {evidenceRangeKey} from './context-assembler.ts';

export function canonicalReadPlan(ir:DocumentIR,source:SourceRefV2,state:RagRunState,input:{mode:'section'|'document';sectionId?:string;sectionTitle?:string;cursor?:string;anchorRanges:SourceRange[];parentId:string}){
 if(input.mode==='document'&&!state.allowFullDocument)throw new AppError('permission_denied','当前授权仅覆盖相关片段和必要上下文；按全文阅读需要明确授权。');
 if(input.cursor&&!input.sectionId&&!input.sectionTitle&&input.mode==='section'){
  const saved=state.readCursor(input.cursor);if(!saved.sectionId.startsWith('parent:'))input={...input,sectionId:saved.sectionId};
 }
 let required:SourceRange[],scopeId=input.mode==='document'?'document':input.sectionId??input.sectionTitle??'parent:'+input.parentId;
 if(input.mode==='document')required=ir.nodes.filter(n=>n.text).map(n=>({nodeId:n.id,start:0,end:n.text.length}));
 else if(input.sectionId||input.sectionTitle){
  const matching=ir.nodes.filter(n=>input.sectionId?n.id===input.sectionId:n.kind==='heading'&&n.text.replace(/^#+\s*/u,'').trim()===input.sectionTitle?.trim());
  if(matching.length!==1)throw new AppError('invalid_argument','章节名称不存在或有重名，请使用返回的章节标识。');
  const section=matching[0]!,descendants=new Set([section.id]);let changed=true;
  while(changed){changed=false;for(const n of ir.nodes)if(n.parentId&&descendants.has(n.parentId)&&!descendants.has(n.id)){descendants.add(n.id);changed=true;}}
  const textNodes=ir.nodes.filter(n=>n.text);if(descendants.size>=textNodes.length&&!state.allowFullDocument)throw new AppError('permission_denied','该章节覆盖整篇解析文本，请明确授权全文阅读，或指定更小的章节。');
  required=ir.nodes.filter(n=>n.text&&descendants.has(n.id)).map(n=>({nodeId:n.id,start:0,end:n.text.length}));scopeId=section.id;
 }else required=input.anchorRanges.map(r=>({...r}));
 // Include the registered necessary context within the same immutable parse.
 const nodes=new Map(ir.nodes.map(n=>[n.id,n])),ids=new Set(required.map(r=>r.nodeId));
 for(let depth=0;depth<3;depth++)for(const id of [...ids])for(const link of nodes.get(id)?.links??[])if(link.required&&!ids.has(link.nodeId)){const n=nodes.get(link.nodeId);if(n?.text){required.push({nodeId:n.id,start:0,end:n.text.length});ids.add(n.id);}}
 required=required.sort((a,b)=>nodes.get(a.nodeId)!.order-nodes.get(b.nodeId)!.order||a.start-b.start);
 let startIndex=0,offset=0;
 if(input.cursor){const c=state.readCursor(input.cursor);if(c.sourceId!==source.sourceId||c.revision!==source.revision||c.parseId!==ir.parseId)throw new RagRebaseRequired();if(c.mode!==input.mode||c.sectionId!==scopeId)throw new AppError('invalid_argument','续读位置与所选章节不一致。');startIndex=c.nodeIndex;offset=c.offset;if(startIndex>=required.length||offset<required[startIndex]!.start||offset>required[startIndex]!.end)throw new AppError('invalid_argument','续读范围无效。');}
 const ranges:SourceRange[]=[];let tokens=0;
 readBatch:for(let index=startIndex;index<required.length;index++){
  const wanted=required[index]!,node=nodes.get(wanted.nodeId);if(!node)throw Error('Read plan node disappeared');
  const candidate={...wanted,start:Math.max(wanted.start,index===startIndex?offset:0)};
  for(const r of state.budget.uncovered(evidenceRangeKey(source,ir.parseId,node.id),candidate).ranges){
   const pieces=splitSourceRange(node.id,node.text.slice(r.start,r.end),2000,estimateEvidenceTokens);
   for(const piece of pieces.map((p,i)=>({...p,start:(i?pieces[i-1]!.end:0)+r.start,end:i===pieces.length-1?r.end:p.end+r.start}))){const cost=estimateEvidenceTokens(node.text.slice(piece.start,piece.end))+2;if(tokens+cost>3000)break readBatch;ranges.push(piece);tokens+=cost;}
   if(tokens>=2500)break;
  }
  if(tokens>=2500)break;
 }
 const cursor=()=>{
  for(const [index,r]of required.entries()){const uncovered=state.budget.uncovered(evidenceRangeKey(source,ir.parseId,r.nodeId),r).ranges[0];if(uncovered){const value:ReadCursor={version:1,sourceId:source.sourceId,revision:source.revision,parseId:ir.parseId,mode:input.mode,sectionId:scopeId,nodeIndex:index,offset:uncovered.start};return state.cursor(value);}}
  return undefined;
 };
 return {ranges,required,scope:input.mode==='document'?'document' as const:'section' as const,scopeId,cursor};
}
