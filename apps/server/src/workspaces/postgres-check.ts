import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import type { AuthUser } from '@knowpilot/shared';
import { Postgres } from '../db/postgres.ts';
import { migratePlatform } from '../db/platform-migrate.ts';
import { resolveWorkspaceContext } from './context.ts';
import { PgWorkspaceAccessStore } from './postgres-store.ts';

const ownerPath = process.env['KNOWPILOT_PG_TEST_OWNER_FILE'];
const appPath = process.env['KNOWPILOT_PG_TEST_APP_FILE'];
if (!ownerPath || !appPath) throw new Error('Specify the isolated PG test credentials; production credentials are never inferred.');
const ownerConfig = JSON.parse(await readFile(ownerPath,'utf8')) as Record<string, unknown>;
const appConfig = JSON.parse(await readFile(appPath,'utf8')) as Record<string, unknown>;
const database = 'knowpilot_platform_test';
const admin = new Client(ownerConfig);
await admin.connect();
if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1',[database])).rowCount) {
  await admin.query(`CREATE DATABASE ${database}`);
}
await admin.end();
const owner = new Client({...ownerConfig,database});
await owner.connect();
await migratePlatform(owner);
await owner.query(`GRANT CONNECT ON DATABASE ${database} TO knowpilot_app;
 GRANT USAGE ON SCHEMA public,knowpilot TO knowpilot_app;
 GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app;`);
await owner.query(`INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at)
 VALUES('test-a','test-a','甲组','not-a-password','admin','active','2026-12-05','2026-12-05'),
 ('test-b','test-b','乙组','not-a-password','admin','active','2026-12-05','2026-12-05'),
 ('test-a2','test-a2','甲组成员','not-a-password','member','active','2026-12-05','2026-12-05') ON CONFLICT DO NOTHING;
 INSERT INTO workspaces(id,name) VALUES('test-wa','同名实验室'),('test-wb','同名实验室') ON CONFLICT DO NOTHING;
 INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES('test-wa','test-a','admin'),('test-wb','test-b','admin'),('test-wa','test-a2','member')
 ON CONFLICT(workspace_id,user_id) DO UPDATE SET status='active';
 INSERT INTO legacy_workspace_mapping VALUES('test-a','test-wa'),('test-b','test-wb') ON CONFLICT DO NOTHING;
 INSERT INTO platform_sources(id,workspace_id,kind,owner_id,visibility,state,title) VALUES
 ('test-sa','test-wa','document','test-a','workspace','published','同名资料'),
 ('test-sb','test-wb','document','test-b','workspace','published','同名资料'),
 ('test-private','test-wa','document','test-a','private','draft','私有草稿') ON CONFLICT DO NOTHING;
 INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id) VALUES('test-share','test-wa','test-sa','test-wb')
 ON CONFLICT(id) DO UPDATE SET revoked_at=now();
 UPDATE resource_grants SET revoked_at=now() WHERE id='test-share';`);
const db = new Postgres({...appConfig,database,max:2});
const store = new PgWorkspaceAccessStore(db);
const user = (id:string):AuthUser => ({id,username:id,displayName:id,role:'admin',groupId:null});
const context = (id:string,workspaceId?:string) => db.withSession(user(id),async ()=>(resolveWorkspaceContext(user(id),workspaceId?{workspaceId}:{},store)));
try {
  const role = (await db.query<{rolsuper:boolean;rolbypassrls:boolean; owns:boolean}>(`SELECT r.rolsuper,r.rolbypassrls,
   EXISTS(SELECT 1 FROM pg_class c WHERE c.relowner=r.oid AND c.relname='platform_sources') AS owns FROM pg_roles r WHERE rolname=current_user`))[0]!;
  assert.equal(role.rolsuper,false); assert.equal(role.rolbypassrls,false); assert.equal(role.owns,false);
  assert.deepEqual(await db.query('SELECT id FROM platform_sources'),[]);
  await assert.rejects(db.query("INSERT INTO platform_sources(id,workspace_id,kind,owner_id,title) VALUES('test-forged','test-wa','document','test-a','x')"));
  const a=await context('test-a'), b=await context('test-b'), a2=await context('test-a2','test-wa');
  await assert.rejects(context('test-a','test-wb'));
  await Promise.all(Array.from({length:30},async (_,i)=>{
    const ctx=i%2?a:b;
    return db.withIdentity(ctx,async()=>{
      const rows=await db.query<{id:string}>('SELECT id FROM platform_sources ORDER BY id');
      assert.deepEqual(rows.map(r=>r.id),i%2?['test-private','test-sa']:['test-sb']);
    });
  }));
  assert.deepEqual(await db.query('SELECT id FROM platform_sources'),[]);
  assert.deepEqual(await db.withIdentity(a2,()=>db.query<{id:string}>('SELECT id FROM platform_sources')), [{id:'test-sa'}]);
  await owner.query("UPDATE resource_grants SET revoked_at=NULL WHERE id='test-share'");
  assert.equal((await db.withIdentity(b,()=>db.query("SELECT id FROM platform_sources WHERE id='test-sa'"))).length,1);
  await owner.query("UPDATE resource_grants SET revoked_at=now() WHERE id='test-share'");
  assert.equal((await db.withIdentity(b,()=>db.query("SELECT id FROM platform_sources WHERE id='test-sa'"))).length,0);
  await assert.rejects(db.withIdentity(a,()=>db.transaction(async()=>{
    await db.query("UPDATE platform_sources SET title='rolled back' WHERE id='test-sa'");
    await db.transaction(async()=>{await db.query("UPDATE platform_sources SET title='nested' WHERE id='test-sa'");});
    throw new Error('injected failure');
  })));
  assert.equal((await db.withIdentity(a,()=>db.query<{title:string}>("SELECT title FROM platform_sources WHERE id='test-sa'")))[0]?.title,'同名资料');
  await owner.query("UPDATE workspace_memberships SET status='suspended',revision=revision+1 WHERE user_id='test-a' AND workspace_id='test-wa'");
  assert.deepEqual(await db.withIdentity(a,()=>db.query('SELECT id FROM platform_sources')),[]);
  await assert.rejects(context('test-a'));
  console.log('PASS: non-owner RLS, missing context, 30 interleaved pooled requests, private drafts, cross-group grant/revoke, nested rollback, suspended membership.');
} finally {
  await owner.query("UPDATE workspace_memberships SET status='active' WHERE user_id='test-a' AND workspace_id='test-wa'");
  await db.close(); await owner.end();
}
