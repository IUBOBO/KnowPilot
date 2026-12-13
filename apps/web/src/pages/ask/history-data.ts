import {personalHistoryFilter} from '@knowpilot/shared';
export {isPersonalHistoryQuestion} from '@knowpilot/shared';
import type {AskHistoryRecord,AskResponse,ChatHistoryResponse,KnowledgeAnswer} from '@knowpilot/shared';
import {apiGet} from '../../api.ts';
import type {AskTabTurn} from '../../ask-session.ts';

export interface HistoryDetail {
  kind:string;question:string;status?:string;text?:string;notice?:string;answer?:KnowledgeAnswer;
  response?:AskResponse|null;record?:AskHistoryRecord;threadId?:string;turnId?:string;topicId?:string;runId?:string;
}
export const historyDetail=(id:string,signal?:AbortSignal)=>apiGet<HistoryDetail>('/api/v2/chat/history/'+encodeURIComponent(id),signal);
export function historySearchUrl(search:string,offset=0,now=new Date()){
  const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const filter=personalHistoryFilter(search.replace(/全部时间/gu,'').trim(),now,{timeZone});
  const params=new URLSearchParams({...filter,tz:timeZone,limit:'30',offset:String(offset)});
  if(search.includes('全部时间'))params.set('allTime','1');
  return '/api/v2/chat/history?'+params;
}
export function historyUrl(limit:number,offset:number,group:string|null,search=''){
  const params=new URLSearchParams({limit:String(limit),offset:String(offset),q:search});
  if(group)params.set('group',group);else params.set('view','groups');
  return '/api/v2/chat/history?'+params;
}
export async function loadAnalysisContext(thread:string,limit:number,signal?:AbortSignal):Promise<AskTabTurn[]>{
  const page=await apiGet<ChatHistoryResponse>(historyUrl(limit,0,'thread:'+thread),signal);
  const responses=await Promise.all(page.items.filter(item=>item.kind==='analysis').map(item=>historyDetail(item.id,signal)));
  return responses.reverse().flatMap(item=>item.response?[{question:item.question,response:item.response,analysisThreadId:thread}]:[]);
}
