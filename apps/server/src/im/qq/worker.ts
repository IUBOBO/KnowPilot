import {randomUUID,createHash} from 'node:crypto';
import {AppError,isPersonalHistoryQuestion,type KnowledgeAnswer} from '@knowpilot/shared';
import {privateHistoryAnswer} from './private-history.ts';
import {PgDatabase} from '../../db/pg-database.ts';
import type {Db} from '../../db/index.ts';
import {asPersistedJobOwner} from '../../db/application.ts';
import type {AppConfig} from '../../config.ts';
import {answerKnowledge} from '../../knowledge/answer.ts';
import {readSourceRef,type UnifiedRetrievalOptions} from '../../retrieval/unified.ts';
import {qqCredentials,QqTransport} from './credentials.ts';
import {currentUser} from '../../research/sources.ts';
import {shortGroupAnswer} from './group-answer.ts';
type TransportMode='websocket'|'webhook';
type Event={id:string;channel_id:string;workspace_id:string;owner_id:string|null;transport:TransportMode;audience:'private'|'group';sender_id:string;target_id:string;message_id:string;content:string;occurred_at:string;lease_token:string;lease_until:string;binding_revision:number|null;created_at:string};
type Channel={id:string;revision:number;enabled:boolean;outbound_enabled:boolean;transport:TransportMode;public_url:string|null;urls_approved:boolean};
type Scope={source_ids:string[];revision:number;enabled:boolean};
type Binding={owner_id:string;active:boolean;revision:number};
export function qqShortAnswer(answer:KnowledgeAnswer):string{
 const plain=(s:string)=>s.replace(/https?:\/\/\S+/gu,'（链接请在站内查看）').replace(/<[^>]*>/gu,'').replace(/\s+/gu,' ').trim();
 if(!answer.citations.length)return plain(answer.text).slice(0,650);
 if(answer.citations.some(c=>c.source.kind==='record'))return plain(answer.text).slice(0,650);
 return answer.citations.slice(0,3).map((c,n)=>{
  const page=c.source.kind==='document'&&c.source.locator.page?' · 第'+c.source.locator.page+'页':'';
  return (n+1)+'. '+plain(c.title).slice(0,55)+page+'：'+plain(c.excerpt).slice(0,155);
 }).join('\n');
}

