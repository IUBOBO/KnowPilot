import {createHash,randomUUID} from 'node:crypto';
import {extname} from 'node:path';
import {AppError,type IngestReport,type DocumentIR} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {withWriteTransaction} from '../db/index.ts';
import {readDocumentOriginal} from './original.ts';
import {resolveDocumentSource} from './source-path.ts';
import {parseCanonicalDocument} from './parser/index.ts';
import {ParserFailure,parserResourceState,type ParseProfile} from './parser/worker.ts';
import {saveParseArtifact,loadParseArtifact} from './structure/store.ts';
import {splitCanonicalDocument,validateSplitPolicy,type SplitPolicy,DEFAULT_SPLIT_POLICY} from './structure/split.ts';
import {embeddingTokenCounter} from './structure/tokenizer.ts';
import {stageParsedDocument} from './structure/index-source.ts';
import type {DocumentIngestLease} from './ingest-jobs.ts';
export interface ParseOptions{mode:'preview'|'upload';profile:ParseProfile;language:'ch'|'en';parseId:string;expectedRevision:number;expectedGeneration:string|null;expectedParseId:string|null;policy?:SplitPolicy;reuseParseId?:string}
export interface ParseProgress{state:string;message?:string;parseId?:string;revision?:number;generation?:string;jobId?:string;quality?:DocumentIR['quality'];report?:IngestReport}
interface RequestRow extends Record<string,unknown>{id:string;document_id:string;options:ParseOptions;progress:ParseProgress;cancel_requested:boolean}
const fingerprint=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function editable(db:PgDatabase,id:string){const row=(await db.postgres.query<{id:string;title:string;current_revision:number;active_generation:string|null;active_parse_id:string|null;material:string}>(`SELECT d.id,d.title,coalesce(s.current_revision,0) AS current_revision,s.active_generation,s.active_parse_id,d.material FROM documents d LEFT JOIN platform_sources s ON s.id=d.id WHERE d.id=$1 AND d.workspace_id=knowpilot.current_workspace_id() AND (d.uploaded_by=knowpilot.current_user_id() OR knowpilot.can_edit_source(d.id))`,[id]))[0];if(!row)throw new AppError('not_found','这份文档不存在或不能维护。');return row;}
export async function createParseRequest(db:PgDatabase,documentId:string,raw:Record<string,unknown>,mode:'preview'|'upload'='preview'){
 const who=db.postgres.identity()!;if(typeof raw['requestId']!=='string'||raw['requestId'].length<1||raw['requestId'].length>128)throw new AppError('invalid_argument','解析请求标识无效。');
 const doc=await editable(db,documentId),profile=raw['profile']??(doc.material==='paper'?'paper-v1':'regulation-v1'),language=raw['language']??'ch';
 if(!['paper-v1','regulation-v1','general-v1'].includes(String(profile))||!['ch','en'].includes(String(language)))throw new AppError('invalid_argument','请选择论文、制度或通用解析，以及中文或英文OCR。');
 const expected=raw['expectedRevision']??doc.current_revision;if(!Number.isInteger(expected)||expected!==doc.current_revision)throw new AppError('invalid_argument','正式版本已变化，请刷新。',{httpStatus:409});
 let policy:SplitPolicy|undefined;if(raw['policy']!==undefined){try{validateSplitPolicy(raw['policy'] as SplitPolicy);policy=raw['policy'] as SplitPolicy;}catch{throw new AppError('invalid_argument','父子分块参数无效。子块上限384、父块上限2000，重叠为0。');}}
 let reused:RequestRow|undefined;if(raw['reuseRequestId']!==undefined){if(typeof raw['reuseRequestId']!=='string')throw new AppError('invalid_argument','原解析任务标识无效。');reused=(await db.postgres.query<RequestRow>('SELECT * FROM document_parse_requests WHERE id=$1 AND document_id=$2',[raw['reuseRequestId'],documentId]))[0];if(!reused||!['preview_ready','ready'].includes(reused.progress.state)||reused.options.profile!==profile||reused.options.language!==language)throw new AppError('invalid_argument','请选择同一解析方式的已就绪结构，或重新解析原件。');}
 const requestHash=fingerprint([documentId,mode,profile,language,expected,policy??DEFAULT_SPLIT_POLICY,reused?.options.parseId??null]);
 return withWriteTransaction(db,async()=>{
  const previous=(await db.postgres.query<{id:string;request_hash:string}>('SELECT id,request_hash FROM document_parse_requests WHERE request_key=$1',[raw['requestId']]))[0];if(previous){if(previous.request_hash!==requestHash)throw new AppError('invalid_argument','同一请求标识的解析参数不同。',{httpStatus:409});return getParseRequest(db,previous.id);}
  await db.postgres.query('SELECT id FROM documents WHERE id=$1 FOR UPDATE',[documentId]);
  const busy=(await db.postgres.query("SELECT 1 FROM document_ingest_jobs WHERE document_id=$1 AND status IN ('QUEUED','PROCESSING','INDEXING')",[documentId])).length;if(busy&&mode!=='upload')throw new AppError('invalid_argument','已有解析或索引任务，请等待或先取消。',{httpStatus:409});
  const id=randomUUID(),options:ParseOptions={mode,profile:profile as ParseProfile,language:language as 'ch'|'en',parseId:reused?.options.parseId??randomUUID(),expectedRevision:doc.current_revision,expectedGeneration:doc.active_generation,expectedParseId:doc.active_parse_id,...(policy?{policy}:{}),...(reused?{reuseParseId:reused.options.parseId}:{})};
  await db.postgres.query('INSERT INTO document_parse_requests(id,workspace_id,owner_id,document_id,request_key,request_hash,options) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',[id,who.workspaceId,who.userId,documentId,raw['requestId'],requestHash,JSON.stringify(options)]);
  await db.postgres.query(`INSERT INTO document_ingest_jobs(document_id,status,queued_at,updated_at,rag_request_id) VALUES($1,'QUEUED',$2,$2,$3) ON CONFLICT(document_id) DO UPDATE SET status='QUEUED',rag_request_id=$3,rag_retry_at=0,report_json=NULL,error=NULL,queued_at=$2,updated_at=$2`,[documentId,new Date().toISOString(),id]);return getParseRequest(db,id);
 });
}
async function setProgress(db:PgDatabase,id:string,progress:ParseProgress){await db.postgres.query('UPDATE document_parse_requests SET progress=$2::jsonb,updated_at=now() WHERE id=$1',[id,JSON.stringify(progress)]);}
export async function getParseRequest(db:PgDatabase,id:string){
 const request=(await db.postgres.query<RequestRow>('SELECT * FROM document_parse_requests WHERE id=$1',[id]))[0];if(!request)throw new AppError('not_found','解析任务不存在或不可访问。');
 if(request.progress.state==='indexing'&&request.progress.jobId){const index=(await db.postgres.query<{status:string;diagnostics:unknown;dense_count:number;point_count:number;error_code:string|null}>('SELECT status,diagnostics,dense_count,point_count,error_code FROM index_outbox WHERE id=$1',[request.progress.jobId]))[0];if(index?.status==='completed'||index?.status==='failed'||index?.status==='superseded'){
  const current=(await db.postgres.query<{active_parse_id:string|null;active_generation:string|null}>('SELECT active_parse_id,active_generation FROM platform_sources WHERE id=$1',[request.document_id]))[0],ready=index.status==='completed'&&current?.active_parse_id===request.options.parseId&&current.active_generation===request.progress.generation;
  request.progress={...request.progress,state:ready?'ready':index.status==='completed'?'superseded':index.status,...(index.error_code?{message:'索引未完成；旧正式资料继续可用。'}:{}),...(request.progress.report?{report:{...request.progress.report,embeddedChunkCount:index.dense_count}}:{})};await setProgress(db,id,request.progress);
  await db.postgres.query("UPDATE document_ingest_jobs SET status=$3,error=$4,report_json=$5,updated_at=$6 WHERE document_id=$1 AND rag_request_id=$2",[request.document_id,id,ready?'COMPLETED':'FAILED',request.progress.message??null,request.progress.report?JSON.stringify(request.progress.report):null,new Date().toISOString()]);
 }}return {version:3 as const,id:request.id,documentId:request.document_id,options:request.options,progress:request.progress,cancelRequested:request.cancel_requested};
}
export async function cancelParseRequest(db:PgDatabase,id:string){return withWriteTransaction(db,async()=>{
 const request=await getParseRequest(db,id);if(['ready','cancelled','superseded'].includes(request.progress.state))return request;
 if(request.progress.jobId){await db.postgres.query("UPDATE index_outbox SET status='cancelled',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND status IN ('queued','processing','failed')",[request.progress.jobId]);await db.postgres.query('UPDATE platform_sources SET pending_generation=NULL,pending_revision=NULL WHERE id=$1 AND pending_generation=$2',[request.documentId,request.progress.generation]);}
 await db.postgres.query('UPDATE document_parse_requests SET cancel_requested=true WHERE id=$1',[id]);await setProgress(db,id,{...request.progress,state:'cancelled',message:'已取消候选任务，原正式版本继续保留。'});await db.postgres.query("UPDATE document_ingest_jobs SET status='FAILED',error='已取消',updated_at=$3 WHERE document_id=$1 AND rag_request_id=$2",[request.documentId,id,new Date().toISOString()]);return getParseRequest(db,id);
 });}
