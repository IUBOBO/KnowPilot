import {createHash,randomUUID} from 'node:crypto';
import {Value} from 'typebox/value';
import {AppError,sourceRefKey,hasPermission,KnowledgeAnswerSchema,ResolveChatSchema,ImportQuickChatSchema,type ResolveChat,type ChatTurnResult,type ChatHistoryItem,type AuthUser,RECORD_TYPES,type AskResponse,type TraceCitationRef,type Citation,type KnowledgeAnswer} from '@knowpilot/shared';
import { researchInputsCurrent } from '../research/provenance.ts';
import type { ResearchRun } from '../research/repo.ts';
import type { Db } from '../db/index.ts';
import {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import type {AppConfig} from '../config.ts';
import {answerKnowledge} from '../knowledge/faq.ts';
import {readSourceRef} from '../retrieval/unified.ts';
import {runFor,responseOf} from '../research/repo.ts';
import {sourceValid} from '../research/sources.ts';
import {resolveRecordEvidence} from '../agent/evidence-restore.ts';
import {submissionScope} from '../auth/scope.ts';
import {getOwnedAskRecord} from '../agent/records.ts';
import {withAskRecordSources} from '../agent/record-sources.ts';
import {getChunkContext} from '../documents/repo.ts';
import {readResearchSource} from '../agent/knowledge-sources.ts';
import {quoteMatchesEvidence} from '../agent/citations.ts';
import {resolveEvidenceV3} from '../retrieval/resolve-evidence.ts';

const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const changed:KnowledgeAnswer={version:2,mode:'evidence_only',text:'这条历史回答的部分依据已变化或不可访问。原记录已保留，请重新查找后核对。',citations:[],diagnostics:['source_changed']};
type Turn={id:string;thread_id:string;question:string;source_ids:string[]|null;conditions:string[];answer:unknown;status:string;request_key:string;job_id:string|null;job_result:unknown;job_status:string|null};

/** History may read an authorized old version, but every registered dependency must remain readable. */
async function historyDependenciesReadable(db:PgDatabase,sourceId:string,revision:string,seen=new Set<string>()):Promise<boolean>{
 const key=sourceId+':'+revision;if(seen.has(key)||seen.size>1000)return false;const next=new Set(seen).add(key);
 const version=(await db.postgres.query<{metadata:{dependencyCount?:number}}>('SELECT metadata FROM source_versions WHERE source_id=$1 AND revision=$2',[sourceId,Number(revision)]))[0];if(!version)return false;
 const deps=await db.postgres.query<{id:string;revision:string}>('SELECT dependency_id AS id,dependency_revision::text AS revision FROM source_dependencies WHERE source_id=$1 AND revision=$2',[sourceId,Number(revision)]);
 if(deps.length!==(version.metadata.dependencyCount??0))return false;
 for(const dep of deps)if(!await historyDependenciesReadable(db,dep.id,dep.revision,next))return false;return true;
}
export async function readableAnswer(db:PgDatabase,value:unknown,history=false):Promise<KnowledgeAnswer>{
 if(!Value.Check(KnowledgeAnswerSchema,value))return {...changed,text:'任务尚未产生可阅读的回答。'};
 try{const citations:KnowledgeAnswer['citations']=[];let historical=false;
  for(const citation of value.citations){const source=await readSourceRef(db,citation.source,!history);if(!source.body.includes(citation.excerpt))return changed;
   if(history){if(!await historyDependenciesReadable(db,source.source.sourceId,source.source.revision))return changed;const state=(await db.postgres.query<{current_revision:number;state:string}>('SELECT current_revision,state FROM platform_sources WHERE id=$1',[source.source.sourceId]))[0];historical ||= String(state?.current_revision)!==source.source.revision||state?.state!=='published';}
   citations.push({...citation,title:source.title,source:source.source});
  }return {...value,citations,diagnostics:[...value.diagnostics,...(historical?['historical_version']:[])]};
 }catch{return changed;}
}

export async function resolveChat(db:PgDatabase,cfg:AppConfig,raw:unknown):Promise<ChatTurnResult>{
 if(!Value.Check(ResolveChatSchema,raw))throw new AppError('invalid_argument','问题或会话参数无效。');
 const input:ResolveChat=raw,identity=db.postgres.identity()!;
 const turn=await withWriteTransaction(db,async()=>{
  const prior=(await db.postgres.query<Turn&Record<string,unknown>>('SELECT id,thread_id,question,source_ids,conditions,answer,status,request_key,job_id,NULL AS job_result,NULL AS job_status FROM chat_turns WHERE request_key=$1',[input.requestId]))[0];
  if(prior){if(digest([prior.question,prior.source_ids,prior.conditions])!==digest([input.query,input.sourceIds??null,input.conditions??[]]))throw new AppError('invalid_argument','请求标识已用于其他问题。',{httpStatus:409});return prior;}
  let thread=input.threadId;
  if(thread){if(!(await db.postgres.query('SELECT id FROM chat_threads WHERE id=$1',[thread])).length)throw new AppError('not_found','会话不存在或不可访问。');}
  else{thread=randomUUID();await db.postgres.query('INSERT INTO chat_threads(id,workspace_id,owner_id,title) VALUES($1,$2,$3,$4)',[thread,identity.workspaceId,identity.userId,input.query.slice(0,120)]);}
  const id=randomUUID();await db.postgres.query('INSERT INTO chat_turns(id,thread_id,workspace_id,owner_id,request_key,question,source_ids,conditions) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',[id,thread,identity.workspaceId,identity.userId,input.requestId,input.query,JSON.stringify(input.sourceIds??null),JSON.stringify(input.conditions??[])]);
  return {id,thread_id:thread,status:'new',answer:null};
 });
 if(turn.status==='completed')return {version:2,turnId:turn.id,threadId:turn.thread_id,answer:await readableAnswer(db,turn.answer,true)};
 if(turn.status!=='new')throw new AppError('invalid_argument','该问题已在处理或已失败，请使用新请求重试。',{httpStatus:409});
 try{
  const answer=await answerKnowledge(db,cfg,input.query,input.sourceIds,input.conditions);
  await withWriteTransaction(db,async()=>{await db.postgres.query("UPDATE chat_turns SET answer=$2::jsonb,status='completed',updated_at=now() WHERE id=$1",[turn.id,JSON.stringify(answer)]);await db.postgres.query('UPDATE chat_threads SET updated_at=now() WHERE id=$1',[turn.thread_id]);});
  return {version:2,turnId:turn.id,threadId:turn.thread_id,answer};
 }catch(error){await db.postgres.query("UPDATE chat_turns SET status='failed',error_code=$2,updated_at=now() WHERE id=$1",[turn.id,error instanceof AppError?error.code:'retrieval_failed']);throw error;}
}

export async function linkChatGeneration(db:PgDatabase,turnId:string,jobId:string){
 return withWriteTransaction(db,async()=>{
  const turn=(await db.postgres.query<{thread_id:string;question:string}>('SELECT thread_id,question FROM chat_turns WHERE id=$1',[turnId]))[0];
  const job=(await db.postgres.query<{input:{question:string;sourceIds:string[]}}>("SELECT input FROM platform_jobs WHERE id=$1 AND kind='answer'",[jobId]))[0];
  if(!turn||!job)throw new AppError('not_found','回答或模型任务不可访问。');
  const prior=(await db.postgres.query<{id:string;thread_id:string}>('SELECT id,thread_id FROM chat_turns WHERE job_id=$1',[jobId]))[0];if(prior)return {turnId:prior.id,threadId:prior.thread_id};
  const actor=db.postgres.identity()!,id=randomUUID();
  await db.postgres.query(`INSERT INTO chat_turns(id,thread_id,workspace_id,owner_id,request_key,question,source_ids,status,job_id) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'running',$8)`,[id,turn.thread_id,actor.workspaceId,actor.userId,'generation:'+jobId,job.input.question,JSON.stringify(job.input.sourceIds),jobId]);return {turnId:id,threadId:turn.thread_id};
 });
}

const historyRows=`
  SELECT (CASE WHEN t.answer->>'format'='analysis-v1' THEN 'analysis:' ELSE 'quick:' END)||t.id AS id,t.id AS "originalId",
    CASE WHEN t.answer->>'format'='analysis-v1' THEN 'analysis' ELSE 'quick' END AS kind,t.question,'' AS preview,coalesce(t.answer->>'state',j.status,t.status) AS status,t.created_at AS "createdAt",t.thread_id AS "threadId",NULL::text AS "topicId"
   FROM chat_turns t LEFT JOIN platform_jobs j ON j.id=t.job_id
   WHERE t.answer->>'format' IS DISTINCT FROM 'topic-session-v1'
  UNION ALL SELECT 'legacy:'||a.run_id,a.run_id,'legacy',a.question,'',a.outcome,a.asked_at::timestamptz,NULL,NULL FROM ask_records a
   WHERE NOT EXISTS(SELECT 1 FROM research_runs r WHERE r.id=a.run_id)
     AND NOT EXISTS(SELECT 1 FROM chat_turns t WHERE t.answer->>'runId'=a.run_id OR t.answer->'earlierRuns' ? a.run_id)
  UNION ALL SELECT 'research:'||r.id,r.id,'research',r.question,'',r.status,r.started_at::timestamptz,t.thread_id,r.topic_id
    FROM research_runs r LEFT JOIN chat_turns t ON t.id=r.id AND t.answer->>'format'='topic-session-v1'
  UNION ALL SELECT 'generation:'||j.id,j.id,'generation',coalesce(j.input->>'question','知识回答'),'',j.status,j.created_at,NULL,NULL FROM platform_jobs j
   WHERE j.kind='answer' AND NOT EXISTS(SELECT 1 FROM chat_turns t WHERE t.job_id=j.id)
  UNION ALL SELECT 'browser:'||b.id,b.id,'browser',b.question,'','imported',b.created_at,NULL,NULL FROM chat_browser_archives b
   WHERE NOT EXISTS(SELECT 1 FROM ask_records a WHERE a.run_id=b.legacy_run_id) AND NOT EXISTS(SELECT 1 FROM research_runs r WHERE r.id=b.legacy_run_id)
 `;
const groupKey=`coalesce('thread:'||"threadId",'topic:'||"topicId",id)`;
export async function listChatHistory(db:PgDatabase,limit:number,offset:number,query:string,group:string|null=null){
 const items=await db.postgres.query<ChatHistoryItem&Record<string,unknown>>(`SELECT h.*,CASE WHEN h.kind='analysis' THEN (SELECT t.answer->>'runId' FROM chat_turns t WHERE t.id=h."originalId") END AS "runId" FROM (${historyRows}) h
    WHERE ($1='' OR position(lower($1) in lower(h.question))>0) AND ($4::text IS NULL OR ${groupKey}=$4)
    ORDER BY "createdAt" DESC,id DESC LIMIT $2 OFFSET $3`,[query,limit+1,offset,group]);
 return {version:2 as const,items:items.slice(0,limit),hasMore:items.length>limit};
}
export async function listHistoryGroups(db:PgDatabase,limit:number,offset:number,query:string){
  const items=await db.postgres.query(`WITH entries AS (SELECT *,${groupKey} AS group_id FROM (${historyRows}) h),
    ranked AS (SELECT *,row_number() OVER (PARTITION BY group_id ORDER BY "createdAt" DESC,id DESC) AS rn,
      first_value(question) OVER (PARTITION BY group_id ORDER BY "createdAt",id) AS first_question,
      count(*) OVER (PARTITION BY group_id)::int AS count,
      bool_or($1='' OR position(lower($1) in lower(question))>0) OVER (PARTITION BY group_id) AS matched FROM entries)
    SELECT group_id AS id,first_question AS title,count,"createdAt" AS "latestAt",id AS "latestId",kind
    FROM ranked WHERE rn=1 AND matched ORDER BY "createdAt" DESC,id DESC LIMIT $2 OFFSET $3`,[query,limit+1,offset]);
  return {version:2 as const,items:items.slice(0,limit),hasMore:items.length>limit};
}

/** Rebuild citation metadata, never trust a browser snapshot's titles/pages/record fields. */
export async function legacyResponse(db:PgDatabase,cfg:AppConfig,user:AuthUser,response:AskResponse):Promise<AskResponse|null>{
 try{
 if(!response?.answer||typeof response.answer.answer!=='string'||!Array.isArray(response.answer.citations)||response.answer.citations.length>100)return null;
 const citations:Citation[]=[];
 for(const c of response.answer.citations){
  if(!c||typeof c!=='object'||typeof c.id!=='string'||typeof c.sourceVersion!=='string')return null;
  if(c.sourceType==='knowledge'){
   if(!hasPermission(user.role,'knowledge.read')||c.sourceVersion!==c.source.revision)return null;
   if(c.evidenceReference?.version===3){
    const state=(await db.postgres.query<{state:string}>('SELECT state FROM platform_sources WHERE id=$1',[c.source.sourceId]))[0];if(state?.state!=='published'||!await historyDependenciesReadable(db,c.source.sourceId,c.source.revision))return null;
    const read=await resolveEvidenceV3(db,cfg,{version:3,source:c.source,quote:c.quote??c.evidenceReference.quote,history:true,runId:response.runId,citationId:c.id});
    citations.push({...c,title:read.title,excerpt:read.reference.quote,quote:read.reference.quote,originalChars:read.body.length,evidenceReference:read.reference});continue;
   }
   const read=await readResearchSource(db,c.source);
   const {quote:oldQuote,material:_oldMaterial,...rest}=c;
   citations.push({...rest,title:read.title,excerpt:read.text,originalChars:read.text.length,...(read.material?{material:read.material}:{}),...(oldQuote&&quoteMatchesEvidence(oldQuote,read.text)?{quote:oldQuote}:{})});
  }else if(c.sourceType==='document'){
   if(!hasPermission(user.role,'knowledge.read'))return null;const context=await getChunkContext(db,c.chunkId);
   if(!context||context.document.id!==c.documentId||context.sourceVersion!==c.sourceVersion)return null;
   const {quote:oldQuote,...rest}=c,chunk=context.chunk;
   citations.push({...rest,documentTitle:context.document.title,material:context.document.material,excerpt:chunk.text,originalChars:chunk.text.length,page:chunk.page,sectionPath:chunk.sectionPath,...(oldQuote&&chunk.text.includes(oldQuote)?{quote:oldQuote}:{})});
  }else if(c.sourceType==='record'){
   const record=(await resolveRecordEvidence({db,codeRoots:cfg.codeRoots,user,scope:submissionScope(user),refs:[{recordType:c.recordType,recordId:c.recordId,sourceVersion:c.sourceVersion}],queryTime:new Date().toISOString()})).records[0];
   if(!record)return null;const excerpt=record.fields.map(f=>f.label+'：'+f.value).join('\n');citations.push({...c,recordTitle:record.recordTitle,fields:record.fields,excerpt,originalChars:excerpt.length});
  }else return null;
 }
 return {...response,answer:{...response.answer,citations}};
 }catch{return null;}
}

export async function publicResearchResponse(db: Db, cfg: AppConfig, user: AuthUser, run: ResearchRun) {
  const stored = responseOf(run);
  if (!stored) return null;
  const authorized = db instanceof PgDatabase ? await legacyResponse(db, cfg, user, stored) : stored;
  if (!authorized) return null;
  const historical = new Set(authorized.answer.citations.flatMap(c =>
    c.sourceType === 'knowledge' && c.evidenceReference?.historical ? [sourceRefKey(c.source)] : []));
  if (!await researchInputsCurrent(db, user, run, cfg.codeRoots, historical)) return null;
  return historical.size ? authorized : stored;
}

async function legacySummaryReadable(db:PgDatabase,cfg:AppConfig,user:AuthUser,id:string,citationCount:number):Promise<boolean>{
 if(!citationCount)return true;
 try{const trace=(await db.postgres.query<{citation_map_json:string}>('SELECT citation_map_json FROM ask_run_traces WHERE run_id=$1',[id]))[0];
  const refs=JSON.parse(trace?.citation_map_json??'null') as TraceCitationRef[];if(!Array.isArray(refs)||!refs.length)return false;
  for(const ref of refs){
   if(ref.source){if(!ref.sourceVersion||!await sourceValid(db,user,{kind:'knowledge',source:ref.source,sourceVersion:ref.sourceVersion},cfg.codeRoots))return false;continue;}
   if(ref.chunkId){if(!hasPermission(user.role,'knowledge.read'))return false;const context=await getChunkContext(db,ref.chunkId);if(!context||ref.documentId&&ref.documentId!==context.document.id||ref.sourceVersion&&ref.sourceVersion!==context.sourceVersion)return false;}
   else if(ref.recordId){const recordType=RECORD_TYPES.find(t=>t===ref.recordType);if(!recordType||!ref.sourceVersion||!await sourceValid(db,user,{kind:'record',recordType,recordId:ref.recordId,sourceVersion:ref.sourceVersion,...(ref.recordFingerprint?{fingerprint:ref.recordFingerprint}:{})},cfg.codeRoots))return false;}
   else return false;
  }return true;
 }catch{return false;}
}

export async function readChatHistory(db:PgDatabase,cfg:AppConfig,user:AuthUser,key:string){
 const [kind,...rest]=key.split(':'),id=rest.join(':');
 if(!id||id.length>128)throw new AppError('invalid_argument','历史记录标识无效。');
 if(kind==='analysis'){
  const turn=(await db.postgres.query<{question:string;thread_id:string;status:string;answer:{response?:AskResponse;state?:string}}>(
    "SELECT question,thread_id,status,answer FROM chat_turns WHERE id=$1 AND answer->>'format'='analysis-v1'",[id]))[0];
  if(!turn)throw new AppError('not_found','历史记录不存在。');
  const stored=turn.answer.response;
  const response=stored?await legacyResponse(db,cfg,user,stored):null;
  return {version:2,kind,threadId:turn.thread_id,question:turn.question,status:turn.answer.state??turn.status,response,
    text:response?.answer.answer??(stored?changed.text:'这一轮尚无可阅读的回答。')};
 }
 if(kind==='quick'){
  const t=(await db.postgres.query<Turn&Record<string,unknown>>('SELECT t.id,t.thread_id,t.question,t.source_ids,t.conditions,t.answer,t.status,t.request_key,t.job_id,j.result AS job_result,j.status AS job_status FROM chat_turns t LEFT JOIN platform_jobs j ON j.id=t.job_id WHERE t.id=$1',[id]))[0];
  if(!t)throw new AppError('not_found','历史记录不存在。');return {version:2,kind,question:t.question,status:t.job_status??t.status,threadId:t.thread_id,turnId:t.id,jobId:t.job_id,answer:await readableAnswer(db,t.job_id?t.job_result:t.answer,true),sourceIds:t.source_ids,conditions:t.conditions};
 }
 if(kind==='generation'){
  const job=(await db.postgres.query<{input:{question:string};result:unknown;status:string}>("SELECT input,result,status FROM platform_jobs WHERE id=$1 AND kind='answer'",[id]))[0];if(!job)throw new AppError('not_found','历史任务不存在。');return {version:2,kind,question:job.input.question,status:job.status,answer:await readableAnswer(db,job.result,true)};
 }
 if(kind==='research'){
  const run=await runFor(db,user.id,id),stored=responseOf(run),response=await publicResearchResponse(db,cfg,user,run);
  const link=(await db.postgres.query<{thread_id:string}>("SELECT thread_id FROM chat_turns WHERE id=$1 AND answer->>'format'='topic-session-v1'",[id]))[0];
  return {version:2,kind,question:run.question,status:run.status,topicId:run.topic_id,...(link?{threadId:link.thread_id}:{}),runId:run.id,response,text:response?.answer.answer??(stored?changed.text:'该研究任务尚未完成。'),notice:stored&&!response?'来源已变化，已保留原运行记录。':''};
 }
 if(kind==='legacy'){
  const owned=(await db.postgres.query<{question:string;answer_preview:string|null;citation_count:number;outcome:string}>('SELECT question,answer_preview,citation_count,outcome FROM ask_records WHERE run_id=$1 AND user_id=$2',[id,user.id]))[0];
  if(!owned)throw new AppError('not_found','问答记录不存在。');
  const archive=(await db.postgres.query<{payload:AskResponse}>('SELECT payload FROM chat_browser_archives WHERE legacy_run_id=$1',[id]))[0];
  const response=archive?await legacyResponse(db,cfg,user,archive.payload):null;
  // The existing source presenter applies the original record/document permissions.
  const selected=await getOwnedAskRecord(db,id,user.id);
  const detail=selected?(await withAskRecordSources(db,[selected],user))[0]:undefined;
  const safeSummary=await legacySummaryReadable(db,cfg,user,id,owned.citation_count);if(detail&&!safeSummary)detail.answerPreview=null;
  return {version:2,kind,question:owned.question,status:owned.outcome,record:detail,text:response?.answer.answer??(safeSummary?owned.answer_preview??'此旧记录没有保存完整回答。':'此旧记录的依据已变化或不能复核；原摘要与来源仍保留在原记录中。'),response,
   notice:archive?'本机导入快照；原验证状态不作为本次语义支持结论。':'旧系统仅保存摘要与来源，没有保存过的完整正文不会被补造。'};
 }
 if(kind==='browser'){
  const b=(await db.postgres.query<{question:string;payload:AskResponse}>('SELECT question,payload FROM chat_browser_archives WHERE id=$1',[id]))[0];if(!b)throw new AppError('not_found','本机归档不存在。');const response=await legacyResponse(db,cfg,user,b.payload);return {version:2,kind,question:b.question,response,text:response?.answer.answer??changed.text,notice:'本机导入快照，结论需人工复核。'};
 }
 throw new AppError('not_found','历史类型不存在。');
}

export async function importBrowserHistory(db:PgDatabase,raw:unknown){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new AppError('invalid_argument','导入内容无效。');
 const input=raw as {quick?:unknown;legacy?:unknown};let imported=0,skipped=0;
 if(input.quick!==undefined){
  if(!Value.Check(ImportQuickChatSchema,input.quick))throw new AppError('invalid_argument','本机问答快照无效。');
  const q=input.quick,actor=db.postgres.identity()!,key='browser:'+digest(q);
  await withWriteTransaction(db,async()=>{
   if((await db.postgres.query("SELECT id FROM chat_turns WHERE request_key=$1 OR (question=$2 AND answer=$3::jsonb AND status='completed')",[key,q.question,JSON.stringify(q.answer)])).length)return;
   const thread=randomUUID();await db.postgres.query('INSERT INTO chat_threads(id,workspace_id,owner_id,title) VALUES($1,$2,$3,$4)',[thread,actor.workspaceId,actor.userId,q.question.slice(0,120)]);
   const answer={...q.answer,diagnostics:[...q.answer.diagnostics,'browser_import']};
   await db.postgres.query("INSERT INTO chat_turns(id,thread_id,workspace_id,owner_id,request_key,question,answer,status) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'completed')",[randomUUID(),thread,actor.workspaceId,actor.userId,key,q.question,JSON.stringify(answer)]);imported++;
  });
 }
 if(input.legacy!==undefined){
  if(!Array.isArray(input.legacy)||input.legacy.length>30)throw new AppError('invalid_argument','本机历史批次过大。');
  for(const item of input.legacy){const entry=item as {question?:unknown;response?:AskResponse};const r=entry?.response;if(typeof entry?.question!=='string'||!r||typeof r.runId!=='string'||!(/^[a-zA-Z0-9._:-]{1,128}$/).test(r.runId)||entry.question.length>2000||typeof r.answer?.answer!=='string'||r.answer.answer.length>50000){skipped++;continue;}
   const exists=(await db.postgres.query<{question:string}>('SELECT question FROM ask_records WHERE run_id=$1 AND user_id=knowpilot.current_user_id() UNION ALL SELECT question FROM research_runs WHERE id=$1 AND owner_id=knowpilot.current_user_id()',[r.runId]))[0];
   if(!exists||exists.question!==entry.question){skipped++;continue;}
   const actor=db.postgres.identity()!;const rows=await db.postgres.query('INSERT INTO chat_browser_archives(id,workspace_id,owner_id,legacy_run_id,question,answer_text,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(workspace_id,owner_id,legacy_run_id) DO NOTHING RETURNING id',[randomUUID(),actor.workspaceId,actor.userId,r.runId,entry.question,r.answer.answer,JSON.stringify(r)]);imported+=rows.length;
  }
 }
 return {version:2,imported,skipped};
}
