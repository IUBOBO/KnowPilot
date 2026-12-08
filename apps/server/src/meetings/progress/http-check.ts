import {type ResearchProgressView} from '@knowpilot/shared';
import {seedProgress} from './test-fixture.ts';
import {runProgressMaterial} from './worker.ts';
import {createApp} from '../../app.ts';
import {createLabModels} from '../../agent/models.ts';
import {loadConfig} from '../../config.ts';
import {createSession,SESSION_COOKIE} from '../../auth/session.ts';
import {openDb} from '../../db/index.ts';
import {MIGRATIONS} from '../../db/migrations.ts';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {backup,DatabaseSync} from 'node:sqlite';

const root=mkdtempSync(join(tmpdir(),'kp-progress-http-')),file=join(root,'fixture.sqlite');
const old=new DatabaseSync(file);
(await old.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)'));
for(const m of MIGRATIONS.filter(m=>m.version<=50)){
  (await old.exec(m.sql));(await old.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(m.version,m.name,createHash('sha256').update(m.sql.replace(/\s+/g,' ').trim()).digest('hex'),'fixture'));
}
(await old.prepare("INSERT INTO documents(id,material,title,content_hash,created_at) VALUES('legacy','paper','合成记录','hash','2026')").run());
const copy=join(root,'prior.sqlite');await backup(old,copy);(await old.close());
const {db,migration}=openDb(file);assert.equal(migration.fromVersion,50);assert(migration.toVersion>=51);
const restored=new DatabaseSync(copy,{readOnly:true});
assert.deepEqual((await restored.prepare('SELECT * FROM documents').all()),(await db.prepare('SELECT * FROM documents').all()));assert.equal((await restored.prepare('PRAGMA integrity_check').get())?.integrity_check,'ok');(await restored.close());
const config={...loadConfig(),repoRoot:root,dbPath:file,deepseekApiKey:undefined as string|undefined,modelBaseUrl:'https://fixture.invalid'};
const models=createLabModels(),deps={db,models,config};
const app=(await createApp({...deps,schemaVersion:migration.toVersion,startedAt:Date.now()}));
const cookies=new Map<string,string>();
for(const [id,role] of [['admin','admin'],['mentor-a','mentor'],['mentor-b','mentor'],['student-a','member'],['student-b','member']] as const){
  (await db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture','2026','2026')").run(id,id,id,role));
  cookies.set(id,SESSION_COOKIE+'='+(await createSession(db,{userId:id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:null})).token);
}

const {series,owner,tasks}=(await seedProgress(deps));
const rootUrl='/api/v1/research-progress',url=rootUrl+'/'+series+'/cycles/1/'+owner;
const call=(actor:string,method:string,path:string,data?:FormData|Record<string,unknown>)=>app.request(path,{method,headers:{cookie:cookies.get(actor)??'',...(data instanceof FormData?{}:{'content-type':'application/json'})},...(data?{body:data instanceof FormData?data:JSON.stringify(data)}:{})});
const view=async(actor=owner,path=url)=>await (await call(actor,'GET',path)).json() as ResearchProgressView;
assert.equal((await call('anon','GET',rootUrl)).status,401);
assert.equal((await call('student-b','GET',url)).status,404);
const v=await view();assert.equal(v.taskOptions.length,2);assert.equal(v.cycle?.sequence,1);assert.equal(v.updates.length,0);
const previous=await view('mentor-a',url.replace('/cycles/1/','/cycles/0/'));assert.equal(previous.cycle?.sequence,0);assert.equal(previous.updates[0]!.text,'首周期完成材料准备。');
function form(taskIds:string[]){const f=new FormData();f.set('update',JSON.stringify({revision:0,text:'已完成定标测试。',links:[],taskIds}));f.set('file',new File(['本周测量了两组样本。'],"第二批'记录.txt"));return f;}
assert.equal((await call('mentor-a','POST',url,form(tasks))).status,403);
assert.equal((await call(owner,'POST',url,form(['other-student-task']))).status,400);
const response=await call(owner,'POST',url,form(tasks));assert.equal(response.status,200);
const {id}=await response.json() as {id:string};
assert.equal(await runProgressMaterial(db,config),true);
const entry=(await view('mentor-a')).updates[0]!;assert.deepEqual(entry.linkedTasks.map(t=>t.id).sort(),[...tasks].sort());assert.equal(entry.materials[0]!.status,'ready');
const original=url+'/'+id+'/materials/'+entry.materials[0]!.id;
const bytes=await call('mentor-a','GET',original);assert.equal(await bytes.text(),'本周测量了两组样本。');assert(bytes.headers.get('content-disposition')?.includes('%27'));
assert.equal((await call('student-b','GET',original)).status,404);
const analyze=rootUrl+'/analysis/'+id;assert.equal((await call('mentor-a','GET',analyze)).status,404);
const preview=await (await call(owner,'GET',analyze)).json() as {available:boolean;sources:string[]};assert.equal(preview.available,false);assert(preview.sources.includes('已关联科研任务名称'));
assert.equal((await call(owner,'POST',url+'/'+id+'/withdraw',{revision:1})).status,200);assert.equal((await call('mentor-a','GET',original)).status,404);
assert.equal((await view('mentor-a')).updates.length,0);assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM documents').get())?.n,1);
(await db.close());console.log('PASS v50 backup/recovery→51, Hono sessions/current and previous cycles, actual task selectors, linked labels for mentor, worker/private download and withdrawal.');
