import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Hono} from 'hono';
import {type AuthUser, AppError} from '@knowpilot/shared';
import type {Client} from 'pg';
import type {AppConfig} from '../../config.ts';
import {asWorkspaceUser} from '../../db/application.ts';
import type {PgDatabase} from '../../db/pg-database.ts';
import {qqManagement} from './routes.ts';

export async function checkQqGatewayStorage(db:PgDatabase, owner:Client, cfg:AppConfig, admin:AuthUser, workspace:string, documentId:string) {
  const app=new Hono<{Variables:{user:AuthUser|null}}>();
  app.use('*',async(c,next)=>{ c.set('user',admin); await next(); });
  app.onError(error=>new Response(error.message,{status:error instanceof AppError?error.httpStatus:500}));
  app.route('/api',qqManagement(db,cfg));
  const request=(path:string,method='GET',body?:unknown)=>asWorkspaceUser(db,admin,workspace,async()=>
    app.request('/api/qq/'+path,{method,headers:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}));
  const created=await request('channels','POST',{name:'合成测试群',appId:'10077001',secret:'synthetic-only-secret'});
  assert.equal(created.status,201);
  const {id,transport}=await created.json() as {id:string;transport:string};
  assert.equal(transport,'websocket');
  const directory=async()=>(await db.postgres.query('SELECT * FROM knowpilot.qq_gateway_channels()')).some(c=>c.id===id);
  assert.equal(await directory(),false);
  const path='channels/'+id;
  const config=(revision:number,enabled:boolean,transport='websocket')=>({
    expectedRevision:revision,enabled:true,outboundEnabled:enabled,publicUrl:null,urlsApproved:false,transport,
  });
  assert.equal((await request(path,'PATCH',config(1,false))).status,200);
  assert.equal(await directory(),true);
  assert.equal((await db.postgres.query('SELECT * FROM knowpilot.qq_ingress_channel($1)',[id])).length,0);
  const accept=async(group:string,key:string=randomUUID(),aud='group')=>(await db.postgres.query<{id:string|null}>(
    'SELECT knowpilot.accept_qq_gateway_event($1,$2,$2,$3,$4,$5,$6,clock_timestamp()) AS id',
    [id,key,aud,'synthetic-unbound',group,'仅测试群权限']))[0]!.id;
  assert.equal(await accept('group-alpha','private','private'),null);
  assert.equal(await accept('group-alpha'),null);
  assert.equal(await accept('group-beta'),null);
  const state=await (await request('channels')).json() as {canManage:boolean;candidates:{channelId:string;groupOpenId:string}[]};
  assert.equal(state.canManage,true);
  assert.deepEqual(state.candidates.filter(c=>c.channelId===id).map(c=>c.groupOpenId).sort(),['group-alpha','group-beta']);
  const member={...admin,id:'check-member',username:'check-member',role:'member' as const};
  assert.equal((await asWorkspaceUser(db,member,workspace,()=>db.postgres.query('SELECT * FROM qq_group_candidates'))).length,0);
  assert.equal((await owner.query('SELECT 1 FROM qq_inbox WHERE channel_id=$1',[id])).rowCount,0);
  const group=(groupOpenId:string,enabled=true,expectedRevision=0)=>({groupOpenId,sourceIds:[documentId],enabled,expectedRevision});
  const groups=['group-alpha','group-beta'];
  assert.equal((await request(path+'/groups','PUT',{...group(groups[0]!),sourceIds:[]})).status,400);
  const [first,second]=await Promise.all(groups.map(g=>request(path+'/groups','PUT',group(g))));
  assert.deepEqual([first!.status,second!.status].sort(),[200,409]);
  const permitted=first!.status===200?groups[0]!:groups[1]!;
  assert.equal(await accept(permitted),null,'disabled outbound does not enqueue old questions');
  assert.equal((await request(path,'PATCH',config(2,true))).status,200);
  assert.equal(await accept('other-group'),null);
  const message=await accept(permitted,'duplicate');
  assert.ok(message);
  assert.equal(await accept(permitted,'duplicate'),null);
  const inbox=(await owner.query('SELECT owner_id,transport,target_id FROM qq_inbox WHERE id=$1',[message])).rows[0];
  assert.deepEqual(inbox,{owner_id:null,transport:'websocket',target_id:permitted});
  // This fixture tests storage only. The worker is exercised separately with an injected transport.
  await owner.query("UPDATE qq_inbox SET status='completed' WHERE id=$1",[message]);
  assert.equal((await request(path,'PATCH',config(3,false,'webhook'))).status,200);
  assert.equal(await directory(),false);
  assert.equal(await accept(permitted),null);
  assert.equal((await request(path,'PATCH',config(4,false))).status,409,'enabling direct group access requires explicit approval');
  assert.equal((await request(path+'/groups','PUT',group(permitted,false,1))).status,200);
  assert.equal((await request(path,'PATCH',config(4,false))).status,200);
  console.log('PASS: QQ gateway mode migration, scoped discovery, concurrent single-group approval, unbound member intake, disabled delivery and replay.');
}
