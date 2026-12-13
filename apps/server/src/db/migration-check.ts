import {checkQuestionWatches} from '../chat/question-watch-check.ts';
import {PERMISSIONS, type MeResponse, type UploadDocumentResponse} from '@knowpilot/shared';
import {checkMaterialReviews} from '../me/material-reviews-check.ts';
import {checkSubmissionChange} from '../submissions/change-preview-check.ts';
import {LEGACY_TABLES} from './legacy-postgres-schema.ts';
import {RETIRED_COLLABORATION_TABLES} from './retired-tables.ts';
import assert from 'node:assert/strict';
import {checkDistinctFiles} from '../knowledge/distinct-file-check.ts';
import {uploadDocument} from '../documents/upload.ts';
import {checkLibraryPermissions} from '../knowledge/library-permissions-check.ts';
import {checkKnowledgeSourcePages} from '../knowledge/source-list-check.ts';
import {checkSavedMethodAccess} from '../knowledge/saved-method-access-check.ts';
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
sqlite.prepare(`INSERT INTO personal_todos(id,owner_id,title,created_at) VALUES('imported-todo','check-admin','待核对方法',?)`).run(timestamp);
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
  const retired=new Set<string>(RETIRED_COLLABORATION_TABLES);
  const imported=await importSqlite(options);assert.equal(imported.status,'imported');assert.deepEqual(imported.checks.map(check=>check.table),[...LEGACY_TABLES.filter(table=>!retired.has(table.name)).map(table=>table.name),'personal_todos']);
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
  const app=await createApp({db:pg,config:{...loadConfig(),repoRoot:root,uploadDir:join(testRoot,'uploads'),dbPath:join(testRoot,'test-anchor.sqlite'),deepseekApiKey:'fixture-no-network'},models,schemaVersion:61,startedAt:Date.now()});
  const request=(path:string,who=admin.id,workspace='check-lab',method='GET',body?:unknown)=>app.request(path,{method,
   headers:{cookie:cookies.get(who)??'','x-knowpilot-workspace':workspace,'x-knowpilot-protocol':'2','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal((await request('/api/v2/workspaces','')).status,401);
  const initial=await(await request('/api/v2/workspaces')).json() as {workspaces:unknown[]};assert.equal(initial.workspaces.length,1);
  assert.equal((await request('/api/v2/workspaces',admin.id,'check-lab','POST',{name:'合成乙组'})).status,404);
  const beta='legacy-library';
  await schema.query("INSERT INTO workspaces(id,name) VALUES ($1,'历史资料库')",[beta]);
  await schema.query("INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES ($1,$2,'admin')",[beta,admin.id]);
  const alphaDocs=await(await request('/api/v1/documents')).json() as {items:unknown[]};assert.equal(alphaDocs.items.length,1);
  assert.equal((await request('/api/v1/documents',admin.id,beta)).status,404);
  await checkIndexWorkflow(pg,schema,{...loadConfig(),deepseekApiKey:'fixture-no-network'},admin,'check-lab',beta,member);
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
    assert.equal((await pg!.postgres.query('SELECT id FROM research_memories WHERE owner_id=$1 AND topic_id=$2',[admin.id,topic.id])).length,1);
    await runtime.shutdown();
  });
  assert.equal((await request('/api/v1/documents',member.id,beta)).status,404);
  await checkHistoryHttp(pg,admin,beta,request);
  await checkMemoryAccess(pg,admin,member,'check-lab',beta,request,contexts);
  await checkKnowledgeSourcePages(schema,'check-lab',beta,admin.id,(path,asPeer)=>request(path,asPeer?member.id:admin.id));
  for(const path of ['/api/v1/meetings','/api/v1/growth','/api/v1/research-history','/api/v2/proposals','/api/v2/faq-imports/preview','/api/v2/submission-templates'])
    assert.equal((await request(path)).status,410);
  const methodUrl='/api/v2/sources/check-doc/methods';
  const methodForm={title:'读取合成摘录',steps:'核对出处与版本',quote:'合成内容',revision:1};
  const saved=await Promise.all([request(methodUrl,admin.id,'check-lab','POST',methodForm),request(methodUrl,admin.id,'check-lab','POST',methodForm)]);
  assert.deepEqual(saved.map(r=>r.status),[201,201]);
  const [first,second]=await Promise.all(saved.map(async r=>await r.json() as {sourceId:string}));
  assert.equal(first!.sourceId,second!.sourceId);
  const privateMethod='/api/v2/sources/'+first!.sourceId;
  assert.equal((await request(privateMethod,member.id)).status,404);
  const original=await request(privateMethod+'/original?revision=1');
  assert.equal(original.status,200);assert.ok((await original.text()).includes(methodForm.steps));
  for(const change of [{revision:2},{quote:'并非原文'}])
    assert.equal((await request(methodUrl,admin.id,'check-lab','POST',{...methodForm,...change})).status,409);
  await checkSavedMethodAccess(pg,schema,admin,member,'check-lab',request);
  const draftText='独立合成草稿，尚未开始解析。',form=new FormData();
  form.set('file',new File([draftText],'fixture.txt',{type:'text/plain'}));form.set('material','sop');form.set('consentConfirmed','true');
  const upload=await app.request('/api/v1/documents',{method:'POST',headers:{cookie:cookies.get(member.id)!,'x-knowpilot-workspace':'check-lab'},body:form});
  assert.equal(upload.status,201);
  const draft=(await upload.json() as {document:{id:string}}).document.id;
  assert.equal((await schema.query('SELECT 1 FROM source_versions WHERE source_id=$1',[draft])).rowCount,0);
  const draftFile='/api/v1/documents/'+draft+'/file',unparsed=await request(draftFile,member.id);
  assert.equal(unparsed.status,200);assert.equal(await unparsed.text(),draftText);
  assert.equal((await request(draftFile,admin.id)).status,404);
  await checkSubmissionChange(pg,admin,member,'check-lab',request);
  await checkHomeLibrary(schema,'check-lab',admin.id,asPeer=>request('/api/v1/me/overview?view=home',asPeer?member.id:admin.id));
  await checkDistinctFiles(pg,schema,admin,member,'check-lab');
  await checkMaterialReviews(schema,request,admin.id,member.id,beta);
  // The watch replay measures an empty starting catalog. Pin its isolated fixture
  // as the installation default before issuing requests, then restore the imported catalog.
  const watchLibrary=randomUUID();
  await schema.query("INSERT INTO workspaces(id,name) VALUES($1,'待答验收资料库')",[watchLibrary]);
  await schema.query("UPDATE workspaces SET is_default=false WHERE is_default");
  try {
    await schema.query("UPDATE workspaces SET is_default=true WHERE id=$1",[watchLibrary]);
    const replay=await checkQuestionWatches(pg,schema,request,admin.id,member.id,watchLibrary,beta);
    await writeFile(join(testRoot,'question-watch-replay.json'),JSON.stringify(replay,null,2));
  } finally {
    await schema.query("UPDATE workspaces SET is_default=false WHERE id=$1",[watchLibrary]);
    await schema.query("UPDATE workspaces SET is_default=true WHERE id='check-lab'");
  }
  const fixtureBytes='同一份上传原件，用于检验并发、改名和权限。';
  async function sendFile(name:string,bytes:string,user=member.id,workspace='check-lab') {
    const body=new FormData();
    body.set('file',new File([bytes],name));body.set('material','sop');body.set('consentConfirmed','true');
    const res=await app.request('/api/v1/documents',{method:'POST',headers:{cookie:cookies.get(user)!,'x-knowpilot-workspace':workspace},body});
    assert.ok(res.status===200||res.status===201,await res.clone().text());
    return {status:res.status,...await res.json() as UploadDocumentResponse};
  }
  const simultaneous=await Promise.all(['原版.txt','副本 A.txt','副本 B.txt','原版.txt'].map(name=>sendFile(name,fixtureBytes)));
  assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,200,200,201]);
  assert.equal(new Set(simultaneous.map(r=>r.document.id)).size,1);
  assert.equal(new Set(simultaneous.map(r=>r.job.jobId)).size,1);
  const kept=simultaneous[0]!;
  const sameName=await sendFile(kept.document.fileName!,fixtureBytes+'修订');
  assert.equal(sameName.status,201);assert.notEqual(sameName.document.id,kept.document.id);
  await schema.query(`WITH shared AS (
    INSERT INTO platform_sources(id,workspace_id,owner_id,title,kind,state,visibility)
    VALUES ($1,'check-lab',$2,'共享原件','document','published','workspace') RETURNING id,current_revision,owner_id)
    INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
    SELECT id,current_revision,$3,$4,owner_id FROM shared`,[kept.document.id,member.id,kept.document.contentHash,fixtureBytes]);
  assert.equal((await request('/api/v1/documents/'+kept.document.id+'/file',admin.id)).status,200);
  const otherOwner=await sendFile('本人原件.txt',fixtureBytes,admin.id);
  const otherLab=await asWorkspaceUser(pg,admin,beta,()=>uploadDocument(pg!,{...loadConfig(),uploadDir:join(testRoot,'uploads')},{
    file:new File([fixtureBytes],'原版.txt'),material:'sop',uploadedBy:admin.id,consentConfirmedBy:admin.id,
  }));
  assert.equal(otherOwner.status,201);assert.equal(otherLab.duplicated,false);
  assert.equal(new Set([kept.document.id,otherOwner.document.id,otherLab.documentId]).size,3);
  assert.equal((await sendFile('同组改名.txt',fixtureBytes)).document.id,kept.document.id);
  assert.equal((await request('/api/v1/documents/'+otherOwner.document.id+'/file',member.id)).status,404);
  await schema.query("UPDATE platform_sources SET state='deleted' WHERE id=$1",[kept.document.id]);
  assert.equal((await sendFile('重新入库.txt',fixtureBytes)).status,201);
  console.log('PASS: parallel renamed uploads share one document and one job, different bytes and ownership are isolated, retired documents do not capture new uploads.');
  const mentorId='dev5-mentor';
  await schema.query(`INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at)
    VALUES($1,$1,'合成导师','synthetic','mentor','active',$2,$2)`,[mentorId,timestamp]);
  await schema.query("INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES('check-lab',$1,'mentor')",[mentorId]);
  cookies.set(mentorId,SESSION_COOKIE+'='+(await createSession(pg,{userId:mentorId,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:'synthetic'})).token);
  await checkLibraryPermissions(schema,request,'check-lab',beta,member.id,mentorId,admin.id);
  for (const actor of [member.id,admin.id]) {
    assert.equal((await request('/api/v2/workspaces/check-lab/members',actor)).status,404);
    assert.equal((await request('/api/v2/workspaces/check-lab/members',actor,'check-lab','POST',{username:admin.username,role:'admin'})).status,404);
  }
  await schema.query("UPDATE workspace_memberships SET status='suspended',revision=revision+1 WHERE workspace_id='check-lab' AND user_id=$1",[member.id]);
  assert.equal((await request('/api/v1/documents',member.id)).status,404);
  await schema.query("UPDATE workspace_memberships SET role='admin',status='active',revision=revision+1 WHERE user_id='check-member' AND workspace_id='check-lab'");
  const studentSession=await (await request('/api/v1/auth/me',member.id)).json() as MeResponse;
  assert.equal(studentSession.user.role,'member');
  assert.ok(!studentSession.permissions.includes('material.manage'));
  assert.equal((await request('/api/v1/users',member.id)).status,403);
  assert.equal((await request('/api/v1/system-config',member.id)).status,403);
  const added=await request('/api/v1/users',admin.id,'check-lab','POST',{username:'synthetic-new',password:'fixture-only-password-12345',role:'member'});assert.equal(added.status,201);
  const newUser=(await added.json() as {user:{id:string}}).user;
  assert.equal((await schema.query("SELECT role FROM workspace_memberships WHERE workspace_id='check-lab' AND user_id=$1",[newUser.id])).rows[0]?.role,'member');
  await schema.query("UPDATE workspace_memberships SET role='member',revision=revision+1 WHERE workspace_id='check-lab' AND user_id='check-admin'");
  assert.equal((await request('/api/v1/users',admin.id)).status,200);
  assert.equal((await request('/api/v1/system-config',admin.id)).status,200);
  const effective=await (await request('/api/v1/auth/me',admin.id)).json() as MeResponse;
  assert.equal(effective.user.role,'admin');
  assert.deepEqual(new Set(effective.permissions),new Set(PERMISSIONS));
  assert.equal((await request('/api/v1/knowledge/review',admin.id)).status,200);
  assert.equal((await request('/api/v1/admin/traces',admin.id)).status,200);
  assert.equal((await request('/api/v1/documents/'+kept.document.id+'/file',admin.id)).status,404);
  const reviewers=await asWorkspaceUser(pg,member,'check-lab',()=>pg!.postgres.query(
    'SELECT user_id FROM knowpilot.knowledge_reviewers() WHERE user_id=$1',[admin.id]));
  assert.equal(reviewers.length,1);
  assert.deepEqual(await (await request('/api/v1/auth/me',admin.id,'unjoined-workspace')).json(),effective);
  assert.equal((await request('/api/v2/sources',admin.id,'unjoined-workspace')).status,404);
  await schema.query("UPDATE workspace_memberships SET status='suspended' WHERE user_id=$1 AND workspace_id='check-lab'",[admin.id]);
  assert.equal((await request('/api/v1/auth/me',admin.id)).status,404);
  const report={status:'PASS',tables:imported.checks.length,checks:['failed import rolls back','retry and replay','value hashes / binary / NULL / UTC','original SQLite unchanged','material reviews and objection lifecycle, workspace and owner isolation','home library document order and visibility','private-note RLS','single library discovery and retired management URLs','cross-group candidate reads','member suspension','platform roles override historical membership roles','retired API and schema','method quote, private original and safe retries','confirmed submission changes','QQ group and direct messages'],externalModelCalls:0};
  await writeFile(join(testRoot,'result.json'),JSON.stringify(report,null,2));console.log(report);
} finally {
  await pg?.close();await schema.end();
  // Only the unique synthetic database created above is removed; source/backup evidence stays in tmp.
  await control.query(`DROP DATABASE ${database}`);await control.end();
}
