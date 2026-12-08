import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb,type Db } from '../../db/index.ts';
import { changeMeetingAccess,createMeetingGroup } from '../domain.ts';
import { editInstance } from '../instances.ts';
import { changeOccurrence,createMeetingSeries,readSchedule } from '../schedule/service.ts';
import { HOUR,localDaysAfter } from './eligibility.ts';
import { readInbox,markNotificationRead } from './inbox.ts';
import { savePreferences } from './preferences.ts';
import { meetingReminderDefaults } from '@knowpilot/shared';
import { claimNotificationJob,executeNotificationJob,runNotificationOutbox } from './worker.ts';

const root=mkdtempSync(join(tmpdir(),'knowpilot-meeting-notification-'));
const file=join(root,'notification.sqlite');
let {db}=openDb(file);
const t0=Date.parse('2026-02-22T07:30:00.000Z');
const minute=60_000;
const member='notified-student',peer='excluded-student',mentor='fixture-mentor',admin='fixture-admin';
const initial=new Date(t0);
const iso=initial.toISOString();
const user=db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture',?,?)");
for (const [id,role] of [[member,'member'],[peer,'member'],[mentor,'mentor'],[admin,'admin']] as const) (await user.run(id,id,id,role,iso,iso));
const group=(await createMeetingGroup(db,admin,'合成通知组')).id;
for(const userId of [member,peer,mentor]) (await changeMeetingAccess(db,admin,group,{kind:'membership',enabled:true,userId}));
(await changeMeetingAccess(db,admin,group,{kind:'series-creator',enabled:true,userId:mentor}));
const series=(await createMeetingSeries(db,group,mentor,{title:'合成提醒演练',anchorDate:'2026-02-22',localTime:'02:30',timeZone:'America/New_York'},initial)).id;
const occurrences=(await readSchedule(db,group,series,mentor)).occurrences;
const first=occurrences[0]!,second=occurrences[1]!;
(await changeOccurrence(db,group,series,first.id,mentor,{action:'hold',expectedRevision:1},initial));
(await db.prepare('UPDATE meeting_participants SET included=0 WHERE user_id=?').run(peer));
const hourly={...meetingReminderDefaults,recordAfterHours:1};
(await savePreferences(db,member,hourly));
(await savePreferences(db,peer,{...hourly,progress:false}));

const jobState=async (id:string)=>(await db.prepare('SELECT state,attempts,lease_token FROM meeting_notification_jobs WHERE id=?').get(id));
const jobId=(kind:string)=>JSON.stringify([kind,series,kind==='preparation'?1:0,member]);
const recover=async ()=>{
  (await db.close());
  db=openDb(file).db;
};
async function runJobs(conn:Db,now:number) {
  for(let i=0;i<20;i++){
    const job=(await claimNotificationJob(conn,now));
    if(!job)return;
    (await executeNotificationJob(conn,job,now));
  }
  assert.fail('durable jobs failed to settle');
}
async function runDelivery(conn:Db,now:number) {
  for(let i=0;i<20;i++) if(!(await runNotificationOutbox(conn,now))) return;
  assert.fail('durable outbox failed to settle');
}

