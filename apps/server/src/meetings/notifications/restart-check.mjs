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
const group=createMeetingGroup(db,'admin','isolated restart').id;
for(const userId of ['student','mentor'])changeMeetingAccess(db,'admin',group,{kind:'membership',userId,enabled:true});
changeMeetingAccess(db,'admin',group,{kind:'series-creator',userId:'mentor',enabled:true});
const series=createMeetingSeries(db,group,'mentor',{title:'Fixture occurrence',anchorDate:anchor,localTime:'00:00',timeZone:'UTC'},date).id;
const [occ]=readSchedule(db,group,series,'mentor').occurrences;
changeOccurrence(db,group,series,occ.id,'mentor',{action:'hold',expectedRevision:1},date);
savePreferences(db,'student',{record:true,recordAfterHours:1,progress:false,progressAfterDays:7,preparation:false,preparationBeforeHours:24});
const token=createSession(db,{userId:'student',now:new Date(t),idleDays:1,maxDays:1,ip:null,userAgent:null}).token;
const id=JSON.stringify(['record',series,0,'student']);
db.exec("CREATE TRIGGER fail_fixture BEFORE UPDATE ON meeting_notification_outbox WHEN NEW.state='delivered' BEGIN SELECT RAISE(ABORT,'fixture incident'); END");
const outbox=()=>db.prepare('SELECT state,attempts,ready_at FROM meeting_notification_outbox WHERE job_id=?').get(id);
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
  const initial=await start();
  await awaitEvent(()=>outbox()?.attempts===1,'first service did not consume the due job');
  assert.equal(outbox().state,'pending');
  assert((await list(initial)).items.length===0);
  await stop(initial);
  assert(outbox().ready_at>Date.now());
  db.exec('DROP TRIGGER fail_fixture');
  const script="const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.env.TEST_DB); db.exec('BEGIN IMMEDIATE');db.prepare(\"UPDATE meeting_notification_outbox SET state='delivered',delivered_at=? WHERE job_id=?\").run(Date.now(),process.env.TEST_ID);process.send('uncommitted');setInterval(()=>{},1000);";
  const mid={child:spawn(process.execPath,['-e',script],{cwd:process.cwd(),stdio:['ignore','pipe','pipe','ipc'],windowsHide:true,env:{...process.env,TEST_DB:file,TEST_ID:id}})};
  runs.push(mid);
  assert.equal((await Promise.race([once(mid.child,'message'),once(mid.child,'exit'),delay(5000).then(()=>['TIMEOUT'])]))[0],'uncommitted');
  assert.equal(outbox().state,'pending');
  await stop(mid);
  assert.equal(outbox().state,'pending');
  const others=await Promise.all([start(),start()]);
  await awaitEvent(async()=> (await Promise.all(others.map(list))).every(x=>x.items?.length===1),'both workers did not expose the one recovered notification',34000);
  assert.equal(db.prepare("SELECT count(*) AS n FROM meeting_notification_audit WHERE job_id=? AND action='delivered'").get(id).n,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM meeting_notification_audit WHERE job_id=? AND action='delivery_retry'").get(id).n,1);
  for(const r of others) assert(r.log.includes('\u5b9a\u65f6\u5de1\u68c0\u5df2\u542f\u52a8'),r.log);
  console.log('PASS real service forced restart after a persistent retry; force-killed uncommitted outbox write rolled back; two competing servers recovered exactly one inbox row; V2 patrol started on both.');
} finally {await Promise.all(runs.map(stop));db.close();}
