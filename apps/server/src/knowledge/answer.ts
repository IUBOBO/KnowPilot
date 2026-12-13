import {AppError,searchTerms,type AuthUser,type KnowledgeAnswer} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {readSourceRef,retrieveUnified,type UnifiedRetrievalOptions} from '../retrieval/unified.ts';
import {countAnswerOperation} from './answer-operations.ts';
import {isPaperComparison,comparePapers,namedPaperIds} from './paper-comparison.ts';
import {revisionChecklist} from './revision-checklist.ts';
import {readRulePeriods,describePeriod,asOfDate} from './rule-period.ts';
import {answerLedger} from '../retrieval/ledger-answers.ts';
import type {AppConfig} from '../config.ts';
import type {QuickChatProgress} from '../chat/progress.ts';

const sentences=new Intl.Segmenter('zh',{granularity:'sentence'});
function shortQuote(body:string,terms:readonly string[]):string {
  const maxLength=280;
  if(body.length<=maxLength)return body.trim();
  let best=body.slice(0,maxLength).trim(),score=-1;
  for(const {segment} of sentences.segment(body)){
    // Overlap windows so a fact in a long unpunctuated paragraph can appear with its query term.
    for(let start=0;start<segment.length;start+=maxLength/2){
      const excerpt=segment.slice(start,start+maxLength).trim(),lower=excerpt.toLowerCase();
      if(!excerpt)continue;
      const matches=terms.filter(term=>lower.includes(term)).length;
      if(matches>score){score=matches;best=excerpt;}
      if(start+maxLength>=segment.length)break;
    }
  }
  return best;
}

/** Explicit document scopes and shared-channel requests cannot broaden to private ledger records. */
export async function answerKnowledge(db:PgDatabase,cfg:AppConfig,query:string,sourceIds?:string[],conditions:string[]=[],options:UnifiedRetrievalOptions & {currentQuestion?:string;progress?:QuickChatProgress}={},viewer?:AuthUser):Promise<KnowledgeAnswer>{
  if(!query.trim()||query.length>2000||conditions.some(c=>typeof c!=='string'||c.length>200))throw new AppError('invalid_argument','问题或条件无效。');
  const currentQuestion=options.currentQuestion??query;
  if(isPaperComparison(currentQuestion)&&!options.publicOnly&&!options.partIds&&!options.excludedSourceIds?.length&&!options.scopeAfter){
    options.progress?.stage('comparison','核对参与比较的论文');
    const ids=sourceIds??(viewer&&!options.authorizedSourceIds?await namedPaperIds(db,currentQuestion):undefined);
    if(ids&&(!options.authorizedSourceIds||ids.every(id=>options.authorizedSourceIds!.includes(id)))){
      const comparison=await comparePapers(db,ids);if(comparison)return comparison;
    }
  }
  const canReadLedger = viewer && !sourceIds && !options.publicOnly && !options.authorizedSourceIds && !options.partIds;
  if(canReadLedger) options.progress?.stage('ledger','查找相关台账记录');
  const ledger=canReadLedger ? await answerLedger(db,query,viewer) : {sections:[],citations:[]};
  if(canReadLedger && /返修|修回|附件|审稿意见|上一轮|上轮/u.test(query)){
    const submissions=ledger.citations.filter(c=>c.source.kind==='record'&&c.source.locator.recordType==='M-SUBMIT');
    if(submissions.length===1){
      countAnswerOperation('round.checklist');
      const day=asOfDate(query);
      let list=await revisionChecklist(db,viewer,submissions[0]!.source.sourceId,undefined,day);
      if(/上一轮|上轮/u.test(query)){
        if(list.previousRoundNo){countAnswerOperation('round.checklist');list=await revisionChecklist(db,viewer,list.submissionId,list.previousRoundNo,day);}
        else return {version:2,mode:'evidence_only',text:'台账仅登记了当前轮次，无法核对上一轮。',citations:submissions,diagnostics:[]};
      }
      const items=list.items,labels={ready:'已具备',missing:'待补',confirm:'需本人确认'};
      const text=['《'+list.title+'》第 '+list.roundNo+' 轮返修清单',...items.map((item,i)=>labels[item.state]+' · '+item.text+' ['+(i+1)+']')];
      return {version:2,mode:'evidence_only',text:text.join('\n'),citations:items.map(item=>item.citation),diagnostics:[]};
    }
    if(submissions.length>1)ledger.sections.push('请指定稿件题目或投稿号，以查看对应轮次的返修清单。');
  }
  for(const section of ledger.sections) options.progress?.paragraph(section);
  options.progress?.stage('retrieval','检索可访问的资料');
  countAnswerOperation('document.retrieve');
  const result = await retrieveUnified(db,cfg,{
    version:2,workspaceId:db.postgres.identity()!.workspaceId,query,
    ...(sourceIds && {sourceIds}),sourceKinds:['document'],limit:12,requestedStrategy:'hybrid',
  },options);
  const citations:KnowledgeAnswer['citations'] = [...ledger.citations];
  options.progress?.stage('evidence','核对原文与引用');
  const sections = [...ledger.sections];
  const day=asOfDate(query);
  const policies=await readRulePeriods(db,[...new Set(result.hits.map(h=>h.source.sourceId))],day,options.publicOnly);
  for(const policy of policies){
    const section=describePeriod(policy,day);
    sections.push(section);
    options.progress?.paragraph(section);
  }
  const terms=searchTerms(query).map(term=>term.toLowerCase());
  for(const hit of result.hits){
    options.signal?.throwIfAborted();
    countAnswerOperation('document.read');
    const read=await readSourceRef(db,hit.source);
    if(!read.body.includes(hit.excerpt))throw new AppError('not_found','资料内容已变化，请重新提问。');
    const excerpt=shortQuote(hit.excerpt,terms);
    citations.push({source:read.source,title:read.title,excerpt,verification:'excerpt_matched'});
    if(citations.length-ledger.citations.length<=3){
      const section='《'+read.title+'》原文 ['+citations.length+']\n'+excerpt;
      sections.push(section);
      options.progress?.paragraph(section);
    }
  }
  if(!sections.length)sections.push('未找到可用依据。可调整问题的关键词，或查看资料的索引状态。');
  return {version:2,mode:'evidence_only',text:sections.join('\n'),citations,diagnostics:result.diagnostics,
    ...(result.originRootCount!==undefined && {originRootCount:result.originRootCount+ledger.citations.length})};
}
