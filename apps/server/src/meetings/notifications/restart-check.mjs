import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createSession,SESSION_COOKIE } from '../../auth/session.ts';
import { openDb } from '../../db/index.ts';
import { changeMeetingAccess,createMeetingGroup } from '../domain.ts';
import { changeOccurrence,createMeetingSeries,readSchedule } from '../schedule/service.ts';
import { savePreferences } from './preferences.ts';
const root=await mkdtemp(join(tmpdir(),'knowpilot-independent-notification-')), file=join(root,'fixture.db');
const {db}=openDb(file);
const h=3600_000,t=Date.now(), date=new Date(t-3*h), iso=date.toISOString(), anchor=iso.slice(0,10);
const ins=db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture',?,?)");
for(const [user,role] of [['student','member'],['mentor','mentor'],['admin','admin']])ins.run(user,user,user,role,iso,iso);
const group=(await createMeetingGroup(db,'admin','isolated restart')).id;
for(const userId of ['student','mentor'])await changeMeetingAccess(db,'admin',group,{kind:'membership',userId,enabled:true});
await changeMeetingAccess(db,'admin',group,{kind:'series-creator',userId:'mentor',enabled:true});
const series=(await createMeetingSeries(db,group,'mentor',{title:'Fixture occurrence',anchorDate:anchor,localTime:'00:00',timeZone:'UTC'},date)).id;
const [occ]=(await readSchedule(db,group,series,'mentor')).occurrences;
await changeOccurrence(db,group,series,occ.id,'mentor',{action:'hold',expectedRevision:1},date);
await savePreferences(db,'student',{record:true,recordAfterHours:1,progress:false,progressAfterDays:7,preparation:false,preparationBeforeHours:24});
const token=(await createSession(db,{userId:'student',now:new Date(t),idleDays:1,maxDays:1,ip:null,userAgent:null})).token;
const id=JSON.stringify(['record',series,0,'student']);
// Seed a pending delivery, a leased scan, and a previously delivered notice using the legacy contract.
db.prepare("INSERT INTO meeting_notification_jobs(id,kind,recipient,series_id,sequence_no,occurrence_id,due_at,ready_at,state) VALUES(?,'record','student',?,0,?,?,?,'finished')")
  .run(id,series,occ.id,t-10000,t-10000);
db.prepare("INSERT INTO meeting_notification_jobs(id,kind,recipient,series_id,sequence_no,occurrence_id,due_at,ready_at,state) VALUES('old','record','student',?,0,?,?,?,'finished')")
  .run(series,occ.id,t-10000,t-10000);
db.prepare("INSERT INTO meeting_notification_jobs(id,kind,due_at,ready_at,state,lease_token,lease_until) VALUES('scan','scan',?,?,'leased','expired',?)").run(t-100,t-100,t-100);
db.prepare("INSERT INTO meeting_notification_outbox(job_id,state,ready_at) VALUES(?,'pending',?)").run(id,t-10000);
db.prepare("INSERT INTO meeting_notification_outbox(job_id,state,ready_at,delivered_at) VALUES('old','delivered',?,?)").run(t-20000,t-20000);
const before=db.prepare('SELECT count(*) n FROM meeting_occurrences').get().n;
async function choosePort(){
  const sock=createServer().listen(0,'127.0.0.1');
  await once(sock,'listening');
  const port=sock.address().port;
  await new Promise(r=>sock.close(r));
  return port;
}
const runs=[];
async function start(){
  const port=await choosePort();
  const child=spawn(process.execPath,['--import','tsx','apps/server/src/index.ts'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],windowsHide:true,env:{
    ...process.env,PORT:String(port),HOST:'127.0.0.1',DB_PATH:file,UPLOAD_DIR:join(root,'uploads'),DATA_ROOT:join(root,'data'),
    DEEPSEEK_API_KEY:'',MODEL_BASE_URL:'',SERVE_WEB:'0',CODE_ROOTS:'[]',HF_HOME:join(root,'hf'),OCR_ENABLED:'false',KNOWPILOT_RERANK_ENABLED:'false'
  }});
  const run={child,url:'http://127.0.0.1:'+port,log:''};runs.push(run);
  for(const stream of [child.stdout,child.stderr])stream.on('data',d=>{run.log=(run.log+d.toString()).slice(-32000);});
  return run;
}
async function awaitEvent(condition,description,ms=25000){
  const end=Date.now()+ms;
  while(Date.now()<end){
    for(const r of runs) if(r.child.exitCode!==null&&!r.killed) assert.fail(r.log);
    try {if(await condition())return;}catch(e){if(e instanceof assert.AssertionError)throw e;}
    await delay(275);
  }
  assert.fail(description+'\n'+runs.map(r=>r.log).join('\n'));
}
const list=async(r)=>await fetch(r.url+'/api/v1/meeting-notifications',{headers:{cookie:SESSION_COOKIE+'='+token}}).then(r=>r.json());
async function stop(r){
  r.killed=true;
  if(r.child.exitCode===null&&r.child.signalCode===null){const done=once(r.child,'exit');r.child.kill('SIGKILL');await done;}
}
try {
  // Start twice against the same old database. Historical notices stay available after retirement.
  for (let restart=0;restart<2;restart++) {
    const server=await start();
    await awaitEvent(async()=> (await fetch(server.url+'/health')).ok,'server did not start');
    assert.equal(db.prepare('SELECT state FROM meeting_notification_outbox WHERE job_id=?').get(id).state,'cancelled');
    assert.equal(db.prepare("SELECT count(*) n FROM meeting_notification_jobs WHERE state IN ('queued','leased')").get().n,0);
    assert.equal((await list(server)).items.length,1);
    assert.equal(db.prepare("SELECT state FROM meeting_notification_outbox WHERE job_id='old'").get().state,'delivered');
    assert.equal(db.prepare("SELECT count(*) n FROM meeting_occurrences").get().n,before);
    await stop(server);
  }
  console.log('PASS legacy schedule preserved on restart; pending reminder and leased scan cancelled, delivered history remains accessible.');
} finally {await Promise.all(runs.map(stop));db.close();}