export async function previewParseRequest(db:PgDatabase,cfg:AppConfig,id:string){const request=await getParseRequest(db,id);if(!['preview_ready','indexing','ready','needs_review'].includes(request.progress.state))throw new AppError('invalid_argument','解析尚未完成，请等待进度更新。');const {ir}=await loadParseArtifact(db,cfg,request.options.parseId);const split=splitCanonicalDocument(ir,(await editable(db,request.documentId)).title,await embeddingTokenCounter(cfg),request.options.policy);return {...request,ir,split};}
export async function activateParseRequest(db:PgDatabase,cfg:AppConfig,id:string){return withWriteTransaction(db,async()=>{
 const request=await getParseRequest(db,id);if(request.progress.state==='indexing'||request.progress.state==='ready')return request;if(request.progress.state!=='preview_ready'||request.cancelRequested)throw new AppError('invalid_argument','该候选尚未就绪或已取消。',{httpStatus:409});
 const doc=await editable(db,request.documentId);if(doc.current_revision!==request.options.expectedRevision||doc.active_generation!==request.options.expectedGeneration||doc.active_parse_id!==request.options.expectedParseId)throw new AppError('invalid_argument','正式解析或索引已变化，请重新预览。',{httpStatus:409});
 const staged=await stageParsedDocument(db,cfg,request.options.parseId,{expectedRevision:doc.current_revision,...(request.options.policy?{policy:request.options.policy}:{})});await setProgress(db,id,{...request.progress,...staged,state:'indexing'});await db.postgres.query("UPDATE document_ingest_jobs SET status='INDEXING',updated_at=$2 WHERE document_id=$1 AND rag_request_id=$3",[request.documentId,new Date().toISOString(),id]);return getParseRequest(db,id);
 });}
