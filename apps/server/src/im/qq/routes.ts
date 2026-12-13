import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {Hono} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import {AppError,isPersonalHistoryQuestion,type AuthUser} from '@knowpilot/shared';
import {privateHistoryAnswer} from './private-history.ts';
import {PgDatabase} from '../../db/pg-database.ts';
import type {Db} from '../../db/index.ts';
import type {AppConfig} from '../../config.ts';
import {knowledgeJson} from '../../knowledge/routes-v2.ts';
import {qqCredentials,storeQqCredentials} from './credentials.ts';
import {getQqGatewayStatus} from './gateway.ts';
import {signQqChallenge,verifyQqEvent} from './signature.ts';
import {currentUser} from '../../research/sources.ts';
import {readSourceRef} from '../../retrieval/unified.ts';
import type {KnowledgeAnswer} from '@knowpilot/shared';
type Env={Variables:{user:AuthUser|null}};
type QqTransportMode = 'webhook'|'websocket';
function transportMode(value:unknown):QqTransportMode {
 if(value!=='websocket'&&value!=='webhook')throw new AppError('invalid_argument','请选择 WebSocket 或 Webhook。');
 return value;
}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const identifier=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}(?![\s\S])/.test(s);
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw new AppError('invalid_argument','QQ 请求结构无效。');return value as Record<string,unknown>;}

export function qqWebhook(db:Db,cfg:AppConfig){
 const app=new Hono();app.use('*',bodyLimit({maxSize:256*1024,onError:()=>new Response('Payload too large',{status:413})}));
 app.post('/:channelId/events',async c=>{
  if(!(db instanceof PgDatabase))throw new AppError('upstream_unavailable','渠道尚未启用。');
  const channel=(await db.postgres.query<{id:string;app_id:string;enabled:boolean}>('SELECT * FROM knowpilot.qq_ingress_channel($1)',[c.req.param('channelId')]))[0];
  if(!channel?.enabled||c.req.header('x-bot-appid')!==channel.app_id)throw new AppError('permission_denied','渠道不可用。');
  const credentials=await qqCredentials(cfg,channel.id);if(!credentials||credentials.appId!==channel.app_id)throw new AppError('upstream_unavailable','渠道凭据尚未配置。');
  const raw=new Uint8Array(await c.req.arrayBuffer());let body:Record<string,unknown>;
  try{body=object(JSON.parse(Buffer.from(raw).toString('utf8')));}catch{throw new AppError('invalid_argument','回调不是有效 JSON。');}
  const data=object(body['d']);
  if(body['op']===13){
   if(typeof data['event_ts']!=='string'||!/^\d{10}(?![\s\S])/.test(data['event_ts'])||Math.abs(Date.now()-Number(data['event_ts'])*1000)>300000||typeof data['plain_token']!=='string'||!/^[A-Za-z0-9_-]{8,256}(?![\s\S])/.test(data['plain_token']))throw new AppError('invalid_argument','地址验证参数无效。');
   return c.json({plain_token:data['plain_token'],signature:signQqChallenge(credentials.secret,data['event_ts'],data['plain_token'])});
  }
  if(!verifyQqEvent(credentials.secret,raw,c.req.header('x-signature-timestamp')??'',c.req.header('x-signature-ed25519')??''))throw new AppError('permission_denied','回调验签失败。');
  if(body['op']!==0||body['t']!=='C2C_MESSAGE_CREATE'&&body['t']!=='GROUP_AT_MESSAGE_CREATE')return c.json({op:12});
  const audience=body['t']==='C2C_MESSAGE_CREATE'?'private':'group',author=object(data['author']);const sender=audience==='private'?author['user_openid']:author['member_openid'],target=audience==='private'?sender:data['group_openid'];
  if(!identifier(sender)||!identifier(target)||typeof data['id']!=='string'||data['id'].length<1||data['id'].length>512||typeof data['content']!=='string'||data['content'].length>4000||typeof data['timestamp']!=='string'||!Number.isFinite(Date.parse(data['timestamp'])))throw new AppError('invalid_argument','消息字段无效。');
  const event=typeof body['id']==='string'?body['id']:data['id'];if(event.length>512)throw new AppError('invalid_argument','事件标识过长。');
  await db.postgres.query('SELECT knowpilot.accept_qq_event($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)',[channel.id,event,data['id'],audience,sender,target,data['content'],data['timestamp']]);
  return c.json({op:12});
 });return app;
}

