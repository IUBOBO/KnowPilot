import {createHash} from 'node:crypto';
import {Value} from 'typebox/value';
import {AppError,SourceRefV2Schema,canonicalDocumentText,validUtf16Boundary,type SourceRefV2,type EvidenceReferenceV3,type DocumentIR,type DocumentSpan} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {readSourceRef} from './unified.ts';
import {loadParseArtifact} from '../documents/structure/store.ts';
import {getRunTrace} from '../trace/repo.ts';
import {formatFaqEvidence} from './field-text.ts';

function occurrences(text:string,quote:string){
 const q=quote.replace(/\s/gu,''),map:number[]=[];let normalized='';for(let i=0;i<text.length;i++)if(!/\s/u.test(text[i]!)){normalized+=text[i];map.push(i);}
 // Chinese titles carry several words in fewer UTF-16 units than Latin prose.
 // Keep the short-quote guard without rejecting a six-character source title.
 const found:{start:number;end:number}[]=[];if(Array.from(q).length<3||Buffer.byteLength(q,'utf8')<8)return found;
 for(let from=0;from<=normalized.length-q.length;){const at=normalized.indexOf(q,from);if(at<0)break;const start=map[at]!,end=map[at+q.length-1]!+1;if(validUtf16Boundary(text,start)&&validUtf16Boundary(text,end))found.push({start,end});from=at+1;if(found.length>1000)break;}return found;
}
/** Recompute every range/title/page from immutable authorized data. Client coordinates are never used. */
export function resolveCanonicalQuote(ir:DocumentIR,source:SourceRefV2,quote:string):EvidenceReferenceV3{
 // A real sentence may cross parser nodes or pages. Match once in canonical
 // reading order, then project only the intersecting UTF-16 ranges back to nodes.
 const nodes=[...ir.nodes].sort((a,b)=>a.order-b.order).filter(n=>n.text),offsets:{nodeId:string;start:number;end:number}[]=[];let offset=0;
 for(const node of nodes){offsets.push({nodeId:node.id,start:offset,end:offset+node.text.length});offset+=node.text.length+2;}
 const text=canonicalDocumentText(ir),matches=occurrences(text,quote),spans:DocumentSpan[]=[];
 const unique=matches.length===1,match=matches[0];
 if(unique)for(const node of offsets){const start=Math.max(match!.start,node.start)-node.start,end=Math.min(match!.end,node.end)-node.start;if(end<=start)continue;spans.push(...ir.spans.filter(s=>s.nodeId===node.nodeId&&s.start<end&&s.end>start).map(s=>({...s,start:Math.max(start,s.start),end:Math.min(end,s.end)})));}
 return {version:3,sourceId:source.sourceId,workspaceId:source.workspaceId,kind:source.kind==='record'?'document':source.kind,revision:source.revision,contentHash:source.contentHash,parseId:ir.parseId,originalSha256:ir.originalSha256,spans,quote:unique?text.slice(match!.start,match!.end):quote,quoteMatch:unique?'matched':matches.length?'ambiguous':'unmatched',precision:unique&&spans.length&&spans.every(s=>s.box)?'exact_region':matches.length>1?'approximate':'unmapped',semanticSupport:'unverified',historical:false};
}
export async function resolveEvidenceV3(db:PgDatabase,cfg:AppConfig,input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new AppError('invalid_argument','引用参数无效。');const b=input as Record<string,unknown>;
 if(b['version']!==3||!Value.Check(SourceRefV2Schema,b['source'])||typeof b['quote']!=='string'||b['quote'].length>12000||b['history']!==undefined&&typeof b['history']!=='boolean')throw new AppError('invalid_argument','引用版本、资料或摘录无效。');
 const source=b['source'],history=b['history']===true;
 if(history){if(typeof b['runId']!=='string'||typeof b['citationId']!=='string')throw new AppError('invalid_argument','历史引用需要原会话标识。');const trace=await getRunTrace(db,b['runId']);if(!trace?.citationMap.some(c=>c.id===b['citationId']&&c.source?.sourceId===source.sourceId&&c.source.revision===source.revision))throw new AppError('not_found','历史引用不存在或不属于当前用户。');}
 const read=await readSourceRef(db,source,!history),parseId=typeof read.metadata['parseId']==='string'?read.metadata['parseId']:null;
 let reference:EvidenceReferenceV3,body=read.body,ir:DocumentIR|undefined;
 if(parseId&&source.kind==='document'){
  ir=(await loadParseArtifact(db,cfg,parseId)).ir;body=canonicalDocumentText(ir);
  if(ir.sourceId!==source.sourceId||ir.workspaceId!==source.workspaceId||ir.originalSha256!==read.metadata['originalHash']||createHash('sha256').update(body).digest('hex')!==source.contentHash)throw new AppError('invalid_argument','引用结构、原件或版本校验不一致。',{httpStatus:409});
  reference=resolveCanonicalQuote(ir,source,b['quote']);
 }else{
  const version=(await db.postgres.query<{body:string}>('SELECT body FROM source_versions WHERE source_id=$1 AND revision=$2',[source.sourceId,Number(source.revision)]))[0];if(version)body=version.body;
  if(source.kind==='faq')body=formatFaqEvidence(read.title,body,read.metadata).text;
  const matches=occurrences(body,b['quote']);reference={version:3,sourceId:source.sourceId,workspaceId:source.workspaceId,kind:source.kind==='record'?'document':source.kind,revision:source.revision,contentHash:source.contentHash,parseId:null,originalSha256:typeof read.metadata['originalHash']==='string'?read.metadata['originalHash']:null,spans:[],quote:b['quote'],quoteMatch:matches.length===1?'matched':matches.length?'ambiguous':'unmatched',precision:matches.length>1?'approximate':'unmapped',semanticSupport:'unverified',historical:false};
 }
 const current=(await db.postgres.query<{current_revision:number}>('SELECT current_revision FROM platform_sources WHERE id=$1',[source.sourceId]))[0];reference.historical=String(current?.current_revision)!==source.revision;
 await readSourceRef(db,source,!history);
 const calibrated=ir?.quality.ocrCorrections?.some(c=>reference.spans.some(s=>s.nodeId===c.nodeId&&s.start<c.end&&s.end>c.start));
 const message=(reference.quoteMatch==='ambiguous'?'原文存在多处相同语句，未自动选择其中一处。':reference.precision==='exact_region'?'已定位原文区域；PDF文字层唯一匹配后才显示句子高亮。':'已保留完整解析正文；此格式或位置暂不提供原件字级定位。')+(calibrated?' 此摘录含依据上下文校准的OCR术语，可在解析说明核对原始读法；尚未经人工核实。':'');
 return {version:3 as const,source,title:read.title,body,metadata:read.metadata,reference,pages:ir?.pages??[],nodes:ir?.nodes??[],message};
}
