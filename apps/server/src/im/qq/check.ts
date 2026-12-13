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
import {qqWebhook,qqManagement} from './routes.ts';
import {QqTransport,storeQqCredentials} from './credentials.ts';
import {signQqChallenge,verifyQqEvent} from './signature.ts';
import {processQqEvent} from './worker.ts';
import {createDirectory,moveSourceDirectory} from '../../knowledge/directories.ts';
import {stageSourceVersion} from '../../indexing/sources.ts';
import {KnowledgeVectorIndex} from '../../indexing/qdrant.ts';
import {createSubmission} from '../../submissions/repo.ts';
import {IndexWorker} from '../../indexing/worker.ts';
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
 async function event(content:string,type='C2C_MESSAGE_CREATE',suffix=randomUUID(),old=false,sender='synthetic-user'){const message={op:0,t:type,id:'event-'+suffix,d:{id:'message-'+suffix,content,timestamp:new Date(Date.now()-(old?360000:0)).toISOString(),author:{user_openid:sender,member_openid:sender},...(type==='GROUP_AT_MESSAGE_CREATE'?{group_openid:'synthetic-group'}:{})}};const raw=JSON.stringify(message),timestamp=String(Math.floor(Date.now()/1000));const signature=signQqChallenge(secret,timestamp,raw);const response=await app.request('/api/qq/'+channel+'/events',{method:'POST',headers:{'x-bot-appid':'12345678','x-signature-timestamp':timestamp,'x-signature-ed25519':signature},body:raw});assert.equal(response.status,200);return {raw,timestamp,signature};}
 const challenge=randomUUID(),code='AABBCCDDEEFF1122';await under(()=>db.postgres.query("INSERT INTO qq_binding_challenges(id,channel_id,workspace_id,owner_id,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')",[challenge,channel,workspace,admin.id,createHash('sha256').update(code).digest('hex')]));
 const first=await event('/绑定 '+code);await app.request('/api/qq/'+channel+'/events',{method:'POST',headers:{'x-bot-appid':'12345678','x-signature-timestamp':first.timestamp,'x-signature-ed25519':first.signature},body:first.raw});
 assert.equal((await owner.query('SELECT count(*)::integer AS n FROM qq_inbox WHERE channel_id=$1',[channel])).rows[0].n,1);
 assert.equal((await db.postgres.query('SELECT * FROM knowpilot.claim_qq_event()')).length,0,'delivery remains off until explicit activation');
 await under(()=>db.postgres.query('UPDATE qq_channels SET outbound_enabled=true,revision=revision+1 WHERE id=$1',[channel]));
 let sends=0,unknown=false;const transport=new QqTransport(async(url,init)=>{if(String(url).includes('getAppAccessToken'))return Response.json({access_token:'fixture-only',expires_in:7200});sends++;assert.equal(JSON.parse(String(init?.body)).msg_seq,1);if(unknown)throw new Error('injected unknown receipt');return Response.json({id:'fixture-reply-'+sends});});
 const vectors=new KnowledgeVectorIndex(process.env['KNOWPILOT_TEST_QDRANT_URL']??'http://127.0.0.1:16333',{key:'synthetic-qq-v1',dimensions:4},'qq_check_'+randomUUID().replaceAll('-','').slice(0,12));
 const retrieval={vectors,embedQuery:async()=>new Float32Array([1,0,0,0]),profile:'legacy' as const};
 const worker=new IndexWorker(db,cfg,{vectors});
 const title='合成样品保存指南',body='合成样品必须在低温环境保存。',documentId=randomUUID();
 const indexed=await under(async()=>{
  await db.prepare("INSERT INTO documents(id,material,title,content_hash,uploaded_by,status,created_at) VALUES(?,'paper',?,?,?,'ready',?)").run(documentId,title,'f'.repeat(64),admin.id,new Date().toISOString());
  return stageSourceVersion(db,{sourceId:documentId,kind:'document',title,body,visibility:'workspace',metadata:{originalHash:'f'.repeat(64)},modelKey:vectors.model.key,
   parts:[{id:'qq-fixture-chunk',body,recordKind:'document_chunk',locator:{chunkId:'qq-fixture-chunk',page:2,sectionPath:[]},vector:new Float32Array([1,0,0,0]),vectorModel:vectors.model.key}]});
 });
 const indexJob=await worker.claim();assert.equal(indexJob?.job_id,indexed.jobId);
 try{
 assert.equal(await worker.process(indexJob!),'activated');
 async function drain(){const job=(await db.postgres.query<{id:string;token:string;actor_id:string;workspace_id:string}>('SELECT * FROM knowpilot.claim_qq_event()'))[0];assert.ok(job);await asPersistedJobOwner(db,job.actor_id,job.workspace_id,()=>processQqEvent(db,cfg,job.id,job.token,transport,retrieval));return job;}
 await drain();await under(()=>db.postgres.query('SELECT knowpilot.confirm_qq_binding($1)',[challenge]));
 await under(()=>db.postgres.query("INSERT INTO qq_group_scopes(channel_id,workspace_id,group_openid,source_ids,enabled) VALUES($1,$2,'synthetic-group',$3::text[],true)",[channel,workspace,[documentId]]));
 await event('合成样品如何保存？','GROUP_AT_MESSAGE_CREATE',randomUUID(),false,'unbound-member');await drain();
 const reply=(await owner.query("SELECT answer,status,content,owner_id FROM qq_deliveries WHERE channel_id=$1 ORDER BY created_at DESC LIMIT 1",[channel])).rows[0];
 assert.equal(reply.status,'sent');assert.equal(reply.owner_id,null);assert.equal(reply.answer.citations[0].source.sourceId,documentId);
 assert.match(reply.content,/低温环境.*第2页/u);assert.doesNotMatch(reply.content,/请先.*绑定|秘密|receipt=/u);
 await checkQqGatewayStorage(db,owner,cfg,admin,workspace,documentId);
 const localChannel=randomUUID();
 await storeQqCredentials(cfg,localChannel,{appId:'12345679',secret});
 await under(()=>db.postgres.query(`INSERT INTO qq_channels(id,workspace_id,service_actor_id,app_id,name,transport,outbound_enabled)
  VALUES($1,$2,$3,'12345679','本地单群测试','websocket',true)`,[localChannel,workspace,admin.id]));
 await under(()=>db.postgres.query(`INSERT INTO qq_group_scopes(channel_id,workspace_id,group_openid,source_ids,enabled,transport)
  VALUES($1,$2,'allowed-group',$3::text[],true,'websocket')`,[localChannel,workspace,[documentId]]));
 const memberQuestion='合成样品如何保存？';
 const acceptGroup=()=>db.postgres.query("SELECT knowpilot.accept_qq_gateway_event($1,'group-event','group-message','group','unbound-member','allowed-group',$2,now())",[localChannel,memberQuestion]);
 await acceptGroup();
 await acceptGroup();
 const groupJob=(await db.postgres.query<{id:string;workspace_id:string;actor_id:string;token:string}>('SELECT * FROM knowpilot.claim_qq_event()'))[0]!;
 assert.equal(groupJob.actor_id,admin.id);
 await asPersistedJobOwner(db,groupJob.actor_id,groupJob.workspace_id,()=>processQqEvent(db,cfg,groupJob.id,groupJob.token,transport,retrieval));
 const groupReply=(await owner.query('SELECT owner_id,status,content,answer FROM qq_deliveries WHERE channel_id=$1',[localChannel])).rows;
 assert.equal(groupReply.length,1);
 assert.equal(groupReply[0].owner_id,null);
 assert.equal(groupReply[0].status,'sent');
 assert.equal(groupReply[0].answer.citations[0].source.kind,'document');
 assert.ok(groupReply[0].content.includes(documentId) || groupReply[0].content.includes('合成样品'));
 assert.doesNotMatch(groupReply[0].content,/请先.*绑定|秘密|workbench\?receipt=/u);
 assert.equal((await db.postgres.query('SELECT * FROM knowpilot.claim_qq_event()')).length,0);
 console.log('PASS: unbound member @ in authorized WebSocket group receives a cited document reply exactly once; anonymous group, no personal receipt or data.');
 await event(memberQuestion,'GROUP_AT_MESSAGE_CREATE',randomUUID(),false,'unbound-member');
 const revokingJob=(await db.postgres.query<{id:string;workspace_id:string;actor_id:string;token:string}>('SELECT * FROM knowpilot.claim_qq_event()'))[0]!;
 const revokingTransport=new QqTransport(async url=>{
  assert.ok(String(url).includes('getAppAccessToken'),'revocation must precede the outbound message');
  await owner.query('UPDATE qq_group_scopes SET enabled=false,revision=revision+1 WHERE channel_id=$1',[channel]);
  return Response.json({access_token:'fixture-token',expires_in:7200});
 });
 await assert.rejects(asPersistedJobOwner(db,revokingJob.actor_id,workspace,()=>processQqEvent(db,cfg,revokingJob.id,revokingJob.token,revokingTransport,retrieval)),/群范围已变化/u);
 assert.equal((await owner.query('SELECT status FROM qq_deliveries WHERE inbox_id=$1',[revokingJob.id])).rows[0].status,'failed');
 await owner.query('UPDATE qq_group_scopes SET enabled=true,revision=revision+1 WHERE channel_id=$1',[channel]);
 const manuscript=await under(()=>createSubmission(db,{title:'合成特有稿件',status:'under_review',journalName:undefined,journalField:undefined,submittedAt:'2026-01-01',notes:null,userId:admin.id},new Date().toISOString()));
 const privateQuery='《合成特有稿件》的投稿状态？';
 const privateAnswer=async(question:string)=>{
  await event(question);const job=await drain();
  return (await owner.query('SELECT id,answer,content FROM qq_deliveries WHERE inbox_id=$1',[job.id])).rows[0];
 };
 const original=await privateAnswer(privateQuery);
 assert.equal(original.answer.citations[0].source.sourceId,manuscript.id);assert.match(original.content,/外审/u);
 const followup=await privateAnswer('追问：目前到哪一步？');
 assert.equal(followup.answer.citations[0].source.sourceId,manuscript.id);
 const recentHistory=await privateAnswer('我今天问过哪些稿件问题？');
 assert.match(recentHistory.answer.text,/合成特有稿件/u);
 await event('我今天问过哪些稿件问题？','GROUP_AT_MESSAGE_CREATE',randomUUID(),false,'synthetic-user');
 const historyInGroup=await drain();
 const privateHint=(await owner.query('SELECT content FROM qq_deliveries WHERE inbox_id=$1',[historyInGroup.id])).rows[0].content;
 assert.match(privateHint,/私聊/u);assert.doesNotMatch(privateHint,/合成特有稿件/u);
 await event('当前稿件状态？','GROUP_AT_MESSAGE_CREATE',randomUUID(),false,'synthetic-user');
 const groupLedger=await drain();
 const sanitized=(await owner.query('SELECT answer,content,owner_id FROM qq_deliveries WHERE inbox_id=$1',[groupLedger.id])).rows[0];
 assert.equal(sanitized.owner_id,null);assert.doesNotMatch(sanitized.content,/合成特有稿件|外审/u);
 const management=new Hono<{Variables:{user:AuthUser|null}}>();
 management.use('*',async(c,next)=>{c.set('user',admin);await next();});management.onError((error,c)=>c.json({error:error.message},403));management.route('/qq-api',qqManagement(db,cfg));
 const receipt=()=>under(async()=>management.request('/qq-api/qq/receipts/'+original.id));
 assert.equal((await receipt()).status,200);
 await under(()=>db.postgres.query("UPDATE qq_bindings SET active=false,revision=revision+1 WHERE channel_id=$1",[channel]));
 assert.equal((await receipt()).status,403);
 assert.equal((await under(async()=>management.request('/qq-api/qq/receipts/'+recentHistory.id))).status,403);
 const unbound=await privateAnswer(privateQuery);assert.equal(unbound.answer.citations.length,0);assert.match(unbound.content,/绑定/u);
 await under(()=>db.postgres.query("UPDATE qq_bindings SET active=true,revision=revision+1 WHERE channel_id=$1",[channel]));
 assert.equal((await receipt()).status,403);
 const other=await privateAnswer('追问：目前到哪一步？');assert.ok(other.answer.citations.every((c:{source:{kind:string}})=>c.source.kind!=='record'));
 console.log('PASS: bound private ledger answer and same-identity follow-up, group scope isolation, unbound private guidance and revoked receipts.');
 unknown=true;await event(memberQuestion);const uncertain=await drain();assert.equal((await owner.query('SELECT status FROM qq_deliveries WHERE inbox_id=$1',[uncertain.id])).rows[0].status,'unknown');const prior=sends;await under(()=>processQqEvent(db,cfg,uncertain.id,uncertain.token,transport));assert.equal(sends,prior);
 await event(memberQuestion,'C2C_MESSAGE_CREATE',randomUUID(),true);await assert.rejects(drain());assert.equal(sends,prior);
 const before=(await owner.query('SELECT count(*)::integer AS n FROM index_outbox')).rows[0].n;const folder=await under(()=>createDirectory(db,'合成目录',null,'private'));await under(()=>moveSourceDirectory(db,documentId,folder,1));assert.equal((await owner.query('SELECT count(*)::integer AS n FROM index_outbox')).rows[0].n,before);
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
 console.log('PASS: official QQ Ed25519 vectors, raw-body tamper rejection, durable dedupe, disabled delivery, two-step stable binding, unbound Webhook and WebSocket group document answers, fixed msg_seq, unknown-send no replay, expired window, directory move without reindex; real QQ calls 0.');
 }finally{if((await vectors.client.collectionExists(vectors.collection(workspace))).exists)await vectors.client.deleteCollection(vectors.collection(workspace));}
}
