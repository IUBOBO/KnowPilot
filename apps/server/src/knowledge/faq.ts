import {AppError,FaqContentSchema,type KnowledgeAnswer,type FaqContent,type SourceRefV2} from '@knowpilot/shared';
import {Value} from 'typebox/value';
import {PgDatabase} from '../db/pg-database.ts';
import {readSourceRef,retrieveUnified,type UnifiedRetrievalOptions} from '../retrieval/unified.ts';
import type {AppConfig} from '../config.ts';

/** NFKC, case, whitespace and terminal question punctuation only; preserves negation, values and units. */
export function normalizeFaqQuestion(text:string):string{return text.normalize('NFKC').toLocaleLowerCase('en-US').trim().replace(/\s+/gu,' ').replace(/[?？]+$/u,'').trim();}
type Row={id:string;workspace_id:string;current_revision:number;content_hash:string;title:string;metadata:FaqContent;locator:{answerPartId:string}};
export async function faqDecision(db:PgDatabase,query:string,conditions:readonly string[]=[],options:UnifiedRetrievalOptions={}):Promise<{direct?:KnowledgeAnswer;clarification?:string;excludedSourceIds:string[]}>{
  const rows=await db.postgres.query<Row&Record<string,unknown>>(`SELECT s.id,s.workspace_id,s.current_revision,v.content_hash,s.title,v.metadata,p.locator FROM platform_sources s
    JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision JOIN source_parts p ON p.source_id=s.id AND p.revision=v.revision AND p.record_kind='faq_answer'
    WHERE s.kind='faq' AND s.state='published' AND knowpilot.source_is_grounded(s.id,s.current_revision) ${options.publicOnly?'AND knowpilot.source_group_readable(s.id)':''}
    AND ($1::text[] IS NULL OR s.id=ANY($1::text[])) ORDER BY s.id`,[options.authorizedSourceIds??null]);
  const allowed=options.authorizedSourceIds?new Set(options.authorizedSourceIds):undefined;
  const q=normalizeFaqQuestion(query),excludedSourceIds:string[]=[],matched:Row[]=[],missing=new Set<string>();
  for(const r of rows){
    if(allowed&&!allowed.has(r.id))continue;
    if(!r.metadata||typeof r.metadata.question!=='string'||typeof r.metadata.answer!=='string')continue;
    const {question,answer,aliases=[],conditions:required=[],counterexamples=[]}=r.metadata;
    if(!Value.Check(FaqContentSchema,{question,answer,aliases,conditions:required,counterexamples}))continue;
    if((r.metadata.counterexamples??[]).some(c=>normalizeFaqQuestion(c)===q)){excludedSourceIds.push(r.id);continue;}
    if(![r.metadata.question,...r.metadata.aliases??[]].some(s=>normalizeFaqQuestion(s)===q))continue;
    const unknown=(r.metadata.conditions??[]).filter(c=>!conditions.includes(c));
    if(unknown.length){unknown.forEach(c=>missing.add(c));continue;}matched.push(r);
  }
  if(missing.size)return {clarification:'请先确认以下适用条件：'+[...missing].join('；'),excludedSourceIds};
  if(matched.length>1)return {clarification:'命中了多份标准答案，请先核对适用版本和条件。当前不会自动选择其中一份。',excludedSourceIds};
  const r=matched[0];if(!r)return {excludedSourceIds};
  const ref:SourceRefV2={kind:'faq',sourceId:r.id,workspaceId:r.workspace_id,revision:String(r.current_revision),contentHash:r.content_hash,locator:r.locator};
  const read=await readSourceRef(db,ref);
  return {excludedSourceIds,direct:{version:2,mode:'faq_direct',text:r.metadata.answer,citations:[{source:read.source,title:read.title,excerpt:r.metadata.answer,verification:'excerpt_matched'}],diagnostics:[]}};
}
export async function answerKnowledge(db:PgDatabase,cfg:AppConfig,query:string,sourceIds?:string[],conditions:string[]=[],options:UnifiedRetrievalOptions={}):Promise<KnowledgeAnswer>{
  if(!query.trim()||query.length>2000||conditions.some(c=>typeof c!=='string'||c.length>200))throw new AppError('invalid_argument','问题或条件无效。');
  const bounded={...options,...(sourceIds?{authorizedSourceIds:options.authorizedSourceIds?sourceIds.filter(s=>options.authorizedSourceIds!.includes(s)):sourceIds}:{})};
  const decision=await faqDecision(db,query,conditions,bounded);if(decision.direct)return decision.direct;
  if(decision.clarification)return {version:2,mode:'evidence_only',text:decision.clarification,citations:[],diagnostics:['conditions_or_conflict']};
  const result=await retrieveUnified(db,cfg,{version:2,workspaceId:db.postgres.identity()!.workspaceId,query,limit:12,requestedStrategy:'hybrid'}, {...bounded,excludedSourceIds:decision.excludedSourceIds});
  const citations=[];
  for(const hit of result.hits){const read=await readSourceRef(db,hit.source);citations.push({source:read.source,title:read.title,excerpt:hit.excerpt,verification:'excerpt_matched' as const});}
  return {version:2,mode:'evidence_only',...(result.originRootCount===undefined?{}:{originRootCount:result.originRootCount}),text:citations.length?'已找到可核对的资料。可阅读下列原文，或确认模型和资料范围后生成综合回答。':'当前范围没有找到可用依据。可调整问题、选择更多资料，或查看索引处理状态。',citations,diagnostics:result.diagnostics};
}
