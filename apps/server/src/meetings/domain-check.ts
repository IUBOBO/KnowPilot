import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import type { MeetingGroup, MeetingSubject } from '@knowpilot/shared';
import { createApp } from '../app.ts';
import { createLabModels } from '../agent/models.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { loadConfig } from '../config.ts';
import { openDb, withWriteTransaction } from '../db/index.ts';
import { MIGRATIONS } from '../db/migrations.ts';
import { assertActiveMeetingMember, assertSeriesManager, createSeriesScope, MEETING_RECORD_VISIBLE } from './domain.ts';

const root = mkdtempSync(join(tmpdir(),'knowpilot-meeting-domain-'));
const path = join(root,'fixture.sqlite');
const at = new Date().toISOString();
const old = new DatabaseSync(path);
old.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)');
for (const {version,name,sql} of MIGRATIONS.filter(m => m.version <= 40)) {
  old.exec(sql);
  old.prepare('INSERT INTO schema_migrations VALUES (?,?,?,?)').run(version,name,createHash('sha256').update(sql.replace(/\s+/g,' ').trim()).digest('hex'),at);
}
for (const [id,role] of [['a','admin'],['s','member'],['other','member'],['m','mentor'],['stranger','mentor']] as const) {
  old.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES (?,?,?,?, 'fixture',?,?)").run(id,id,id,role,at,at);
}
await backup(old,join(root,'before.sqlite'));
old.close();
const {db,migration}=openDb(path);
assert.equal(migration.fromVersion,40);
assert.equal(db.prepare('SELECT count(*) n FROM users WHERE group_id IS NULL').get()?.n,5);
const restore=new DatabaseSync(join(root,'before.sqlite'),{readOnly:true});
assert.equal(restore.prepare('SELECT max(version) v FROM schema_migrations').get()?.v,40);
assert.deepEqual(restore.prepare('SELECT * FROM users ORDER BY id').all(),db.prepare('SELECT * FROM users ORDER BY id').all());
restore.close();
const config={...loadConfig(),repoRoot:root,dbPath:path,uploadDir:join(root,'uploads'),dataRoot:join(root,'datasets'),deepseekApiKey:undefined};
const app=createApp({db,config,models:createLabModels(),schemaVersion:migration.toVersion,startedAt:Date.now()});
const cookies = new Map(['a','s','other','m','stranger'].map(userId=>[userId,SESSION_COOKIE+'='+createSession(db,{userId,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:null}).token]));
const call=(user:string,method:string,suffix:string,data?:object)=>app.request('/api/v1/meeting-groups'+suffix,{
  method,headers:{cookie:cookies.get(user)??'','Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
assert.equal((await call('','GET','')).status,401);
assert.equal((await call('s','POST','',{name:'拒绝'})).status,403);
const create=await call('a','POST','',{name:'综合组'});
assert.equal(create.status,201);
const {id:g}=await create.json() as MeetingGroup;
const grant=(body:object,user='a')=>call(user,'PUT','/'+g+'/access',body);
const member=(userId:string,enabled=true)=>grant({kind:'membership',userId,enabled});
for(const id of ['s','m','other']) assert.equal((await member(id)).status,200);
const supervision={kind:'mentorship',studentId:'s',mentorId:'m',enabled:true};
assert.equal((await grant(supervision,'m')).status,403);
assert.equal((await grant(supervision)).status,200);
const subjects=async(id:string)=> (await (await call(id,'GET','/'+g+'/subjects')).json() as {items:MeetingSubject[]}).items;
assert.deepEqual((await subjects('s')).map(x=>x.studentId),['s']);
assert.deepEqual((await subjects('m')).map(x=>x.studentId),['m','s']);
for(const id of ['stranger','a']) {
  assert.equal((await call(id,'GET','/'+g+'/subjects')).status,404);
  assert.equal((await call(id,'GET','/unknown/subjects')).status,404);
}
db.exec("CREATE TEMP TABLE fixture_record(id TEXT, group_id TEXT,owner_id TEXT,state TEXT)");
const add=db.prepare('INSERT INTO fixture_record VALUES (?,?,?,?)');
add.run('draft',g,'s','draft'); add.run('confirmed',g,'s','confirmed'); add.run('other',g,'other','confirmed'); add.run('elsewhere','other-group','s','confirmed');
const visible=(id:string)=>db.prepare("SELECT id FROM (SELECT *,state='confirmed' AS mentor_visible FROM fixture_record) r WHERE "+MEETING_RECORD_VISIBLE+" ORDER BY id").all(id).map(x=>x.id);
assert.deepEqual(visible('s'),['confirmed','draft']); assert.deepEqual(visible('m'),['confirmed']); assert.deepEqual(visible('a'),[]);
const manager={kind:'manager',seriesId:'absent',userId:'s',enabled:true};
assert.equal((await grant(manager)).status,404);
const createSeries = (series: string, actor: string) => withWriteTransaction(db,()=>createSeriesScope(db,g,series,actor));
assert.throws(()=>createSeries('series','s'));
assert.equal((await grant({kind:'series-creator',userId:'s',enabled:true},'s')).status,403);
assert.equal((await grant({kind:'series-creator',userId:'s',enabled:true})).status,200);
assert.equal((await (await call('s','GET','')).json() as {items:{canCreateSeries:boolean}[]}).items[0]?.canCreateSeries,true);
createSeries('series','s');
assertSeriesManager(db,g,'series','s');
assert.throws(()=>assertSeriesManager(db,g,'series','m'));
assert.throws(()=>assertSeriesManager(db,'other-group','series','s'));
// A second connection changes authorization between two reads by the same session.
const peer = openDb(path).db;
try {
  const peerApp = createApp({ db:peer, config, models:createLabModels(), schemaVersion:migration.toVersion, startedAt:Date.now() });
  const revoke = await peerApp.request('/api/v1/meeting-groups/'+g+'/access', {
    method:'PUT', headers:{cookie:cookies.get('a')!, 'Content-Type':'application/json'},
    body:JSON.stringify({kind:'membership',userId:'s',enabled:false}),
  });
  assert.equal(revoke.status,200);
} finally { peer.close(); }
assert.deepEqual(visible('s'),['confirmed','draft']); assert.deepEqual(visible('m'),[]);
assert.throws(()=>assertActiveMeetingMember(db,g,'s'));
assert.equal((await member('s')).status,200);
assert.throws(()=>createSeries('not-revived','s'));
assert.deepEqual(visible('m'),[]); assert.throws(()=>assertSeriesManager(db,g,'series','s'));
assert.equal((await grant(supervision)).status,200);
db.prepare("UPDATE users SET status='disabled' WHERE id='m'").run();
assert.equal((await call('m','GET','')).status,401);
db.prepare("UPDATE users SET status='active' WHERE id='m'").run();
assert.deepEqual(visible('m'),[]);
assert.equal(db.prepare('SELECT count(*) n FROM meeting_access_audit WHERE actor_id<>?').get('a')?.n,0);
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
db.close();
console.log('PASS v40 backup/upgrade, role and SQL scope, private drafts, existing series only, revocation/rejoin and integrity');
