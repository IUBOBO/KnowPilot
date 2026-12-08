import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { MeetingSchedule, MeetingSeries } from '@knowpilot/shared';
import { createApp } from '../../app.ts';
import { createLabModels } from '../../agent/models.ts';
import { createSession, SESSION_COOKIE } from '../../auth/session.ts';
import { loadConfig } from '../../config.ts';
import { openDb } from '../../db/index.ts';
import { changeMeetingAccess, createMeetingGroup } from '../domain.ts';
import { activeOffset, occurrenceAt, wallClock } from './calendar.ts';
import { tickMeetingSchedule } from './service.ts';

if (process.argv[2] === '--tick') {
  const {db}=openDb(process.argv[3]!);
  (await tickMeetingSchedule(db,new Date(process.argv[4]!)));
  (await db.close());
} else await check();

async function check() {
  const rule=(anchorDate:string,localTime='09:00',timeZone='UTC')=>wallClock({anchorDate,localTime,timeZone});
  assert.equal(occurrenceAt(rule('2024-02-15'),1),'2024-02-29T09:00:00.000Z');
  assert.equal(occurrenceAt(rule('2024-12-19'),1),'2025-01-02T09:00:00.000Z');
  assert.equal(occurrenceAt(rule('2024-03-03','09:00','America/New_York'),1),'2024-03-17T13:00:00.000Z');
  assert.equal(occurrenceAt(rule('2024-03-10','02:30','America/New_York'),0),'2024-03-10T07:30:00.000Z');
  assert.equal(occurrenceAt(rule('2024-11-03','01:30','America/New_York'),0),'2024-11-03T05:30:00.000Z');
  assert.throws(()=>rule('2023-02-29'));
  for(const zone of ['', 'x/y','+01:00']) assert.throws(()=>rule('2024-01-01','09:00',zone));
  assert.equal(activeOffset(rule('2024-01-01'),new Date('2024-01-29T10:00Z')),2);
  const root=mkdtempSync(join(tmpdir(),'knowpilot-schedule-'));
  const path=join(root,'fixture.sqlite');
  const {db,migration}=openDb(path);
  const cfg={...loadConfig(),repoRoot:root,dbPath:path,dataRoot:join(root,'datasets'),uploadDir:join(root,'uploads'),deepseekApiKey:undefined};
  const app=(await createApp({db,config:cfg,schemaVersion:migration.toVersion,models:createLabModels(),startedAt:Date.now()}));
  const cookies=new Map<string,string>();
  for(const [id,role] of [['owner','member'],['admin','admin'],['outsider','member']] as const){
    (await db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES (?,?,?,?, 'test','2026','2026')").run(id,id,id,role));
    cookies.set(id,SESSION_COOKIE+'='+(await createSession(db,{userId:id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:null})).token);
  }
  const {id:g}=(await createMeetingGroup(db,'admin','合成课题组'));
  (await changeMeetingAccess(db,'admin',g,{kind:'membership',enabled:true,userId:'owner'}));
  const base='/api/v1/meeting-groups/'+g+'/series';
  const call=(method:string,suffix:string,data?:object,actor='owner')=>app.request(base+suffix,{
    method,headers:{cookie:cookies.get(actor)??'','Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
  const create={title:'合成双周组会',...rule('2039-01-01')};
  assert.equal((await call('POST','',create)).status,404);
  (await changeMeetingAccess(db,'admin',g,{kind:'series-creator',enabled:true,userId:'owner'}));
  const result=await call('POST','',create); assert.equal(result.status,201);
  const series=await result.json() as MeetingSeries;
  const url='/'+series.id;
  const read=async()=> (await (await call('GET',url)).json() as MeetingSchedule);
  assert.equal((await call('GET',url,undefined,'outsider')).status,404);
  assert.equal((await call('GET',url,undefined,'admin')).status,404);
  const before=await read(); assert.equal(before.occurrences.length,2);
  const revise={...rule('2039-01-03'),expectedRevision:1,confirmed:true};
  assert.equal((await call('PATCH',url+'/rule',{...revise,confirmed:false})).status,400);
  assert.equal((await call('PATCH',url+'/rule',revise)).status,200);
  assert.equal((await call('PATCH',url+'/rule',revise)).status,409);
  const after=await read();
  assert.equal(after.occurrences[0]!.originalAt,before.occurrences[0]!.originalAt);
  assert.equal(after.occurrences[0]!.startsAt,occurrenceAt(revise,0));
  assert.equal(after.occurrences[1]!.startsAt,occurrenceAt(revise,1));
  const first=url+'/occurrences/'+after.occurrences[0]!.id;
  assert.equal((await call('PATCH',first,{expectedRevision:2,action:'hold'})).status,409);
  const reschedule={action:'reschedule',expectedRevision:2,date:'2039-01-05',localTime:'10:00',timeZone:'UTC'};
  const two=await Promise.all([call('PATCH',first,reschedule),call('PATCH',first,reschedule)]);
  assert.deepEqual(two.map(r=>r.status).sort(),[200,409]);
  assert.equal((await read()).occurrences[1]!.startsAt,after.occurrences[1]!.startsAt);
  assert.equal((await call('PATCH',first,{action:'cancel',expectedRevision:3})).status,200);
  assert.equal((await call('PATCH',first,{...reschedule,expectedRevision:4})).status,409);
  const amended={...revise,anchorDate:'2039-01-07',expectedRevision:2};
  assert.equal((await call('PATCH',url+'/rule',amended)).status,200);
  const changed=await read();
  assert.equal(changed.occurrences[0]!.status,'cancelled');
  assert.equal(changed.occurrences[0]!.startsAt,'2039-01-05T10:00:00.000Z');
  assert.equal(changed.occurrences[1]!.startsAt,occurrenceAt(amended,1));
  const old=await (await call('POST','',{title:'历史锚点',...rule('1970-01-01')})).json() as MeetingSeries;
  const history=await (await call('GET','/'+old.id)).json() as MeetingSchedule;
  assert.equal(history.occurrences.length,2);
  const current=history.occurrences[0]!;
  if(current.startsAt>new Date().toISOString()) {
    // On the anchor weekday just before wall time, the previous cycle may be unmaterialized.
    assert(current.sequence>0);
  } else {
    const held=await call('PATCH','/'+old.id+'/occurrences/'+current.id,{action:'hold',expectedRevision:1});
    assert.equal(held.status,200);
    const actual=(await held.json() as {heldAt:string}).heldAt;
    assert(Number.isFinite(Date.parse(actual)));
    const reread=await (await call('GET','/'+old.id)).json() as MeetingSchedule;
    assert.equal(reread.occurrences[0]?.heldAt,actual);
  }
  // Independent processes reopen the same file and race to create future instances.
  const command=[ '--import','tsx',fileURLToPath(import.meta.url),'--tick',path,'2040-04-01T12:00Z'];
  const run=()=>promisify(execFile)(process.execPath,command,{timeout:30000});
  await Promise.all([run(),run()]);
  const counts=async ()=>(await db.prepare("SELECT count(*) AS n FROM meeting_schedule_events WHERE kind='generate'").get())?.n;
  const n=(await counts()); await run(); assert.equal((await counts()),n);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM meeting_occurrences').get())?.n,n);
  assert.equal((await read()).occurrences[0]!.status,'cancelled');
  assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()),[]);
  (await db.close());
  console.log('PASS calendar boundaries and DST; series permissions, HTTP revision conflicts and finite state transitions, concurrent restart and bounded catch-up.');
}
