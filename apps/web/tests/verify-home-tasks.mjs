import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {serve} from '@hono/node-server';
import {Client} from 'pg';
import {preview} from 'vite';
import {createApp} from '../../server/src/app.ts';
import {createSession, SESSION_COOKIE} from '../../server/src/auth/session.ts';
import {applyLegacyBehavior} from '../../server/src/db/legacy-migrate.ts';
import {LEGACY_POSTGRES_SCHEMA} from '../../server/src/db/legacy-postgres-schema.ts';
import {PgDatabase} from '../../server/src/db/pg-database.ts';
import {migratePlatform} from '../../server/src/db/platform-migrate.ts';
import {applyPlatformUpgrades} from '../../server/src/db/platform-upgrades.ts';
import {checkWorkspaceRoles} from './fixtures/workspace-roles.mjs';
import {fixtureDeps} from './fixtures/server-deps.mjs';

const {chromium} = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const owner = JSON.parse(await readFile(process.env.KNOWPILOT_PG_TEST_OWNER_FILE, 'utf8'));
const appRole = JSON.parse(await readFile(process.env.KNOWPILOT_PG_TEST_APP_FILE, 'utf8'));
const database = 'kp_home_tasks_' + randomUUID().replaceAll('-', '');
const control = new Client(owner);
const schema = new Client({...owner, database});
const db = new PgDatabase({...appRole, database});
const root = await mkdtemp(join(tmpdir(), 'kp-home-tasks-'));
const shots = resolve(process.env.KP_UI_ARTIFACTS ?? root);
await mkdir(shots, {recursive:true});
const roles = {member:'学生', mentor:'导师', admin:'管理员'};
let api, web, browser;
await control.connect();
await control.query('CREATE DATABASE ' + database);
try {
  await schema.connect();
  await migratePlatform(schema);
  await schema.query(LEGACY_POSTGRES_SCHEMA);
  await applyLegacyBehavior(schema);
  await schema.query("INSERT INTO workspaces(id,name) VALUES ('lab','资料库'),('other','旧资料库')");
  await applyPlatformUpgrades(schema);
  await schema.query(`GRANT USAGE ON SCHEMA public,knowpilot TO knowpilot_app;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app;
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO knowpilot_app;`);
  for (const [role, label] of Object.entries(roles)) {
    await schema.query(`INSERT INTO users(id,username,display_name,password_hash,role,status,created_at,updated_at)
      VALUES ($1,$1,$2,'fixture',$1,'active',now(),now())`, [role, label+'验收账号']);
    await schema.query("INSERT INTO workspace_memberships(workspace_id,user_id,role) VALUES ('lab',$1,$1)",[role]);
    await schema.query("INSERT INTO legacy_workspace_mapping VALUES ($1,'lab')",[role]);
    await schema.query(`INSERT INTO platform_jobs(id,workspace_id,owner_id,kind,idempotency_key,input_hash,input,status)
      VALUES ($1,'lab',$2,'answer',$1,repeat('b',64),'{}','running')`, ['job-'+role, role]);
  }
  await schema.query('BEGIN');
  const docs = [
    ['lab','shared','admin','workspace','论文阅读方法'],
    ['lab','private','mentor','private','导师的实验记录'],
    ['lab','granted','admin','private','单独授权阅读指南'],
    ['other','excluded','admin','workspace','旧库隔离资料'],
  ];
  for (const [ws,id,author,visibility,title] of docs) {
    await schema.query(`INSERT INTO platform_sources(id,workspace_id,owner_id,kind,state,visibility,title)
      VALUES ($1,$2,$3,'document','published',$4,$5)`, [id,ws,author,visibility,title]);
    await schema.query(`INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
      VALUES ($1,1,repeat('a',64),$2,$3)`, [id,title+'正文',author]);
  }
  await schema.query(`INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id,grantee_user_id)
    VALUES ('grant','lab','granted','lab','member');
    UPDATE platform_sources SET pending_generation='generation' WHERE id='shared';
    INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,status,error_code)
      VALUES ('index-job','lab','shared',1,'generation','upsert','failed','index_failed');
    INSERT INTO patents(id,workspace_id,name,created_by,created_at,updated_at,deleted_at)
      VALUES ('patent','lab','实验测量装置','admin',now(),now(),now());
    INSERT INTO ledger_deletions(id,workspace_id,kind,record_id,title,deleted_at,deleted_by,deleted_by_name)
      VALUES ('deleted','lab','patent','patent','实验测量装置',now(),'admin','管理员验收账号'),
      ('other-deleted','other','patent','other-patent','旧库台账删除',now(),'admin','管理员验收账号')`);
  await schema.query('COMMIT');
  const app = await createApp({...fixtureDeps(db, root), startedAt:Date.now(), schemaVersion:61});
  api = serve({hostname:'127.0.0.1',port:0,fetch:app.fetch});
  if (!api.listening) await once(api,'listening');
  web = await preview({configFile:false,root:resolve('apps/web'),build:{outDir:resolve(process.env.KP_UI_DIST ?? 'apps/web/dist')},preview:{host:'127.0.0.1',port:0,
    proxy:{'/api':'http://127.0.0.1:'+api.address().port}}});
  const origin = 'http://127.0.0.1:'+web.httpServer.address().port;
  browser = await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});
  for (const role of Object.keys(roles)) {
    const context = await browser.newContext({baseURL:origin, viewport:{width:1366,height:900}, reducedMotion:'reduce'});
    const {token} = await createSession(db,{userId:role,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:'fixture'});
    await context.addCookies([{name:SESSION_COOKIE,value:token,url:origin,httpOnly:true}]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const requests = [], errors = [];
    page.on('request', req => requests.push(new URL(req.url()).pathname));
    page.on('pageerror', err => errors.push(err.message));
    await page.goto('/');
    const feed = page.getByRole('region',{name:'最近消息',exact:true});
    await feed.getByRole('link',{name:/论文阅读方法/}).waitFor();
    assert.equal(await feed.getByText('单独授权阅读指南',{exact:true}).count(),role==='mentor'?0:1);
    assert.equal(await feed.count(),1);
    assert.equal(await page.getByRole('button',{name:'最近消息'}).count(),0);
    assert.equal(await page.getByRole('link',{name:'任务中心',exact:true}).count(),1);
    assert.equal(await feed.getByText('论文阅读方法',{exact:true}).count(),1);
    assert.equal(await feed.getByText('导师的实验记录',{exact:true}).count(),role==='mentor'?1:0);
    assert.equal(await feed.getByText('旧库隔离资料',{exact:true}).count(),0);
    assert.equal(await feed.getByText('旧库台账删除',{exact:true}).count(),0);
    const controls = {headers:{'x-knowpilot-protocol':'2'}};
    const restore = feed.getByRole('button',{name:'恢复「实验测量装置」'});
    if (role==='member') {
      assert.equal(await feed.getByText('台账删除记录',{exact:true}).count(),0);
      assert.ok(!requests.includes('/api/v1/ledger-deletions'));
      assert.equal((await page.request.get('/api/v1/ledger-deletions',controls)).status(),403);
    } else {
      await feed.getByText(/实验测量装置/).waitFor();
    }
    assert.equal(await restore.count(), role==='admin'?1:0);
    await page.screenshot({path:join(shots,'home-'+role+'.png')});
    if (role==='admin') {
      await restore.click();
      await feed.getByText('已恢复',{exact:true}).waitFor();
      assert.equal((await schema.query("SELECT deleted_at FROM patents WHERE id='patent'")).rows[0].deleted_at,null);
    } else assert.equal((await page.request.post('/api/v1/ledger-deletions/deleted/restore',{...controls,data:{}})).status(),403);
    // Advance the idle home beyond the old 15s polling interval.
    await page.clock.install();
    await page.clock.fastForward(18000);
    assert.ok(!requests.some(p=>['/api/v2/index-jobs','/api/v2/knowledge-jobs','/api/v1/document-ingest-jobs'].includes(p)));
    await feed.getByRole('link',{name:/论文阅读方法/}).click();
    await page.waitForURL('**/library?read=shared');
    await page.goBack();
    await page.getByRole('link',{name:'任务中心',exact:true}).click();
    await page.getByText('暂无文档后台任务。').waitFor();
    assert.ok(!requests.includes('/api/v2/index-jobs'));
    await page.getByRole('button',{name:'检索索引'}).click();
    await page.getByRole('cell',{name:'失败',exact:true}).waitFor();
    const indexJob = await (await page.request.get('/api/v2/index-jobs?source=shared',controls)).json();
    assert.equal(indexJob.jobs.length,1);
    assert.equal(indexJob.jobs[0].canRetry,role!=='member');
    assert.equal(await page.getByRole('button',{name:'重试',exact:true}).count(),role==='member'?0:1);
    if (role === 'member') {
      const denied = await page.request.post('/api/v2/index-jobs/index-job/retry',{...controls,data:{}});
      assert.equal(denied.status(),409);
    } else {
      await page.getByRole('button',{name:'重试',exact:true}).click();
      await page.getByRole('cell',{name:'排队中',exact:true}).waitFor();
      await schema.query("UPDATE index_outbox SET status='failed',error_code='index_failed' WHERE id='index-job'");
    }
    await page.getByRole('button',{name:'模型生成'}).click();
    await page.getByRole('link',{name:'查看进度'}).click();
    await page.waitForURL('**/workbench?job=job-'+role);
    await page.getByRole('link',{name:'在任务中心查看'}).click();
    await page.waitForURL('**/tasks?job=job-'+role);
    await page.getByRole('link',{name:'查看最近的生成任务'}).waitFor();
    await page.getByRole('button',{name:'取消',exact:true}).click();
    await page.getByText('正在取消',{exact:true}).waitFor();
    if (role==='admin') await page.screenshot({path:join(shots,'task-generation.png')});
    await page.goBack();
    await page.waitForURL('**/workbench?job=job-'+role);
    assert.equal((await page.request.get('/api/v2/knowledge-jobs/job-'+(role==='admin'?'member':'admin'),controls)).status(),404);
    await page.goto('/library');
    await page.getByRole('button',{name:'导入资料',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'上传文档'});
    const filename=roles[role]+'上传记录.txt';
    await dialog.locator('input[type=file]').setInputFiles({name:filename,mimeType:'text/plain',buffer:Buffer.from(filename)});
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button',{name:'加入上传队列'}).click();
    await page.getByText(filename+'：已接收上传。',{exact:true}).waitFor();
    await page.getByRole('link',{name:'查看任务'}).click();
    const focus=new URL(page.url()).searchParams.get('focus');
    assert.ok(focus);
    await page.locator('#upload-task-'+focus).getByText(filename,{exact:true}).waitFor();
    await page.goBack();
    await page.waitForURL('**/library');
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('PASS '+role+' home, ledger, idle requests, task tabs, cancellation, upload focus and return');
  }
  await checkWorkspaceRoles({browser, origin, schema, db, shots});
} finally {
  await browser?.close();
  await web?.close();
  if (api) {api.closeAllConnections(); await new Promise(done=>api.close(done));}
  await db.close();
  await schema.end();
  await control.query('DROP DATABASE '+database);
  await control.end();
}
