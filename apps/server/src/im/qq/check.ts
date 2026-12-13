import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import type {Client} from 'pg';
import type {AuthUser} from '@knowpilot/shared';
import {Hono} from 'hono';
import type {PgDatabase} from '../../db/pg-database.ts';
import type {AppConfig} from '../../config.ts';
import {asWorkspaceUser,asPersistedJobOwner} from '../../db/application.ts';
import {checkQqGatewayStorage} from './gateway-storage-check.ts';
import {qqWebhook} from './routes.ts';
import {QqTransport,storeQqCredentials} from './credentials.ts';
import {signQqChallenge,verifyQqEvent} from './signature.ts';
import {processQqEvent} from './worker.ts';
import {createDirectory,moveSourceDirectory} from '../../knowledge/directories.ts';
import {stageSourceVersion} from '../../indexing/sources.ts';
import {withWriteTransaction} from '../../db/index.ts';

export async function checkQqWorkflow(db:PgDatabase,owner:Client,config:AppConfig,admin:AuthUser,workspace:string){
 const rawOfficial='Arq0D5A61EgUu4OxUvOp';
 assert.equal(signQqChallenge('DG5g3B4j9X2KOErG','1725442341','Arq0D5A61EgUu4OxUvOp'),'87befc99c42c651b3aac0278e71ada338433ae26fcb24307bdc5ad38c1adc2d01bcfcadc0842edac85e85205028a1132afe09280305f13aa6909ffc2d652c706');
 const signature='87befc99c42c651b3aac0278e71ada338433ae26fcb24307bdc5ad38c1adc2d01bcfcadc0842edac85e85205028a1132afe09280305f13aa6909ffc2d652c706';
 assert.ok(verifyQqEvent('DG5g3B4j9X2KOErG',Buffer.from(rawOfficial),'1725442341',signature,1725442341000));
 assert.ok(!verifyQqEvent('DG5g3B4j9X2KOErG',Buffer.from(rawOfficial+' '),'1725442341',signature,1725442341000));
 const cfg={...config,repoRoot:join(config.repoRoot,'tmp/checks/qq-'+randomUUID())};await mkdir(cfg.repoRoot,{recursive:true});
 const under=<T>(run:()=>Promise<T>)=>asWorkspaceUser(db,admin,workspace,run),channel=randomUUID(),secret='synthetic-qq-secret';
 await storeQqCredentials(cfg,channel,{appId:'12345678',secret});
 await under(()=>db.postgres.query('INSERT INTO qq_channels(id,workspace_id,service_actor_id,app_id,name) VALUES($1,$2,$3,$4,$5)',[channel,workspace,admin.id,'12345678','合成机器人']));
 const app=new Hono();app.onError((error,c)=>c.json({error:error.message},403));app.route('/api/qq',qqWebhook(db,cfg));
 async function event(content:string,type='C2C_MESSAGE_CREATE',suffix=randomUUID(),old=false){const message={op:0,t:type,id:'event-'+suffix,d:{id:'message-'+suffix,content,timestamp:new Date(Date.now()-(old?360000:0)).toISOString(),author:{user_openid:'synthetic-user',member_openid:'synthetic-user'},...(type==='GROUP_AT_MESSAGE_CREATE'?{group_openid:'synthetic-group'}:{})}};const raw=JSON.stringify(message),timestamp=String(Math.floor(Date.now()/1000));const signature=signQqChallenge(secret,timestamp,raw);const response=await app.request('/api/qq/'+channel+'/events',{method:'POST',headers:{'x-bot-appid':'12345678','x-signature-timestamp':timestamp,'x-signature-ed25519':signature},body:raw});assert.equal(response.status,200);return {raw,timestamp,signature};}
 const challenge=randomUUID(),code='AABBCCDDEEFF1122';await under(()=>db.postgres.query("INSERT INTO qq_binding_challenges(id,channel_id,workspace_id,owner_id,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')",[challenge,channel,workspace,admin.id,createHash('sha256').update(code).digest('hex')]));
 const first=await event('/绑定 '+code);await app.request('/api/qq/'+channel+'/events',{method:'POST',headers:{'x-bot-appid':'12345678','x-signature-timestamp':first.timestamp,'x-signature-ed25519':first.signature},body:first.raw});
 assert.equal((await owner.query('SELECT count(*)::integer AS n FROM qq_inbox WHERE channel_id=$1',[channel])).rows[0].n,1);
 assert.equal((await db.postgres.query('SELECT * FROM knowpilot.claim_qq_event()')).length,0,'delivery remains off until explicit activation');
 await under(()=>db.postgres.query('UPDATE qq_channels SET outbound_enabled=true,revision=revision+1 WHERE id=$1',[channel]));
 let sends=0,unknown=false;const transport=new QqTransport(async(url,init)=>{if(String(url).includes('getAppAccessToken'))return Response.json({access_token:'fixture-only',expires_in:7200});sends++;assert.equal(JSON.parse(String(init?.body)).msg_seq,1);if(unknown)throw new Error('injected unknown receipt');return Response.json({id:'fixture-reply-'+sends});});
 async function drain(){const job=(await db.postgres.query<{id:string;token:string}>('SELECT * FROM knowpilot.claim_qq_event()'))[0];assert.ok(job);await under(()=>processQqEvent(db,cfg,job.id,job.token,transport));return job;}
 await drain();await under(()=>db.postgres.query('SELECT knowpilot.confirm_qq_binding($1)',[challenge]));
 const faq=(await under(()=>db.postgres.query<{id:string}>("SELECT id FROM platform_sources s WHERE kind='faq' AND title='合成样品如何保存？' AND knowpilot.source_is_grounded(s.id,s.current_revision)")))[0]!;
 await under(()=>db.postgres.query("INSERT INTO qq_group_scopes(channel_id,workspace_id,group_openid,source_ids,enabled) VALUES($1,$2,'synthetic-group',$3::text[],true)",[channel,workspace,[faq.id]]));
 await event('合成样品怎么保存\n条件：样品已审批','GROUP_AT_MESSAGE_CREATE');await drain();
 const reply=(await owner.query("SELECT answer,status,content FROM qq_deliveries WHERE channel_id=$1 ORDER BY created_at DESC LIMIT 1",[channel])).rows[0];assert.equal(reply.status,'sent');assert.equal(reply.answer.mode,'faq_direct');assert.ok(!reply.content.includes('秘密'));
 await checkQqGatewayStorage(db,owner,cfg,admin,workspace,faq.id);
 const localChannel=randomUUID();
 await storeQqCredentials(cfg,localChannel,{appId:'12345679',secret});
 await under(()=>db.postgres.query(`INSERT INTO qq_channels(id,workspace_id,service_actor_id,app_id,name,transport,outbound_enabled)
  VALUES($1,$2,$3,'12345679','本地单群测试','websocket',true)`,[localChannel,workspace,admin.id]));
 await under(()=>db.postgres.query(`INSERT INTO qq_group_scopes(channel_id,workspace_id,group_openid,source_ids,enabled,transport)
  VALUES($1,$2,'allowed-group',$3::text[],true,'websocket')`,[localChannel,workspace,[faq.id]]));
 const memberQuestion='合成样品怎么保存\n条件：样品已审批';
 const acceptGroup=()=>db.postgres.query("SELECT knowpilot.accept_qq_gateway_event($1,'group-event','group-message','group','unbound-member','allowed-group',$2,now())",[localChannel,memberQuestion]);
 await acceptGroup();
 await acceptGroup();
 const groupJob=(await db.postgres.query<{id:string;workspace_id:string;actor_id:string;token:string}>('SELECT * FROM knowpilot.claim_qq_event()'))[0]!;
 assert.equal(groupJob.actor_id,admin.id);
 await asPersistedJobOwner(db,groupJob.actor_id,groupJob.workspace_id,()=>processQqEvent(db,cfg,groupJob.id,groupJob.token,transport));
 const groupReply=(await owner.query('SELECT owner_id,status,content,answer FROM qq_deliveries WHERE channel_id=$1',[localChannel])).rows;
 assert.equal(groupReply.length,1);
 assert.equal(groupReply[0].owner_id,null);
 assert.equal(groupReply[0].status,'sent');
 assert.equal(groupReply[0].answer.mode,'faq_direct');
 assert.ok(groupReply[0].content.includes(faq.id) || groupReply[0].content.includes('合成样品'));
 assert.doesNotMatch(groupReply[0].content,/请先.*绑定|秘密|workbench\?receipt=/u);
 assert.equal((await db.postgres.query('SELECT * FROM knowpilot.claim_qq_event()')).length,0);
 console.log('PASS: unbound member @ in authorized WebSocket group receives a cited FAQ reply exactly once; anonymous group, no personal receipt or data.');
 unknown=true;await event('合成样品怎么保存\n条件：样品已审批');const uncertain=await drain();assert.equal((await owner.query('SELECT status FROM qq_deliveries WHERE inbox_id=$1',[uncertain.id])).rows[0].status,'unknown');const prior=sends;await under(()=>processQqEvent(db,cfg,uncertain.id,uncertain.token,transport));assert.equal(sends,prior);
 await event('合成样品怎么保存\n条件：样品已审批','C2C_MESSAGE_CREATE',randomUUID(),true);await assert.rejects(drain());assert.equal(sends,prior);
 const before=(await owner.query('SELECT count(*)::integer AS n FROM index_outbox')).rows[0].n;const folder=await under(()=>createDirectory(db,'合成目录',null,'private'));await under(()=>moveSourceDirectory(db,faq.id,folder,1));assert.equal((await owner.query('SELECT count(*)::integer AS n FROM index_outbox')).rows[0].n,before);
 const member={...admin,id:'check-member',username:'check-member',role:'member' as const},docId=randomUUID();
 const memberUnder=<T>(operation:()=>Promise<T>)=>asWorkspaceUser(db,member,workspace,operation);
 const source=await memberUnder(()=>withWriteTransaction(db,async()=>{
  await db.prepare("INSERT INTO documents(id,material,title,content_hash,uploaded_by,status,created_at) VALUES(?,'paper','合成私有资料',?,'check-member','ready',?)").run(docId,'b'.repeat(64),new Date().toISOString());
  return stageSourceVersion(db,{sourceId:docId,kind:'document',title:'合成私有资料',body:'仅向指定审核者开放。',visibility:'private',metadata:{originalHash:'b'.repeat(64)},modelKey:'fixture-only',parts:[{body:'仅向指定审核者开放。',recordKind:'document_chunk',locator:{chunkId:'fixture-part',page:null,sectionPath:[]}}]});
 }));
 await owner.query("UPDATE platform_sources SET state='published',pending_generation=NULL,pending_revision=NULL WHERE id=$1",[docId]);await owner.query("UPDATE index_outbox SET status='superseded' WHERE id=$1",[source.jobId]);
 assert.equal((await under(()=>db.prepare('SELECT id FROM documents WHERE id=?').all(docId))).length,0);
 await assert.rejects(memberUnder(()=>db.postgres.query("SELECT knowpilot.set_document_visibility($1,1,1,'workspace')",[docId])));
 const grant=(await memberUnder(()=>db.postgres.query<{id:string}>('SELECT knowpilot.request_document_review($1,$2,1) AS id',[docId,admin.id])))[0]!.id;
 assert.equal((await under(()=>db.prepare('SELECT id FROM documents WHERE id=?').all(docId))).length,1);
 const count=(await owner.query('SELECT count(*)::integer AS n FROM index_outbox')).rows[0].n;
 await under(()=>db.postgres.query("SELECT knowpilot.set_document_visibility($1,1,1,'workspace')",[docId]));
 await memberUnder(()=>db.postgres.query('SELECT knowpilot.revoke_source_grant($1,1)',[grant]));
 await under(()=>db.postgres.query("SELECT knowpilot.set_document_visibility($1,1,2,'private')",[docId]));
 assert.equal((await under(()=>db.prepare('SELECT id FROM documents WHERE id=?').all(docId))).length,0);
 assert.equal((await owner.query('SELECT count(*)::integer AS n FROM index_outbox')).rows[0].n,count,'ACL changes do not depend on embedding or create a new index');
 console.log('PASS: private upload isolation, explicit reviewer-only grant, member cannot publish workspace, immediate ACL withdrawal without reembedding, grant revocation.');
 console.log('PASS: official QQ Ed25519 vectors, raw-body tamper rejection, durable dedupe, disabled delivery, two-step stable binding, group FAQ direct, fixed msg_seq, unknown-send no replay, expired window, directory move without reindex; real QQ calls 0.');
}
