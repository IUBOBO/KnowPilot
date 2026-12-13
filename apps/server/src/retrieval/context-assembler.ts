import {createHash} from 'node:crypto';
import {Value} from 'typebox/value';
import {AppError,SourceRangeSchema,canonicalDocumentText,type SourceRange,type EvidenceBundle,type EvidenceCoverage,type RetrievalHitV2,type DocumentIR,type DocumentSpan,type RagIntent,type SourceRefV2} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {loadParseArtifact} from '../documents/structure/store.ts';
import {rangeText,tableRowRanges,splitSourceRange} from '../documents/structure/split.ts';
import {formatFaqEvidence} from './field-text.ts';
import {readSourceRef} from './unified.ts';
import {RunEvidenceBudget,estimateEvidenceTokens} from './evidence-budget.ts';

type Role=EvidenceBundle['segments'][number]['role'];
interface Wanted{range:SourceRange;role:Role;required:boolean;priority:number}
interface Prepared{bundle:EvidenceBundle;ir?:DocumentIR;wanted:Wanted[];required:SourceRange[];field?:{key:string;text:string;prefixEnd:number;nodeId:string};legacy:boolean}
export interface AssembleOptions{intent?:RagIntent;maxTokens?:number;ledger?:RunEvidenceBudget;authorizedSourceIds?:readonly string[];signal?:AbortSignal;allowFullDocument?:boolean;
 legacyMode?:'section'|'document';
 /** A zero-hit follow-up names the missing query while earlier readable evidence stays available. */
 followUpQuery?:string;
 /** Only host-generated read plans may set these ranges. Never bind HTTP/model input here. */
 readPlan?:{ranges:SourceRange[];required:SourceRange[];scope:EvidenceCoverage['scope'];scopeId:string}}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fieldPieces(nodeId:string,text:string,offset=0){const parts=splitSourceRange(nodeId,text,1500,estimateEvidenceTokens);return parts.map((p,i)=>({...p,start:(i?parts[i-1]!.end:0)+offset,end:(i===parts.length-1?text.length:p.end)+offset}));}