// A follow-up carries only the member's own question. Every answer re-reads current sources.
const followUp=/^(?:追问[：:\s]|接着问|那(?:它|这|目前|现在|后来)|它(?:的|现在)|这(?:条|份|篇|项)(?:呢|的|目前|现在))/u;
async function privateQuestion(db:PgDatabase,event:Event,revision:number,question:string){
 if(!followUp.test(question))return question;
 const recent=await db.postgres.query<{content:string}>(`SELECT i.content FROM qq_inbox i
  JOIN qq_deliveries d ON d.inbox_id=i.id AND d.binding_revision=$6 AND d.status='sent'
  WHERE i.channel_id=$1 AND i.owner_id=$2 AND i.sender_id=$3 AND i.target_id=$4 AND i.audience='private'
   AND i.status='completed' AND (i.occurred_at<$5 OR (i.occurred_at=$5 AND i.created_at<$7)) AND i.occurred_at>=$5::timestamptz-interval '30 minutes'
  ORDER BY i.occurred_at DESC,i.id DESC LIMIT 6`,[event.channel_id,event.owner_id,event.sender_id,event.target_id,event.occurred_at,revision,event.created_at]);
 const previous=recent.map(row=>row.content.trim()).find(text=>text&&!text.startsWith('/绑定')&&!followUp.test(text)&&!isPersonalHistoryQuestion(text));
 if(!previous)return question;
 const context=previous+'\n'+question;
 return context.length<=2000?context:question;
}
export async function processQqEvent(db:PgDatabase,cfg:AppConfig,id:string,token:string,transport=new QqTransport(),options:UnifiedRetrievalOptions={}){
 const event=(await db.postgres.query<Event&Record<string,unknown>>('SELECT * FROM qq_inbox WHERE id=$1 AND lease_token=$2 AND status=\'processing\'',[id,token]))[0];if(!event)return;
 const channel=(await db.postgres.query<Channel&Record<string,unknown>>('SELECT * FROM qq_channels WHERE id=$1',[event.channel_id]))[0];if(!channel)throw new Error('Channel missing');
 const websocketGroup = event.transport === 'websocket';
 if (event.transport !== channel.transport || (websocketGroup && (event.audience !== 'group' || event.owner_id !== null))) {
  throw new AppError('permission_denied','渠道接收方式已变化。');
 }
 const getBinding=async()=>(await db.postgres.query<Binding&Record<string,unknown>>('SELECT owner_id,active,revision FROM qq_bindings WHERE channel_id=$1 AND platform_id=$2',[channel.id,event.sender_id]))[0];
 const group=event.audience==='group';
 const binding=!group&&event.owner_id?await getBinding():undefined;
 if(binding&&event.binding_revision!==binding.revision)throw new AppError('permission_denied','接收消息后的 QQ 身份绑定已变化，请重新提问。');
 const getScope=async()=>(await db.postgres.query<Scope&Record<string,unknown>>('SELECT source_ids,revision,enabled FROM qq_group_scopes WHERE channel_id=$1 AND group_openid=$2',[channel.id,event.target_id]))[0];
 const scope=event.audience==='group'?await getScope():undefined;
 if (group && (!scope?.enabled || !scope.source_ids.length)) {
  throw new AppError('permission_denied','本群的资料授权已撤销。');
 }
 const command=event.content.replace(/^\s*<@!?[A-Za-z0-9_]+>\s*/u,'').trim();
 let answer:KnowledgeAnswer;
 const bind=/^\/绑定\s+([A-Fa-f0-9]{16})(?![\s\S])/.exec(command);
 if(bind&&event.audience==='private'){
  const accepted=(await db.postgres.query<{ok:boolean}>('SELECT knowpilot.present_qq_binding($1,$2,$3) AS ok',[channel.id,createHash('sha256').update(bind[1]!.toUpperCase()).digest('hex'),event.sender_id]))[0]?.ok;
  answer={version:2,mode:'evidence_only',text:accepted?'已收到绑定请求，请返回 KnowPilot 确认 QQ 身份和私聊投递权限。':'绑定码已失效或已使用，请回到 KnowPilot 获取新的绑定码。',citations:[],diagnostics:[]};
 }else if(!group&&(!binding?.active||binding.owner_id!==event.owner_id)){
  answer={version:2,mode:'evidence_only',text:'请先在 KnowPilot 的「QQ 机器人」页面获取绑定码，私聊发送 /绑定 绑定码，再返回站内确认。绑定完成后才能查询资料。',citations:[],diagnostics:[]};
 }else if(isPersonalHistoryQuestion(command)){
  answer=group||!binding
    ?{version:2,mode:'evidence_only',text:'个人提问记录可在绑定后的私聊中查询。',citations:[],diagnostics:[]}
    :await privateHistoryAnswer(db,await currentUser(db,binding.owner_id),command,event.occurred_at,channel.id,event.sender_id,binding.revision);
 }else{
  const [question,...provided]=command.split(/\n条件[:：]/u);const conditions=provided.join('\n').split(/[\n；;]/u).map(c=>c.trim()).filter(Boolean);
  if (!question?.trim() || question.length > 2000 || conditions.some(c => c.length > 200)) {
   answer={version:2,mode:'evidence_only',text:'请 @ 我并写下一个具体问题（最多 2000 字，单条条件最多 200 字）。',citations:[],diagnostics:[]};
  }else{
   const query = binding ? await privateQuestion(db,event,binding.revision,question.trim()) : question.trim();
   const viewer = binding ? await currentUser(db,binding.owner_id) : undefined;
   const retrieval: UnifiedRetrievalOptions = {...options};
   if (event.audience === 'group') {
    retrieval.publicOnly = true;
    retrieval.authorizedSourceIds = scope?.source_ids ?? [];
   }
   retrieval.evidenceProtocol = 3;
   answer = await answerKnowledge(db, cfg, query, undefined, conditions, retrieval, viewer);
   if (group) {
    const remaining = Math.min(Date.parse(event.lease_until), Date.parse(event.occurred_at) + 300000) - Date.now() - 10000;
    answer = await shortGroupAnswer(answer, command, cfg.qqLocalModel, remaining);
   }
  }
 }
 const deliveryId=randomUUID();
 let content=answer.text;
 if(!group){
  const link=channel.urls_approved&&channel.public_url?channel.public_url.replace(/\/$/u,'')+'/workbench?receipt='+deliveryId:undefined;
  content=qqShortAnswer(answer)+'\n范围：当前账号可访问的资料。';
  content+=link?'\n详情（需登录）：'+link:'\n站内查询回执：'+deliveryId;
 }
 await db.postgres.query(`INSERT INTO qq_deliveries(id,inbox_id,workspace_id,owner_id,channel_id,answer,content,policy_revision,channel_revision,binding_revision)
  VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10) ON CONFLICT(inbox_id) DO NOTHING`,[deliveryId,id,event.workspace_id,event.owner_id,channel.id,JSON.stringify(answer),content,scope?.revision??null,channel.revision,binding?.revision??null]);
 const own=(await db.postgres.query<{id:string;status:string}>('SELECT id,status FROM qq_deliveries WHERE inbox_id=$1',[id]))[0];if(!own||own.id!==deliveryId||own.status!=='prepared')return;
 async function validate(){
  if(Date.now()-Date.parse(event!.occurred_at)>300000||Date.parse(event!.occurred_at)>Date.now()+60000)throw new AppError('invalid_argument','QQ 回复窗口已失效。');
  const current=(await db.postgres.query<Channel&Record<string,unknown>>('SELECT * FROM qq_channels WHERE id=$1',[channel!.id]))[0];
  const live=await db.postgres.query('SELECT id FROM qq_inbox WHERE id=$1 AND lease_token=$2 AND status=\'processing\' AND lease_until>now()',[id,token]);
  if(!live.length||!current?.enabled||!current.outbound_enabled||current.revision!==channel!.revision||current.transport!==event!.transport)throw new AppError('permission_denied','QQ 渠道权限已变化。');
  if(binding){const fresh=await getBinding();if(!fresh?.active||fresh.owner_id!==event!.owner_id||fresh.revision!==binding.revision)throw new AppError('permission_denied','QQ 绑定已变化。');}
  if(group){const fresh=await getScope();if(!fresh?.enabled||fresh.revision!==scope?.revision)throw new AppError('permission_denied','群范围已变化。');for(const c of answer.citations){if(c.source.kind!=='document'||!fresh.source_ids.includes(c.source.sourceId)||!(await db.postgres.query<{ok:boolean}>('SELECT knowpilot.source_group_readable($1) AS ok',[c.source.sourceId]))[0]?.ok)throw new AppError('permission_denied','群资料范围已变化。');}}
  const viewer=binding?await currentUser(db,binding.owner_id):undefined;
  if(binding&&viewer&&isPersonalHistoryQuestion(command)){
    const checked=await privateHistoryAnswer(db,viewer,command,event!.occurred_at,channel!.id,event!.sender_id,binding.revision);
    if(checked.text!==answer.text)throw new AppError('permission_denied','个人历史可见范围已发生变化，请重新查询。');
  }
  for(const c of answer.citations)await readSourceRef(db,c.source,true,viewer);
 }
 let blockedBeforeSend=false;
 const validateBeforeSend=async()=>{try{await validate();}catch(error){blockedBeforeSend=true;throw error;}};
 const credentials=await qqCredentials(cfg,channel.id);if(!credentials)throw new Error('Credentials unavailable');
 try{
  await validateBeforeSend();
  const changed=await db.postgres.query("UPDATE qq_deliveries SET status='sending',updated_at=now() WHERE id=$1 AND status='prepared' RETURNING id",[deliveryId]);if(!changed.length)return;
  const receipt=await transport.send(credentials,event.audience,event.target_id,event.message_id,content,validateBeforeSend);
  await db.postgres.query('UPDATE qq_deliveries SET status=$2,platform_message_id=$3,error_code=$4,updated_at=now() WHERE id=$1',[deliveryId,receipt.status,receipt.messageId??null,receipt.errorCode??null]);
  await db.postgres.query("UPDATE qq_inbox SET status='completed',lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",[id,token]);
 }catch(error){
  await db.postgres.query("UPDATE qq_deliveries SET status=CASE WHEN status='sending' AND NOT $3 THEN 'unknown' ELSE 'failed' END,error_code=$2,updated_at=now() WHERE id=$1 AND status IN ('prepared','sending')",[deliveryId,error instanceof AppError?'permission_or_window_changed':'transport_unavailable',blockedBeforeSend]);
  throw error;
 }
}
export function startQqWorker(database:Db,cfg:AppConfig){
 if(!(database instanceof PgDatabase))return async()=>{};const db=database,transport=new QqTransport();let stopped=false,active:Promise<void>,timer:ReturnType<typeof setTimeout>;
 const tick=async()=>{try{const job=(await db.postgres.query<{id:string;workspace_id:string;actor_id:string;token:string}>('SELECT * FROM knowpilot.claim_qq_event()'))[0];if(job)await asPersistedJobOwner(db,job.actor_id,job.workspace_id,async()=>{
  try{await processQqEvent(db,cfg,job.id,job.token,transport);}catch(error){await db.postgres.query("UPDATE qq_inbox SET status='failed',error_code=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",[job.id,job.token,error instanceof AppError?error.code:'processing_failed']);}
 });}catch{console.warn('QQ 队列暂不可用。');}finally{if(!stopped)timer=setTimeout(()=>{active=tick();},1000).unref();}};
 active=tick();return async()=>{stopped=true;clearTimeout(timer);await active;};
}
