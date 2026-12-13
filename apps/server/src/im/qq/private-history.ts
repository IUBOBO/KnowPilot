import {hasPermission, isPersonalHistoryQuestion, personalHistoryFilter, type AuthUser, type KnowledgeAnswer} from '@knowpilot/shared';
import type {PgDatabase} from '../../db/pg-database.ts';
import {listChatHistory} from '../../chat/service.ts';
import {historyPreference} from '../../chat/history-preference.ts';

export async function privateHistoryAnswer(db:PgDatabase, user:AuthUser, question:string, timestamp:string, channel:string, sender:string, bindingRevision:number):Promise<KnowledgeAnswer>{
  const base={version:2 as const,mode:'evidence_only' as const,citations:[],diagnostics:[]};
  if(!hasPermission(user.role,'chat.use')||db.postgres.identity()?.userId!==user.id)
    return {...base,text:'当前账号无法读取提问历史。'};
  const askedAt=new Date(timestamp);
  const days=await historyPreference(db);
  const filter=personalHistoryFilter(question,askedAt,days?{defaultDays:days}:{});
  const until=filter.until&&filter.until<askedAt.toISOString()?filter.until:askedAt.toISOString();
  const web=await listChatHistory(db,5,0,filter.q,null,filter.from??null,until);
  const qq=await db.postgres.query<{question:string;createdAt:string}>(`
    SELECT i.content AS question,i.occurred_at AS "createdAt" FROM qq_inbox i JOIN qq_deliveries d ON d.inbox_id=i.id
    WHERE i.workspace_id=knowpilot.current_workspace_id() AND i.owner_id=knowpilot.current_user_id()
      AND i.channel_id=$1 AND i.sender_id=$2 AND i.audience='private' AND d.binding_revision=$3
      AND d.status='sent' AND i.status='completed' AND ltrim(i.content) NOT LIKE '/%'
      AND ($4::timestamptz IS NULL OR i.occurred_at>=$4) AND i.occurred_at<$5
      AND strpos(lower(i.content),lower($6))>0 ORDER BY i.occurred_at DESC,i.id DESC LIMIT 10
  `,[channel,sender,bindingRevision,filter.from??null,until,filter.q]);
  const rows=[...web.items,...qq].filter(item=>!isPersonalHistoryQuestion(item.question))
    .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,5);
  const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric'});
  return {...base,text:rows.length?'你的提问记录\n'+rows.map(item=>date.format(new Date(item.createdAt))+' · '+item.question.slice(0,90)).join('\n'):'这段时间没有找到匹配的提问。'};
}