export const evidenceRangeKey=(ref:SourceRefV2,parseId:string,nodeId:string)=>[ref.workspaceId,ref.sourceId,ref.revision,ref.contentHash,parseId,nodeId].join(':');
const parseRanges=(v:unknown):SourceRange[]=>Array.isArray(v)&&v.every(r=>Value.Check(SourceRangeSchema,r))?v:[];
function unionRanges(ranges:readonly SourceRange[]):SourceRange[]{
 const result:SourceRange[]=[];
 for(const r of [...ranges].sort((a,b)=>a.nodeId.localeCompare(b.nodeId)||a.start-b.start||a.end-b.end)){const last=result.at(-1);if(last?.nodeId===r.nodeId&&last.end>=r.start)last.end=Math.max(last.end,r.end);else result.push({...r});}return result;
}
function canonicalSpans(ir:DocumentIR,ranges:readonly SourceRange[]):DocumentSpan[]{
 return ir.spans.flatMap(s=>unionRanges(ranges.filter(r=>r.nodeId===s.nodeId&&r.start<s.end&&r.end>s.start)).map((r,index)=>({...s,id:s.id+'-r'+index,start:Math.max(s.start,r.start),end:Math.min(s.end,r.end)})));
}
async function prepareBundle(db:PgDatabase,cfg:AppConfig,hit:RetrievalHitV2,options:AssembleOptions):Promise<Prepared>{
 options.signal?.throwIfAborted();if(options.authorizedSourceIds&&!options.authorizedSourceIds.includes(hit.source.sourceId))throw new AppError('permission_denied','证据不在本次获准资料范围内。');
 const read=await readSourceRef(db,hit.source),parseId=typeof read.metadata['parseId']==='string'?read.metadata['parseId']:null;
 const parentId=options.readPlan?.scopeId??String(read.locator['parentId']??hash(hit.source)),id='bundle-'+hash([hit.source,parentId,options.readPlan?.ranges??null]).slice(0,32);
 const base:EvidenceBundle={version:3,id,source:hit.source,title:read.title,parentId,matchedUnitIds:[hit.source.kind==='document'?hit.source.locator.chunkId:hit.source.kind==='wiki'?hit.source.locator.sectionId:hit.source.kind==='faq'?hit.source.locator.answerPartId:'record'],
  reference:{version:3,sourceId:hit.source.sourceId,workspaceId:hit.source.workspaceId,kind:hit.source.kind==='record'?'document':hit.source.kind,revision:hit.source.revision,contentHash:hit.source.contentHash,parseId,originalSha256:typeof read.metadata['originalHash']==='string'&&/^[a-f0-9]{64}$/u.test(read.metadata['originalHash'])?read.metadata['originalHash']:null,spans:[],quote:'',precision:'unmapped',quoteMatch:'unmatched',semanticSupport:'unverified',historical:false},
  segments:[],text:'',requiredContext:[],coverage:{state:'partial',scope:'relevant_context',readNodeIds:[],missing:[]},tokens:0,countType:'estimated',truncated:false,originRootIds:hit.originRootIds??[],reusedContext:[]};
 if(parseId&&hit.source.kind==='document'){
  const {ir}=await loadParseArtifact(db,cfg,parseId);if(ir.sourceId!==hit.source.sourceId||ir.workspaceId!==hit.source.workspaceId||createHash('sha256').update(canonicalDocumentText(ir)).digest('hex')!==hit.source.contentHash)throw new AppError('invalid_argument','文档结构与引用版本不一致，请重新查找。',{httpStatus:409});
  const hits=options.readPlan?.ranges??parseRanges(read.locator['sourceRanges']),parents=options.readPlan?.ranges??parseRanges(read.locator['parentRanges']);if(!hits.length)throw Error('Structured child lacks canonical ranges');rangeText(ir,[...hits,...parents]);
  const wanted:Wanted[]=hits.map(range=>({range,role:'hit',required:true,priority:0}));
  const addNode=(nodeId:string,role:Role,priority:number)=>{const n=ir.nodes.find(n=>n.id===nodeId);if(n?.text)wanted.push({range:{nodeId,start:0,end:n.text.length},role,required:true,priority});};
  for(const range of [...hits,...parents]){const node=ir.nodes.find(n=>n.id===range.nodeId)!;
   for(const link of node.links.filter(l=>l.required))addNode(link.nodeId,link.relation==='reference'?'definition':link.relation,link.relation==='exception'?1:2);
   if(node.kind==='table'){const rows=tableRowRanges(node),headers=node.table?.headerRows.length?node.table.headerRows:[0];for(const row of headers)if(rows[row])wanted.push({range:rows[row]!,role:'table_header',required:true,priority:1});}
  }
  wanted.push(...parents.map(range=>({range,role:'parent' as const,required:true,priority:3})));
  const documentIntent=options.intent==='document_summary'||options.intent==='exhaustive'||options.intent==='comparison';
  const required=options.readPlan?.required??(documentIntent?ir.nodes.filter(n=>n.text).map(n=>({nodeId:n.id,start:0,end:n.text.length})):unionRanges(wanted.filter(w=>w.required).map(w=>w.range)));
  if(documentIntent&&options.allowFullDocument&&estimateEvidenceTokens(canonicalDocumentText(ir))<=(options.maxTokens??6000))for(const r of required)wanted.push({range:r,role:'parent',required:true,priority:4});
  base.coverage.scope=options.readPlan?.scope??(documentIntent?'document':'relevant_context');base.requiredContext=[...new Set(required.map(r=>r.nodeId))];return {bundle:base,ir,wanted,required,legacy:false};
 }
 if(hit.source.kind==='record')throw new AppError('invalid_argument','业务统计请使用台账工具。');
 let text=read.body,prefixEnd=0;
 if(hit.source.kind==='faq'){
  ({text,prefixEnd}=formatFaqEvidence(read.title,read.body,read.metadata));
 }else if(hit.source.kind==='document'){
  // Read-only legacy fallback. Its full text/positions are never promoted to a new IR.
  const rows=await db.postgres.query<{body:string}>(`SELECT p.body FROM source_parts p WHERE p.source_id=$1 AND p.revision=$2 AND p.locator->'sectionPath'=$3::jsonb ORDER BY p.ordinal LIMIT 25`,[hit.source.sourceId,Number(hit.source.revision),JSON.stringify(hit.source.locator.sectionPath)]);
  if(rows.length)text=rows.map(p=>p.body).join('\n\n');
  if(options.legacyMode==='document'){const version=(await db.postgres.query<{body:string}>('SELECT body FROM source_versions WHERE source_id=$1 AND revision=$2',[hit.source.sourceId,Number(hit.source.revision)]))[0];if(version)text=version.body;}
 }
 const nodeId='fields-'+hash(text).slice(0,24),key=evidenceRangeKey(hit.source,'fields',nodeId);base.coverage.scope=options.legacyMode==='document'?'document':'relevant_context';
 return {bundle:base,wanted:[],required:[{nodeId,start:0,end:text.length}],field:{key,text,prefixEnd,nodeId},legacy:hit.source.kind==='document'&&!options.legacyMode};
}