assert.equal(localDaysAfter('2026-03-01T15:00:00Z','America/New_York',7),Date.parse('2026-03-08T14:00:00Z'));
assert.equal(second.startsAt,'2026-03-08T07:30:00.000Z');
try {
  const scan=(await claimNotificationJob(db,t0))!;
  assert.equal(scan.kind,'scan');
  (await executeNotificationJob(db,{...scan,lease_token:'fixture-wrong-owner'},t0+minute/2));
  assert.equal((await jobState('scan'))?.['lease_token'],scan.lease_token);
  assert.equal((await jobState(jobId('record'))),undefined);
  const competitor=openDb(file).db;
  try { assert.equal((await claimNotificationJob(competitor,t0)),undefined); }
  finally { (await competitor.close()); }
  (await recover());
  assert.equal((await claimNotificationJob(db,t0+minute-1)),undefined);
  (await executeNotificationJob(db,scan,t0+minute));
  assert.equal((await jobState('scan'))?.['state'],'leased');
  const reclaimed=(await claimNotificationJob(db,t0+minute))!;
  assert.notEqual(reclaimed.lease_token,scan.lease_token);
  (await executeNotificationJob(db,scan,t0+minute));
  assert.equal((await jobState('scan'))?.['lease_token'],reclaimed.lease_token);
  (await executeNotificationJob(db,reclaimed,t0+minute));
  assert.equal((await jobState(jobId('record')))?.['state'],'queued');
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM meeting_schedule_events WHERE kind='generate'").get())?.['n'],2);
  await assert.rejects(async ()=>(await savePreferences(db,member,{...hourly,progressAfterDays:14})),/超出/);
  (await runJobs(db,t0+HOUR));
  assert.equal((await jobState(jobId('record')))?.['state'],'finished');
  assert.equal((await readInbox(db,member)).unread,0);
  (await db.exec("BEGIN IMMEDIATE"));
  (await db.prepare("UPDATE meeting_notification_outbox SET state='delivered',delivered_at=? WHERE job_id=?").run(t0+HOUR,jobId('record')));
  (await recover()); // Closing the database before commit must leave the receipt pending.
  assert.equal((await readInbox(db,member)).items.length,0);
  // Inject a database write failure without replacing the real dispatcher.
  (await db.exec("CREATE TEMP TRIGGER reject_delivery BEFORE UPDATE ON main.meeting_notification_outbox WHEN NEW.state='delivered' BEGIN SELECT RAISE(ABORT,'fixture incident'); END;"));
  await assert.rejects(async ()=>(await runNotificationOutbox(db,t0+HOUR)),/fixture incident/);
  assert.equal((await readInbox(db,member)).items.length,0);
  assert.equal((await runNotificationOutbox(db,t0+HOUR+14_999)),false);
  (await recover());
  assert.equal((await runNotificationOutbox(db,t0+HOUR+15_000)),true);
  assert.equal((await runNotificationOutbox(db,t0+HOUR+15_000)),false);
  assert.equal((await readInbox(db,member)).unread,1);
  assert.equal((await readInbox(db,peer)).items.length,0);
  await assert.rejects(async ()=>(await markNotificationRead(db,peer,jobId('record'),t0+2*HOUR)),/找不到/);
  const read=(await markNotificationRead(db,member,jobId('record'),t0+2*HOUR));
  assert.deepEqual((await markNotificationRead(db,member,jobId('record'),t0+3*HOUR)),read);
  (await recover());
  assert.equal((await readInbox(db,member)).unread,0);
  assert.equal((await readInbox(db,member)).items[0]?.readAt,read.readAt);
  (await editInstance(db,first.id,mentor,{action:'participant',userId:member,enabled:false,expectedRevision:2}));
  assert.equal((await readInbox(db,member)).items.length,0);
  await assert.rejects(async ()=>(await markNotificationRead(db,member,jobId('record'),t0+2*HOUR)),/找不到/);
  (await editInstance(db,first.id,mentor,{action:'participant',userId:member,enabled:true,expectedRevision:3}));
  await assert.rejects(async ()=>(await readInbox(db,member,'invalid-cursor')),/分页/);
  for(const now of [t0+7*24*HOUR,t0+7*24*HOUR+minute*15]){
    (await runJobs(db,now));
    (await runDelivery(db,now));
  }
  assert.equal((await readInbox(db,member)).items.filter(r=>r.kind==='progress').length,1);
  // Distinguish a real send backoff from an obsolete time after delay and advance.
  const due=Date.parse(second.startsAt)-24*HOUR;
  (await runJobs(db,due));
  const prep=jobId("preparation");
  assert.equal((await jobState(prep))?.['state'],'finished');
  (await db.exec("CREATE TEMP TRIGGER reject_delivery BEFORE UPDATE ON main.meeting_notification_outbox WHEN NEW.state='delivered' BEGIN SELECT RAISE(ABORT,'fixture incident'); END;"));
  await assert.rejects(async ()=>(await runNotificationOutbox(db,due)),/fixture incident/);
  (await db.exec("DROP TRIGGER reject_delivery"));
  (await changeOccurrence(db,group,series,second.id,mentor,{action:'reschedule',expectedRevision:1,date:'2026-03-13',localTime:'02:30',timeZone:'America/New_York'},new Date(due)));
  (await runJobs(db,due+10*minute));
  assert.equal((await runNotificationOutbox(db,due+10*minute)),false);
  (await changeOccurrence(db,group,series,second.id,mentor,{action:'reschedule',expectedRevision:2,date:'2026-03-08',localTime:'02:30',timeZone:'America/New_York'},new Date(due+10*minute)));
  (await runJobs(db,due+20*minute)); (await runDelivery(db,due+20*minute));
  assert.equal((await readInbox(db,member)).items.filter(r=>r.kind==='preparation').length,1);
  const later=Date.parse('2026-03-15T08:00:00.000Z');
  (await runJobs(db,later)); (await runDelivery(db,later));
  assert.equal((await readInbox(db,member)).items.filter(r=>r.kind==='progress').length,2);
  const third=(await readSchedule(db,group,series,mentor)).occurrences[2]!;
  const thirdDue=Date.parse(third.startsAt)-24*HOUR;
  (await runJobs(db,thirdDue));
  const thirdJob=JSON.stringify(['preparation',series,2,member]);
  assert.equal((await jobState(thirdJob))?.['state'],'finished');
  (await changeOccurrence(db,group,series,third.id,mentor,{action:'cancel',expectedRevision:1},new Date(thirdDue)));
  (await runDelivery(db,thirdDue));
  assert.equal((await jobState(thirdJob))?.['state'],'cancelled');
  (await savePreferences(db,member,{...hourly,record:false,progress:false,preparation:false}));
  (await runJobs(db,thirdDue+10*minute));
  assert.equal((await readInbox(db,member)).items.length,4);
  (await changeMeetingAccess(db,admin,group,{kind:'membership',enabled:false,userId:member}));
  (await runJobs(db,thirdDue+20*minute));
  assert.deepEqual((await readInbox(db,member)),{items:[],unread:0,next:null});
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM meeting_notification_audit WHERE action='delivery_retry'").get())?.['n'],2);
  assert.equal((await db.prepare('PRAGMA integrity_check').get())?.['integrity_check'],'ok');
  console.log('PASS: atomic claims across SQLite handles, crash recovery, retry and read persistence, DST, two cycles, cancellation, preferences and membership scope.');
} finally { (await db.close()); }