export function qqManagement(db:Db,cfg:AppConfig){
 const app=new Hono<Env>();const pg=()=>{if(!(db instanceof PgDatabase))throw new AppError('upstream_unavailable','QQ 渠道需要 PostgreSQL。');return db;};
 app.use('*',async(c,next)=>{if(!c.get('user'))throw new AppError('unauthenticated','请先登录。');await next();});
 const admin=()=>{if(pg().postgres.identity()?.role!=='admin')throw new AppError('permission_denied','仅组内管理员可配置机器人。');};
 app.get('/qq/channels',async c=>{
  const channels=await pg().postgres.query<{id:string;transport:QqTransportMode}>(`SELECT id,name,transport,app_id AS "appId",enabled,outbound_enabled AS "outboundEnabled",public_url AS "publicUrl",urls_approved AS "urlsApproved",revision FROM qq_channels ORDER BY created_at`);
  const bindings=await pg().postgres.query('SELECT channel_id AS "channelId",right(platform_id,6) AS "platformSuffix",active,revision FROM qq_bindings');
  const challenges=await pg().postgres.query('SELECT id,channel_id AS "channelId",right(candidate_id,6) AS "candidateSuffix",expires_at AS "expiresAt",consumed_at AS "consumedAt" FROM qq_binding_challenges WHERE consumed_at IS NULL AND expires_at>now()');
  const groups=await pg().postgres.query('SELECT channel_id AS "channelId",group_openid AS "groupOpenId",source_ids AS "sourceIds",enabled,revision FROM qq_group_scopes');
  const canManage=pg().postgres.identity()?.role==='admin';
  const candidates=canManage?await pg().postgres.query(`SELECT g.channel_id AS "channelId",g.group_openid AS "groupOpenId",g.last_seen_at AS "lastSeenAt"
    FROM qq_group_candidates g JOIN qq_channels c ON c.id=g.channel_id
    WHERE c.transport='websocket' ORDER BY g.last_seen_at DESC`):[];
  return c.json({version:2,canManage,channels:channels.map(channel=>({...channel,
    gatewayStatus:channel.transport==='websocket'?getQqGatewayStatus(channel.id):null})),bindings,challenges,groups,candidates});
 });
 app.post('/qq/channels',async c=>{
  admin();const input=object(await knowledgeJson(c));if(typeof input['name']!=='string'||!input['name'].trim()||input['name'].length>100||typeof input['appId']!=='string'||!/^\d{5,32}(?![\s\S])/.test(input['appId'])||typeof input['secret']!=='string'||input['secret'].length<8||input['secret'].length>256)throw new AppError('invalid_argument','请填写渠道名、官方 AppID 和 AppSecret。');
  const transport=transportMode(input['transport']===undefined?'websocket':input['transport']);
  const id=randomUUID(),who=pg().postgres.identity()!;
  const name=input['name'].trim(),credentials={appId:input['appId'],secret:input['secret']};
  await pg().postgres.transaction(async client=>{
   const result=await client.query(`INSERT INTO qq_channels(id,workspace_id,service_actor_id,app_id,name,transport,enabled)
     VALUES($1,$2,$3,$4,$5,$6,false) ON CONFLICT(app_id) DO NOTHING RETURNING id`,[id,who.workspaceId,who.userId,credentials.appId,name,transport]);
   if(!result.rowCount)throw new AppError('invalid_argument','该 AppID 已配置，请编辑已有渠道。',{httpStatus:409});
   await storeQqCredentials(cfg,id,credentials);
  });
  return c.json({version:2,id,transport,webhook:transport==='webhook'?'/api/qq/'+id+'/events':null},201);
 });
 app.patch('/qq/channels/:id',async c=>{
  admin();const b=object(await knowledgeJson(c));if(!Number.isInteger(b['expectedRevision'])||typeof b['enabled']!=='boolean'||typeof b['outboundEnabled']!=='boolean'||typeof b['urlsApproved']!=='boolean'||b['publicUrl']!==null&&typeof b['publicUrl']!=='string')throw new AppError('invalid_argument','渠道配置无效。');
  if(b['publicUrl']){const url=new URL(String(b['publicUrl']));if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new AppError('invalid_argument','站内地址需要 HTTPS 根地址。');}
  const requested=b['transport']===undefined?undefined:transportMode(b['transport']);
  const channelId=c.req.param('id');
  await pg().postgres.transaction(async client=>{
   const channel=(await client.query<{transport:QqTransportMode}>('SELECT transport FROM qq_channels WHERE id=$1 AND revision=$2 FOR UPDATE',[channelId,b['expectedRevision']])).rows[0];
   if(!channel)throw new AppError('invalid_argument','渠道配置已变化，请刷新。',{httpStatus:409});
   const transport=requested??channel.transport;
   if(transport==='websocket'&&channel.transport==='webhook'){
    const active=await client.query('SELECT 1 FROM qq_group_scopes WHERE channel_id=$1 AND enabled LIMIT 1',[channelId]);
    if(active.rowCount)throw new AppError('invalid_argument','请先停用此渠道的旧群授权，切换后再授权一个群内成员可直接提问的群。',{httpStatus:409});
   }
   await client.query(`UPDATE qq_channels SET enabled=$2,outbound_enabled=$3,public_url=$4,urls_approved=$5,transport=$6,revision=revision+1 WHERE id=$1`,
    [channelId,b['enabled'],b['outboundEnabled'],b['publicUrl'],b['urlsApproved'],transport]);
  });
  return c.json({version:2,updated:true});
 });
 app.put('/qq/channels/:id/groups',async c=>{
  admin();const b=object(await knowledgeJson(c));if(!identifier(b['groupOpenId'])||!Array.isArray(b['sourceIds'])||b['sourceIds'].length>100||b['sourceIds'].some(id=>typeof id!=='string')||typeof b['enabled']!=='boolean'||!Number.isInteger(b['expectedRevision'])||Number(b['expectedRevision'])<0)throw new AppError('invalid_argument','群范围参数无效。');
  const channelId=c.req.param('id'),groupId=b['groupOpenId'],sourceIds=b['sourceIds'],enabled=b['enabled'];
  const workspaceId=pg().postgres.identity()!.workspaceId;
  await pg().postgres.transaction(async client=>{
   const channel=(await client.query<{transport:QqTransportMode}>('SELECT transport FROM qq_channels WHERE id=$1 FOR UPDATE',[channelId])).rows[0];
   if(!channel)throw new AppError('not_found','渠道不存在。');
   if(enabled&&!sourceIds.length)throw new AppError('invalid_argument','请至少选择一份可向本群公开的文档。');
   if(channel.transport==='websocket'&&enabled){
    const active=await client.query('SELECT 1 FROM qq_group_scopes WHERE channel_id=$1 AND enabled AND group_openid<>$2 LIMIT 1',[channelId,groupId]);
    if(active.rowCount)throw new AppError('invalid_argument','此渠道已有启用的群。请先停用原群，再授权新群。',{httpStatus:409});
   }
   const sources=await client.query("SELECT id FROM platform_sources WHERE kind='document' AND id=ANY($1::text[]) AND knowpilot.source_group_readable(id) AND knowpilot.source_is_grounded(id,current_revision)",[sourceIds]);
   if(sources.rowCount!==new Set(sourceIds).size&&enabled)throw new AppError('permission_denied','请选择已可检索且对整个课题组共享的文档。');
   // An administrator must be able to disable a group after a published source is withdrawn.
   const allowed=enabled?sourceIds:sources.rows.map(row=>row.id);
   const rows=b['expectedRevision']===0
    ?await client.query(`INSERT INTO qq_group_scopes(channel_id,workspace_id,group_openid,source_ids,enabled,transport)
       VALUES($1,$2,$3,$4::text[],$5,$6) ON CONFLICT DO NOTHING RETURNING revision`,[channelId,workspaceId,groupId,allowed,enabled,channel.transport])
    :await client.query(`UPDATE qq_group_scopes SET source_ids=$4::text[],enabled=$5,revision=revision+1
       WHERE channel_id=$1 AND workspace_id=$2 AND group_openid=$3 AND revision=$6 RETURNING revision`,[channelId,workspaceId,groupId,allowed,enabled,b['expectedRevision']]);
   if(!rows.rowCount)throw new AppError('invalid_argument','群配置已变化，请刷新。',{httpStatus:409});
  });
  return c.json({version:2,updated:true});
 });
 app.post('/qq/channels/:id/bind-challenge',async c=>{
  const id=randomUUID(),code=randomBytes(8).toString('hex').toUpperCase(),who=pg().postgres.identity()!;
  if(!(await pg().postgres.query("SELECT id FROM qq_channels WHERE id=$1 AND enabled AND transport='webhook'",[c.req.param('id')])).length)throw new AppError('not_found','渠道不可用。');
  await pg().postgres.query(`INSERT INTO qq_binding_challenges(id,channel_id,workspace_id,owner_id,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')`,[id,c.req.param('id'),who.workspaceId,who.userId,hash(code)]);return c.json({version:2,id,code,command:'/绑定 '+code,expiresInMinutes:10});
 });
 app.post('/qq/bindings/confirm',async c=>{const b=object(await knowledgeJson(c));if(typeof b['challengeId']!=='string'||b['confirmed']!==true)throw new AppError('invalid_argument','请确认此 QQ 身份及私聊投递权限。');await pg().postgres.query('SELECT knowpilot.confirm_qq_binding($1)',[b['challengeId']]);return c.json({version:2,confirmed:true});});
 app.post('/qq/channels/:id/unbind',async c=>{await pg().postgres.query('UPDATE qq_bindings SET active=false,revision=revision+1 WHERE channel_id=$1',[c.req.param('id')]);return c.json({version:2,unbound:true});});
 app.get('/qq/deliveries',async c=>c.json({version:2,deliveries:await pg().postgres.query('SELECT id,status,error_code AS "errorCode",created_at AS "createdAt",updated_at AS "updatedAt" FROM qq_deliveries ORDER BY created_at DESC LIMIT 100')}));
 app.get('/qq/receipts/:id',async c=>{
  const db=pg();
  const receipt=(await db.postgres.query<{answer:KnowledgeAnswer;status:string;audience:string;owner_id:string|null;binding_current:boolean;group_sources:string[]|null;content:string;occurred_at:string;channel_id:string;sender_id:string;binding_revision:number|null}>(`
   SELECT d.answer,d.status,i.audience,d.owner_id,i.content,i.occurred_at,i.channel_id,i.sender_id,d.binding_revision,
    EXISTS(SELECT 1 FROM qq_bindings b WHERE b.channel_id=d.channel_id AND b.platform_id=i.sender_id
     AND b.owner_id=d.owner_id AND b.active AND b.revision=d.binding_revision) AS binding_current,
    (SELECT s.source_ids FROM qq_group_scopes s WHERE s.channel_id=d.channel_id AND s.group_openid=i.target_id AND s.enabled) AS group_sources
   FROM qq_deliveries d JOIN qq_inbox i ON i.id=d.inbox_id WHERE d.id=$1`,[c.req.param('id')]))[0];
  const unavailable=()=>new AppError('not_found','回执不存在或不可访问，请在原课题组中查询。');
  if(!receipt)throw unavailable();
  if(receipt.audience==='private'&&isPersonalHistoryQuestion(receipt.content)){
    if(!receipt.binding_current||receipt.binding_revision===null||receipt.owner_id!==db.postgres.identity()?.userId)throw unavailable();
    const viewer=await currentUser(db,receipt.owner_id);
    return c.json({version:2,status:receipt.status,answer:await privateHistoryAnswer(db,viewer,receipt.content,receipt.occurred_at,receipt.channel_id,receipt.sender_id,receipt.binding_revision)});
  }
  if(receipt.audience==='private'&&receipt.answer.citations.length&&!receipt.binding_current)throw unavailable();
  const viewer=receipt.audience==='private'&&receipt.owner_id?await currentUser(db,receipt.owner_id):undefined;
  for(const item of receipt.answer.citations){
   if(receipt.audience==='group'){
    if(!receipt.group_sources?.includes(item.source.sourceId))throw unavailable();
    const readable=(await db.postgres.query<{ok:boolean}>('SELECT knowpilot.source_group_readable($1) AS ok',[item.source.sourceId]))[0];
    if(!readable?.ok)throw unavailable();
   }
   await readSourceRef(db,item.source,true,viewer);
  }
  return c.json({version:2,answer:receipt.answer,status:receipt.status});
 });
 return app;
}