/** Called under the existing document lease and persisted actor. */
export async function processRagIngest(db:PgDatabase,cfg:AppConfig,documentId:string,lease:DocumentIngestLease){
 let id=(await db.postgres.query<{rag_request_id:string|null}>('SELECT rag_request_id FROM document_ingest_jobs WHERE document_id=$1',[documentId]))[0]?.rag_request_id;
 if(!id){const request=await createParseRequest(db,documentId,{requestId:'upload:'+documentId},'upload');id=request.id;}
 let request=await getParseRequest(db,id);if(['indexing','ready','preview_ready','needs_review'].includes(request.progress.state)){
  await db.postgres.query('UPDATE document_ingest_jobs SET status=$3,report_json=$4,updated_at=$5 WHERE document_id=$1 AND rag_request_id=$2',[documentId,id,request.progress.state==='indexing'?'INDEXING':'COMPLETED',request.progress.report?JSON.stringify(request.progress.report):null,new Date().toISOString()]);return request.progress.report??null;
 }
 if(request.cancelRequested||request.progress.state==='superseded'){await db.postgres.query("UPDATE document_ingest_jobs SET status='FAILED',error='本任务已结束，请创建新的解析预览' WHERE document_id=$1 AND rag_request_id=$2",[documentId,id]);return null;}
 if(request.progress.state==='failed'&&request.progress.jobId){
  const restarted=await db.postgres.query(`UPDATE index_outbox o SET status='queued',attempt=0,error_code=NULL,next_attempt_at=now(),updated_at=now() FROM platform_sources s WHERE o.id=$1 AND o.source_id=s.id AND o.generation=s.pending_generation AND o.status='failed' RETURNING o.id`,[request.progress.jobId]);
  if(restarted.length){await setProgress(db,id,{...request.progress,state:'indexing',message:'正在重试索引，复用已保存结构。'});await db.postgres.query("UPDATE document_ingest_jobs SET status='INDEXING',error=NULL WHERE document_id=$1 AND rag_request_id=$2",[documentId,id]);return request.progress.report!;}
 }
 const original=await readDocumentOriginal(db,cfg,documentId,()=>lease.validate());
 if(!request.options.reuseParseId&&['.pdf','.doc','.docx','.ppt','.pptx'].includes(extname(original.doc.fileName??'').toLowerCase())&&parserResourceState()==='resource_wait'){
  await setProgress(db,id,{state:'resource_wait',message:'可用内存不足4GiB，等待资源后自动继续；可取消。'});await db.postgres.query("UPDATE document_ingest_jobs SET status='QUEUED',rag_retry_at=$2,error='等待解析资源' WHERE document_id=$1",[documentId,Date.now()+15000]);return null;
 }
 const controller=new AbortController(),heartbeat=setInterval(()=>{void db.postgres.query<{cancel_requested:boolean}>('SELECT cancel_requested FROM document_parse_requests WHERE id=$1',[id]).then(async rows=>{if(rows[0]?.cancel_requested||!await lease.owned())controller.abort();}).catch(()=>controller.abort());},500).unref();
 try{
  await setProgress(db,id,{state:request.options.reuseParseId?'chunking':'parsing',parseId:request.options.parseId});const parsed: {ir:DocumentIR;rawPath?:string}=request.options.reuseParseId?{ir:(await loadParseArtifact(db,cfg,request.options.reuseParseId)).ir}:await parseCanonicalDocument(cfg,{path:resolveDocumentSource(cfg,original.doc.sourcePath!),sourceId:documentId,workspaceId:db.postgres.identity()!.workspaceId,parseId:request.options.parseId,profile:request.options.profile,language:request.options.language,signal:controller.signal});
  await lease.validate();if(controller.signal.aborted)throw new ParserFailure('cancelled','已取消解析。');if(parsed.ir.originalSha256!==createHash('sha256').update(original.bytes).digest('hex'))throw new AppError('invalid_argument','原件已变化，请重新解析。');if(!request.options.reuseParseId){await setProgress(db,id,{state:'normalizing',parseId:parsed.ir.parseId});await saveParseArtifact(db,cfg,parsed.ir,parsed.rawPath);}
  await setProgress(db,id,{state:'chunking',parseId:parsed.ir.parseId});const split=splitCanonicalDocument(parsed.ir,original.doc.title,await embeddingTokenCounter(cfg),request.options.policy),report:IngestReport={blockCount:parsed.ir.nodes.length,headingCount:parsed.ir.nodes.filter(n=>n.kind==='heading').length,chunkCount:split.units.length,embeddedChunkCount:0,droppedBoilerplate:0,ocrPageCount:parsed.ir.quality.ocrPages.length,warnings:[...parsed.ir.quality.warnings,...split.warnings]};
  await lease.validate();const fresh=await getParseRequest(db,id);if(fresh.cancelRequested)throw new ParserFailure('cancelled','已取消解析。');
  await setProgress(db,id,{state:parsed.ir.quality.state==='ready'&&!split.warnings.length?'preview_ready':'needs_review',parseId:parsed.ir.parseId,quality:parsed.ir.quality,report});
  if(request.options.mode==='upload'&&parsed.ir.quality.state==='ready'&&!split.warnings.length)await activateParseRequest(db,cfg,id);
  else await db.postgres.query("UPDATE document_ingest_jobs SET status='COMPLETED',report_json=$2,error=NULL,updated_at=$3 WHERE document_id=$1 AND rag_request_id=$4",[documentId,JSON.stringify(report),new Date().toISOString(),id]);return report;
 }catch(error){const reason=error instanceof ParserFailure?error.reason:'parse_failed',state=reason==='cancelled'?'cancelled':reason==='resource_wait'?'resource_wait':'failed';console.warn('文档解析候选未完成',{requestId:id,reason,error});await setProgress(db,id,{state,message:error instanceof AppError?error.message:'解析失败，请检查原件后重试。'});await db.postgres.query("UPDATE document_ingest_jobs SET status=$2,error=$3,rag_retry_at=$4,updated_at=$5 WHERE document_id=$1 AND rag_request_id=$6",[documentId,state==='resource_wait'?'QUEUED':'FAILED',state==='resource_wait'?'等待解析资源':error instanceof AppError?error.message:'解析失败',state==='resource_wait'?Date.now()+15000:0,new Date().toISOString(),id]);return null;
 }finally{clearInterval(heartbeat);}
}
