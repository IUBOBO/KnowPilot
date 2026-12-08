import {createHash} from 'node:crypto';
import {canonicalDocumentText,type DocumentIR,type RetrievalUnit,type SourceRange} from '@knowpilot/shared';
import type {PgDatabase} from '../../db/pg-database.ts';
import type {AppConfig} from '../../config.ts';
import {embeddingModelKey} from '../../config.ts';
import {stageSourceVersion,type SourcePartInput} from '../../indexing/sources.ts';
import {withWriteTransaction} from '../../db/index.ts';
import {AppError} from '@knowpilot/shared';
import {loadParseArtifact} from './store.ts';
import {embeddingTokenCounter} from './tokenizer.ts';
import {splitCanonicalDocument,rangeText,type SplitPolicy} from './split.ts';

const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function structuredParts(ir:DocumentIR,units:readonly RetrievalUnit[]):SourcePartInput[]{
 const parts:SourcePartInput[]=[];
 for(const unit of units){
  const spans=ir.spans.filter(s=>unit.spanIds.includes(s.id)),pageKeys=[...new Set(spans.map(s=>s.pageIndex))],compatIds:string[]=[];
  for(const page of pageKeys){
   const ranges:SourceRange[]=[];
   for(const range of unit.ranges){const matching=spans.filter(s=>s.nodeId===range.nodeId&&s.pageIndex===page);for(const s of matching){const start=Math.max(range.start,s.start),end=Math.min(range.end,s.end);if(end>start&&!ranges.some(r=>r.nodeId===range.nodeId&&r.start===start&&r.end===end))ranges.push({nodeId:range.nodeId,start,end});}}
   if(!ranges.length)continue;
   // Ambiguous multi-page transformed tables cannot produce honest page-specific text.
   const ambiguous=ranges.some(r=>ir.spans.some(s=>s.nodeId===r.nodeId&&s.pageIndex!==page&&s.start===0&&s.end===ir.nodes.find(n=>n.id===r.nodeId)?.text.length));
   const id='compat-'+digest([ir.parseId,unit.unitId,page,ranges]).slice(0,32);compatIds.push(id);
   parts.push({id,body:rangeText(ir,ranges),recordKind:'document_compat',locator:{chunkId:id,page:ambiguous?null:page===null?null:page+1,sectionPath:unit.sectionPath,parseId:ir.parseId,sourceRanges:ranges,spanIds:spans.filter(s=>s.pageIndex===page).map(s=>s.id),compatibility:true,precision:ambiguous?'unmapped':page===null?'unmapped':'exact_region'}});
  }
  parts.push({id:unit.unitId,body:unit.body,recordKind:'document_child',locator:{chunkId:unit.unitId,page:pageKeys.length===1&&pageKeys[0]!==null?pageKeys[0]!+1:null,sectionPath:unit.sectionPath,parseId:ir.parseId,parentId:unit.parentId,sourceRanges:unit.ranges,parentRanges:unit.parentRanges,spanIds:unit.spanIds,embeddingTokens:unit.embeddingTokens,policyVersion:unit.policyVersion,retrievalText:unit.retrievalText,compatIds}});
 }
 return parts;
}

export async function stageParsedDocument(db:PgDatabase,cfg:AppConfig,parseId:string,options:{expectedRevision?:number;policy?:SplitPolicy}={}){
 const {ir,row}=await loadParseArtifact(db,cfg,parseId);
 if(ir.quality.state!=='ready')throw new AppError('invalid_argument','解析有缺失或失败页面，请先核对并重新解析；旧正式资料仍可使用。',{httpStatus:409});
 const count=await embeddingTokenCounter(cfg),split=splitCanonicalDocument(ir,(await db.postgres.query<{title:string}>('SELECT title FROM documents WHERE id=$1',[ir.sourceId]))[0]?.title??'文档',count,options.policy);
 if(split.warnings.length||!split.units.length)throw new AppError('invalid_argument','存在无法安全切分的结构，未替换正式索引。',{httpStatus:409});
 if(row.status==='active'||row.status==='indexing'){
  const prior=(await db.postgres.query<{id:string;revision:number;generation:string;status:string;policy_hash:string}>(`SELECT o.id,o.revision,o.generation,o.status,v.metadata->>'chunkPolicyHash' AS policy_hash FROM index_outbox o JOIN source_versions v ON v.source_id=o.source_id AND v.revision=o.revision WHERE o.parse_id=$1 ORDER BY o.created_at DESC LIMIT 1`,[parseId]))[0];
  if(prior?.policy_hash===split.policyHash){if(prior.status==='failed'||prior.status==='cancelled')await db.postgres.query("UPDATE index_outbox SET status='queued',attempt=0,next_attempt_at=now(),error_code=NULL,updated_at=now() WHERE id=$1 AND status IN ('failed','cancelled')",[prior.id]);return {sourceId:ir.sourceId,revision:prior.revision,generation:prior.generation,jobId:prior.id};}
 }
 return withWriteTransaction(db,async()=>{
  const doc=(await db.postgres.query<{title:string;file_name:string;content_hash:string;source_path:string}>('SELECT title,file_name,content_hash,source_path FROM documents WHERE id=$1',[ir.sourceId]))[0];
  const source=(await db.postgres.query<{current_revision:number;visibility:'private'|'workspace';active_generation:string|null;active_parse_id:string|null}>('SELECT current_revision,visibility,active_generation,active_parse_id FROM platform_sources WHERE id=$1',[ir.sourceId]))[0];
  if(!doc||doc.content_hash!==ir.originalSha256)throw new AppError('invalid_argument','原件已变化，请重新预览。',{httpStatus:409});
  if(source&&options.expectedRevision!==source.current_revision)throw new AppError('invalid_argument','正式版本已变化，请重新预览。',{httpStatus:409});
  const staged=await stageSourceVersion(db,{sourceId:ir.sourceId,kind:'document',title:doc.title,body:canonicalDocumentText(ir),parseId,
   visibility:source?.visibility??'private',...(source?{expectedRevision:source.current_revision}:{}),replaceFailedGeneration:true,modelKey:embeddingModelKey(cfg),
   metadata:{originalHash:ir.originalSha256,originalPath:doc.source_path,fileName:doc.file_name,parseId,retrievalProfile:'rag-v2',chunkPolicy:'parent-child-v1',chunkPolicyHash:split.policyHash,quality:ir.quality,expectedActiveGeneration:source?.active_generation??null,expectedActiveParseId:source?.active_parse_id??null},parts:structuredParts(ir,split.units)});
  await db.postgres.query("UPDATE source_parse_artifacts SET revision_binding=$2,status='indexing' WHERE parse_id=$1 AND revision_binding IS NULL",[parseId,staged.revision]);
  return staged;
 });
}
