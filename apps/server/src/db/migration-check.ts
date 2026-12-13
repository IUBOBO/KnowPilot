import assert from 'node:assert/strict';
import {checkKnowledgeSourcePages} from '../knowledge/source-list-check.ts';
import {checkHomeLibrary} from '../me/home-library-check.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client, type ClientConfig } from 'pg';
import { openDb } from './index.ts';
import { importSqlite } from './import-sqlite.ts';
import { applyPlatformUpgrades } from './platform-upgrades.ts';
import { PgDatabase } from './pg-database.ts';
import { findRepoRoot, loadConfig } from '../config.ts';
import { createApp } from '../app.ts';
import { checkMemoryAccess, memoryMarker } from '../research/memory-access-check.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { asWorkspaceUser } from './application.ts';
import { createTopic, admitRun } from '../research/repo.ts';
import { ResearchRuntime } from '../research/runtime.ts';
import { mockResearchModels } from '../research/check-support.ts';
import { registeredPartitionPath } from '../research/partitions.ts';
import { checkIndexWorkflow } from '../indexing/check-support.ts';
import {checkQqWorkflow} from '../im/qq/check.ts';
import {checkHistoryHttp} from '../chat/http-check.ts';

const ownerPath=process.env['KNOWPILOT_PG_TEST_OWNER_FILE'],appPath=process.env['KNOWPILOT_PG_TEST_APP_FILE'];
if(!ownerPath||!appPath)throw new Error('Explicit local PG test credentials are required.');
const root=findRepoRoot(import.meta.dirname),testRoot=join(root,'tmp/checks/pg-migration-'+randomUUID());
await mkdir(testRoot,{recursive:true});
const source=join(testRoot,'source.sqlite');
const {db:sqlite}=openDb(source);
const timestamp='2026-12-05T00:00:00.000Z';
for(const [id,role]of [['check-admin','admin'],['check-member','member']] as const)sqlite.prepare(`INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,'synthetic',?,'active',?,?)`).run(id,id,id,role,timestamp,timestamp);
sqlite.prepare(`INSERT INTO documents(id,material,title,content_hash,uploaded_by,status,created_at) VALUES('check-doc','M-PAPER','合成隔离资料',?,'check-admin','ready',?)`).run('a'.repeat(64),timestamp);
sqlite.prepare(`INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES('check-chunk','check-doc',0,'合成内容','合 成 内 容',2,4,'["合成章节"]')`).run();
sqlite.prepare(`INSERT INTO chunk_embeddings(chunk_id,model,dim,vec,created_at) VALUES('check-chunk','synthetic',4,?,?)`).run(Buffer.from(new Float32Array([1,0,0,0]).buffer),timestamp);
sqlite.prepare(`INSERT INTO research_notes(id,owner_id,title,body,tags_json,created_at,updated_at) VALUES('check-note','check-member','私有合成笔记','仅本人可读','[]',?,?)`).run(timestamp,timestamp);
sqlite.close();
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const before=sha(await readFile(source));
const ownerConfig=JSON.parse(await readFile(ownerPath,'utf8')) as ClientConfig;
const appConfig=JSON.parse(await readFile(appPath,'utf8')) as ClientConfig;
const database='knowpilot_migration_test_'+randomUUID().replaceAll('-','');
if(!/^knowpilot_migration_test_[a-f0-9]{32}$/.test(database))throw new Error('Invalid isolated database identifier');
const control=new Client(ownerConfig);await control.connect();await control.query(`CREATE DATABASE ${database}`);
let pg:PgDatabase|undefined;
const schema=new Client({...ownerConfig,database});await schema.connect();
try {
  const options={source,owner:{...ownerConfig,database},backupRoot:join(testRoot,'backups'),workspaceId:'check-lab',workspaceName:'合成甲组'};
  await assert.rejects(importSqlite({...options,beforeCommit:async()=>{throw new Error('injected pre-commit crash');}}),/injected/);
  assert.equal((await schema.query("SELECT to_regclass('public.documents') AS name")).rows[0].name,null);
  assert.equal((await schema.query('SELECT count(*)::integer AS n FROM users')).rows[0].n,0);
  const imported=await importSqlite(options);assert.equal(imported.status,'imported');assert.equal(imported.checks.length,113);
  assert.equal((await importSqlite(options)).status,'already_imported');
  assert.equal(sha(await readFile(source)),before);
  await schema.query('BEGIN');await applyPlatformUpgrades(schema);await schema.query(`GRANT CONNECT ON DATABASE ${database} TO knowpilot_app;
   GRANT USAGE ON SCHEMA public,knowpilot TO knowpilot_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app;
   GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO knowpilot_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app;`);await schema.query('COMMIT');
  pg=new PgDatabase({...appConfig,database});
  const admin={id:'check-admin',username:'check-admin',displayName:'合成管理员',role:'admin' as const,groupId:null};
  const member={...admin,id:'check-member',username:'check-member',role:'member' as const};
  assert.equal((await asWorkspaceUser(pg,admin,'check-lab',()=>pg!.postgres.query('SELECT id FROM research_notes'))).length,0);
  assert.equal((await asWorkspaceUser(pg,member,'check-lab',()=>pg!.postgres.query('SELECT id FROM research_notes'))).length,1);
  const cookies=new Map<string,string>();
  for(const user of [admin,member])cookies.set(user.id,SESSION_COOKIE+'='+(await createSession(pg,{userId:user.id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:'synthetic'})).token);
  const contexts: string[] = [];
  const models = mockResearchModels({
    onCall: context => { contexts.push(JSON.stringify(context)); },
    toolCall: context => ({ name: 'submit_answer', arguments: {
      answer: JSON.stringify(context).includes(memoryMarker) ? memoryMarker : '未找到可用条件',
      quotes: [], evidence_gaps: [], limits: [], confidence_notes: [], conflicts: [],
    } }),
  });
  const app=await createApp({db:pg,config:{...loadConfig(),repoRoot:root,dbPath:join(testRoot,'test-anchor.sqlite'),deepseekApiKey:'fixture-no-network'},models,schemaVersion:61,startedAt:Date.now()});
  const request=(path:string,who=admin.id,workspace='check-lab',method='GET',body?:unknown)=>app.request(path,{method,
   headers:{cookie:cookies.get(who)??'','x-knowpilot-workspace':workspace,'x-knowpilot-protocol':'2','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal((await request('/api/v2/workspaces','')).status,401);
  const initial=await(await request('/api/v2/workspaces')).json() as {workspaces:unknown[]};assert.equal(initial.workspaces.length,1);
  const created=await request('/api/v2/workspaces',admin.id,'check-lab','POST',{name:'合成乙组'});assert.equal(created.status,201);
  const beta=(await created.json() as {workspaceId:string}).workspaceId;
  const alphaDocs=await(await request('/api/v1/documents')).json() as {items:unknown[]};assert.equal(alphaDocs.items.length,1);
  const betaDocs=await(await request('/api/v1/documents',admin.id,beta)).json() as {items:unknown[]};assert.equal(betaDocs.items.length,0);
  await checkIndexWorkflow(pg,schema,{...loadConfig(),deepseekApiKey:'fixture-no-network'},admin,'check-lab',beta);
  await checkQqWorkflow(pg,schema,{...loadConfig(),deepseekApiKey:'fixture-no-network'},admin,'check-lab');
  for(const path of ['/api/v1/admin/usage','/api/v1/admin/traces'])assert.equal((await request(path)).status,200);
  await asWorkspaceUser(pg,admin,'check-lab',async()=>{
    const config={...loadConfig(),dbPath:join(testRoot,'stable-anchor.sqlite'),deepseekApiKey:'fixture-no-network'};
    const topic=await createTopic(pg!,admin.id,'合成持久主题');
    const {run}=await admitRun(pg!,admin,topic.id,'synthetic-request','仅检查执行路径');
    let physicalCalls=0;
    const runtime=new ResearchRuntime({db:pg!,config,models:mockResearchModels({onCall:()=>{physicalCalls++;}})});
    await Promise.all([runtime.execute(admin.id,run.id),runtime.execute(admin.id,run.id)]);
    assert.equal(physicalCalls,1);
    const original=await registeredPartitionPath(pg!,config,admin.id,topic.id);
    assert.equal(await registeredPartitionPath(pg!,{...config,dbPath:join(testRoot,'changed-business-anchor.sqlite')},admin.id,topic.id),original);
    assert.equal((await pg!.postgres.query('SELECT id FROM research_memories WHERE owner_id=$1',[admin.id])).length,1);
    await runtime.shutdown();
  });
  assert.equal((await request('/api/v1/documents',member.id,beta)).status,404);
  await checkHistoryHttp(pg,admin,beta,request);
  await checkMemoryAccess(pg,admin,member,'check-lab',beta,request,contexts);
  await checkKnowledgeSourcePages(schema,'check-lab',beta,admin.id,(path,asPeer)=>request(path,asPeer?member.id:admin.id));
  await checkHomeLibrary(schema,'check-lab',admin.id,asPeer=>request('/api/v1/me/overview?view=home',asPeer?member.id:admin.id));
  assert.equal((await request('/api/v2/workspaces/check-lab/members',member.id,'check-lab','POST',{username:'check-admin',role:'admin'})).status,403);
  const suspend=await request('/api/v2/workspaces/check-lab/members/check-member',admin.id,'check-lab','PATCH',{role:'member',status:'suspended',expectedRevision:1});assert.equal(suspend.status,200);
  assert.equal((await request('/api/v1/documents',member.id)).status,404);
  const lastAdmin=await request('/api/v2/workspaces/check-lab/members/check-admin',admin.id,'check-lab','PATCH',{role:'member',status:'active',expectedRevision:1});assert.equal(lastAdmin.status,409);
  await schema.query("UPDATE workspace_memberships SET role='admin',status='active',revision=revision+1 WHERE user_id='check-member' AND workspace_id='check-lab'");
  assert.equal((await request('/api/v1/users',member.id)).status,403);
  assert.equal((await request('/api/v1/system-config',member.id)).status,403);
  const added=await request('/api/v1/users',admin.id,'check-lab','POST',{username:'synthetic-new',password:'fixture-only-password-12345',role:'member'});assert.equal(added.status,201);
  const newUser=(await added.json() as {user:{id:string}}).user;
  assert.equal((await schema.query("SELECT role FROM workspace_memberships WHERE workspace_id='check-lab' AND user_id=$1",[newUser.id])).rows[0]?.role,'member');
  await schema.query("UPDATE workspace_memberships SET role='member',revision=revision+1 WHERE workspace_id='check-lab' AND user_id='check-admin'");
  assert.equal((await request('/api/v1/users',admin.id)).status,200);
  assert.equal((await request('/api/v1/system-config',admin.id)).status,200);
  const report={status:'PASS',tables:113,checks:['failed import rolls back','retry and replay','value hashes / binary / NULL / UTC','original SQLite unchanged','private-note RLS','workspace HTTP creation/list','cross-group candidate reads','member suspension','last-admin protection'],externalModelCalls:0};
  await writeFile(join(testRoot,'result.json'),JSON.stringify(report,null,2));console.log(report);
} finally {
  await pg?.close();await schema.end();
  // Only the unique synthetic database created above is removed; source/backup evidence stays in tmp.
  await control.query(`DROP DATABASE ${database}`);await control.end();
}