/** Host-owned coverage from actual source intervals; model prose cannot mark this complete. */
export function coverageForRanges(ir:DocumentIR,source:SourceRefV2,required:readonly SourceRange[],ledger:RunEvidenceBudget,scope:EvidenceCoverage['scope']):EvidenceCoverage{
 const missing=required.filter(r=>!ledger.covers(evidenceRangeKey(source,ir.parseId,r.nodeId),r));
 const readNodeIds=ir.nodes.filter(n=>n.text&&ledger.covers(evidenceRangeKey(source,ir.parseId,n.id),{nodeId:n.id,start:0,end:n.text.length})).map(n=>n.id);
 return {state:missing.length?'partial':'complete',scope,readNodeIds,missing:missing.map(r=>`${r.nodeId}:${r.start}-${r.end}`),...(missing.length?{nextCursor:Buffer.from(JSON.stringify({version:1,sourceId:source.sourceId,revision:source.revision,parseId:ir.parseId,nodeId:missing[0]!.nodeId,offset:missing[0]!.start})).toString('base64url')}:{})};
}

export async function assembleEvidenceBundles(db:PgDatabase,cfg:AppConfig,hits:readonly RetrievalHitV2[],options:AssembleOptions={}){
 const ledger=options.ledger??new RunEvidenceBudget(),max=Math.min(options.maxTokens??6000,ledger.remaining),prepared:Prepared[]=[];
 for(const hit of hits)prepared.push(await prepareBundle(db,cfg,hit,options));
 let remaining=max;const familyTokens=new Map<string,number>(),familyCount=new Set(prepared.map(p=>JSON.stringify(p.bundle.originRootIds))).size;
 for(let priority=0;priority<=4;priority++)for(const candidate of prepared){
  const bundle=candidate.bundle,family=JSON.stringify(bundle.originRootIds),quota=familyCount>1?Math.max(1000,Math.floor(max/2)):max;
  if(candidate.field&&priority===0){const field=candidate.field,whole={nodeId:field.nodeId,start:0,end:field.text.length},uncovered=ledger.uncovered(field.key,whole);bundle.reusedContext!.push(...uncovered.reused);bundle.id='bundle-'+hash([bundle.source.sourceId,bundle.source.revision,field.key,uncovered.ranges]).slice(0,32);
   const pieces:SourceRange[]=field.prefixEnd?[{...whole,end:field.prefixEnd},...fieldPieces(field.nodeId,field.text.slice(field.prefixEnd),field.prefixEnd)]:fieldPieces(field.nodeId,field.text);
   fieldRead:for(const piece of pieces)for(const range of ledger.uncovered(field.key,piece).ranges){const text=field.text.slice(range.start,range.end),tokens=estimateEvidenceTokens(text+'\n\n');if(tokens>remaining||tokens>quota-(familyTokens.get(family)??0))break fieldRead;
    if(field.prefixEnd&&range.start>=field.prefixEnd&&!ledger.covers(field.key,{...whole,end:field.prefixEnd}))break;
    bundle.segments.push({role:range.start<field.prefixEnd?'definition':'hit',text,ranges:[range],spanIds:[],required:true});bundle.tokens+=ledger.remember(field.key,range,bundle.id,text+'\n\n');remaining-=tokens;familyTokens.set(family,(familyTokens.get(family)??0)+tokens);
   }
   const missing=ledger.uncovered(field.key,whole).ranges;bundle.coverage={state:missing.length||candidate.legacy?'partial':'complete',scope:bundle.coverage.scope,readNodeIds:[],missing:[...(missing.length?['此答案或章节仍有未读内容，请继续分批读取']:[]),...(candidate.legacy?['旧资料没有新版结构位置映射']:[])]};
  }
  if(!candidate.ir)continue;
  for(const item of candidate.wanted.filter(w=>w.priority===priority)){
   const key=evidenceRangeKey(bundle.source,candidate.ir.parseId,item.range.nodeId),uncovered=ledger.uncovered(key,item.range);
   bundle.reusedContext!.push(...uncovered.reused.filter(r=>r.bundleId!==bundle.id));
   for(const range of uncovered.ranges){const text=rangeText(candidate.ir,[range]),tokens=estimateEvidenceTokens(text+'\n\n');if(tokens>remaining||tokens>quota-(familyTokens.get(family)??0))continue;
    const spanIds=canonicalSpans(candidate.ir,[range]).map(s=>s.id);bundle.segments.push({role:item.role,text,ranges:[range],spanIds,required:item.required});bundle.tokens+=ledger.remember(key,range,bundle.id,text+'\n\n');remaining-=tokens;familyTokens.set(family,(familyTokens.get(family)??0)+tokens);
   }
  }
 }
 for(const p of prepared){
  const b=p.bundle;if(p.ir){b.segments.sort((a,c)=>p.ir!.nodes.find(n=>n.id===a.ranges[0]?.nodeId)!.order-p.ir!.nodes.find(n=>n.id===c.ranges[0]?.nodeId)!.order||(a.ranges[0]?.start??0)-(c.ranges[0]?.start??0));
   const merged:EvidenceBundle['segments']=[];for(const segment of b.segments){const last=merged.at(-1),r=segment.ranges[0],previous=last?.ranges[0];if(r&&previous&&r.nodeId===previous.nodeId&&previous.end>=r.start){previous.end=Math.max(previous.end,r.end);last!.text=rangeText(p.ir,[previous]);last!.required=last!.required||segment.required;last!.spanIds=[...new Set([...last!.spanIds,...segment.spanIds])];}else merged.push(segment);}b.segments=merged;
   b.coverage=coverageForRanges(p.ir,b.source,p.required,ledger,b.coverage.scope);b.reference.spans=canonicalSpans(p.ir,b.segments.flatMap(s=>s.ranges));b.reference.precision=b.reference.spans.length&&b.reference.spans.every(s=>s.box)?'exact_region':'unmapped';
   if(p.ir.quality.ocrCorrections?.some(c=>b.segments.some(s=>s.ranges.some(r=>r.nodeId===c.nodeId&&r.start<c.end&&r.end>c.start))))b.warnings=['此证据包含依据文档指标上下文校准的OCR术语；原始OCR与校准记录保留，未经人工核对，区域定位不代表语义已验证。'];
  }
  b.text=b.segments.map(s=>s.text).join('\n\n');b.truncated=b.coverage.state==='partial';
  // Revalidate after expansion and immediately before handing anything to a model.
  options.signal?.throwIfAborted();await readSourceRef(db,b.source);
 }
 const bundles=prepared.map(p=>p.bundle),partial=!bundles.length||bundles.some(b=>b.coverage.state==='partial')||(options.intent==='comparison'&&new Set(bundles.map(b=>b.source.sourceId)).size<2);
 const emptyGap=options.followUpQuery?`补查「${options.followUpQuery}」未找到可核对的原文。`:'没有可核对资料';
 return {bundles,ledger,tokens:max-remaining,countType:'estimated' as const,requirements:prepared.flatMap(p=>[{source:p.bundle.source,parseId:p.ir?.parseId??'fields',ranges:p.required,scope:p.bundle.coverage.scope}]),coverage:{state:partial?'partial' as const:'complete' as const,scope:options.intent==='comparison'?'selected_documents' as const:'relevant_context' as const,readNodeIds:bundles.flatMap(b=>b.coverage.readNodeIds),missing:[...bundles.flatMap(b=>b.coverage.missing),...(!bundles.length?[emptyGap]:[]),...(options.intent==='comparison'&&new Set(bundles.map(b=>b.source.sourceId)).size<2?['尚未读取至少两份比较资料']:[])]}};
}
