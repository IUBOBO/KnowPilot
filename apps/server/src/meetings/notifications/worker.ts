import {scalarMax} from '../../db/dialect.ts';
import { randomUUID } from 'node:crypto';
import { withWriteTransaction, type Db } from '../../db/index.ts';
import { tickMeetingSchedule } from '../schedule/service.ts';
import { planReminders, revalidateReminder, type ReminderTarget } from './eligibility.ts';

const LEASE_MS = 60_000;
const SCAN_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const DELAY_MS = 15_000;
const SCAN = 'scan';
const retryAt = (now: number, attempts: number) => now + DELAY_MS * 2 ** (attempts - 1);

type JobRow = {id:string; due_at:number; attempts:number; lease_token:string};
type ScanJob = JobRow & {kind:'scan'};
type ReminderJob = JobRow & ReminderTarget;
type ClaimedJob = ScanJob | ReminderJob;
type OutboxJob = ReminderJob & {deliveryAttempts:number};
const reminderKey = (t: ReminderTarget) => JSON.stringify([t.kind,t.series_id,t.sequence_no,t.recipient]);

async function audit(db: Db, id: string, event: string, now: number): Promise<void> {
  (await db.prepare('INSERT INTO meeting_notification_audit(job_id,action,at) VALUES (?,?,?)').run(id,event,now));
}

async function finish(db: Db, job: ClaimedJob, state: 'queued'|'finished'|'cancelled'|'failed', now: number, due: number, ready: number, attempts: number): Promise<void> {
  const result = (await db.prepare('UPDATE meeting_notification_jobs SET state=?,due_at=?,ready_at=?,attempts=?,lease_token=NULL,lease_until=NULL ' +
    'WHERE id=? AND state=\'leased\' AND lease_token=?').run(state,due,ready,attempts,job.id,job.lease_token));
  if (result.changes && job.kind!=='scan') (await audit(db,job.id,state,now));
}

async function expireClaims(db: Db, now: number): Promise<void> {
  const exhausted = (await db.prepare("UPDATE meeting_notification_jobs SET state='failed',lease_token=NULL,lease_until=NULL " +
    "WHERE kind<>'scan' AND state='leased' AND lease_until<=? AND attempts>=? RETURNING id").all(now,MAX_ATTEMPTS));
  for (const row of exhausted) (await audit(db,String(row['id']),'lease_exhausted',now));
  const scan = (await db.prepare("UPDATE meeting_notification_jobs SET state='queued',due_at=?,ready_at=?,attempts=0,lease_token=NULL,lease_until=NULL " +
    "WHERE id=? AND state='leased' AND lease_until<=? AND attempts>=?").run(now+SCAN_MS,now+SCAN_MS,SCAN,now,MAX_ATTEMPTS));
  if(scan.changes) (await audit(db,SCAN,'lease_exhausted',now));
}

export async function claimNotificationJob(db: Db, now: number): Promise<ClaimedJob | undefined> {
  if(!(await db.prepare("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM meeting_notification_jobs WHERE id=?) OR EXISTS (" +
    "SELECT 1 FROM meeting_notification_jobs WHERE state='queued' AND ready_at<=? OR state='leased' AND lease_until<=?)").get(SCAN,now,now))) return;
  return (await withWriteTransaction(db,async ()=>{
    (await db.prepare("INSERT INTO meeting_notification_jobs(id,kind,due_at,ready_at) VALUES ('scan','scan',?,?) ON CONFLICT DO NOTHING").run(now,now));
    (await expireClaims(db,now));
    const job = (await db.prepare("UPDATE meeting_notification_jobs SET state='leased',attempts=attempts+1,lease_token=?,lease_until=? WHERE id=(" +
      "SELECT id FROM meeting_notification_jobs WHERE (state='queued' AND ready_at<=? OR state='leased' AND lease_until<=?) AND attempts<? " +
      "ORDER BY ready_at,id LIMIT 1) RETURNING *").get(randomUUID(),now+LEASE_MS,now,now,MAX_ATTEMPTS)) as unknown as ClaimedJob|undefined;
    if (job && job.kind!=='scan') (await audit(db,job.id,'claimed',now));
    return job;
  }));
}

async function stillClaimed(db: Db, job: ClaimedJob, now: number): Promise<boolean> {
  return Boolean((await db.prepare("SELECT 1 FROM meeting_notification_jobs WHERE id=? AND state='leased' AND lease_token=? AND lease_until>?").get(job.id,job.lease_token,now)));
}

async function cancelUnsent(db: Db, id: string, now: number): Promise<void> {
  (await db.prepare("UPDATE meeting_notification_outbox SET state='cancelled' WHERE job_id=? AND state='pending'").run(id));
  const changed = (await db.prepare("UPDATE meeting_notification_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL " +
    "WHERE id=? AND state IN ('queued','leased','finished')").run(id));
  if (changed.changes) (await audit(db,id,'cancelled',now));
}

async function reconcileSchedule(db: Db, now: number): Promise<void> {
  const candidates=(await planReminders(db,now));
  const candidateKeys=new Set<string>();
  const upsert=db.prepare("INSERT INTO meeting_notification_jobs(id,kind,recipient,series_id,sequence_no,occurrence_id,due_at,ready_at) VALUES (?,?,?,?,?,?,?,?) " +
    "ON CONFLICT(id) DO UPDATE SET due_at=excluded.due_at,ready_at=excluded.ready_at,state='queued',attempts=0,lease_token=NULL,lease_until=NULL " +
    "WHERE state='cancelled' OR (state IN ('queued','leased','failed') AND meeting_notification_jobs.due_at<>excluded.due_at) RETURNING id");
  const retime=db.prepare(`UPDATE meeting_notification_outbox SET ready_at=${scalarMax(db)}(?,COALESCE(retry_until,?)) ` +
    "WHERE job_id=? AND state='pending' AND EXISTS (SELECT 1 FROM meeting_notification_jobs j WHERE j.id=job_id AND j.due_at<>?)");
  const newDue=db.prepare("UPDATE meeting_notification_jobs SET due_at=? WHERE id=?");
  for (const t of candidates) {
    const id=reminderKey(t);
    candidateKeys.add(id);
    const changed=(await upsert.get(id,t.kind,t.recipient,t.series_id,t.sequence_no,t.occurrence_id,t.dueAt,t.dueAt));
    if (changed) (await audit(db,id,'scheduled',now));
    if((await retime.run(t.dueAt,t.dueAt,id,t.dueAt)).changes) (await newDue.run(t.dueAt,id));
  }
  const outstanding=(await db.prepare("SELECT j.id FROM meeting_notification_jobs j LEFT JOIN meeting_notification_outbox o ON o.job_id=j.id " +
    "WHERE j.kind<>'scan' AND (j.state IN ('queued','leased') OR o.state='pending')").all());
  for (const row of outstanding) {
    const id=String(row['id']);
    if (!candidateKeys.has(id)) (await cancelUnsent(db,id,now));
  }
}

export async function executeNotificationJob(db: Db, job: ClaimedJob, now: number): Promise<void> {
  try {
    (await withWriteTransaction(db,async ()=>{
      if (!(await stillClaimed(db,job,now))) return;
      if (job.kind==='scan') {
        (await tickMeetingSchedule(db,new Date(now)));
        (await reconcileSchedule(db,now));
        (await finish(db,job,'queued',now,now+SCAN_MS,now+SCAN_MS,0));
        return;
      }
      const due=(await revalidateReminder(db,job,now));
      if (due===null) {
        (await finish(db,job,'cancelled',now,job.due_at,now,job.attempts));
      } else if(due>now) {
        (await finish(db,job,'queued',now,due,due,0));
      } else {
        (await db.prepare("INSERT INTO meeting_notification_outbox(job_id,ready_at) VALUES (?,?) ON CONFLICT(job_id) DO UPDATE " +
          "SET state='pending',ready_at=excluded.ready_at,attempts=0,retry_until=NULL WHERE state='cancelled'").run(job.id,now));
        (await finish(db,job,'finished',now,due,now,job.attempts));
      }
    }));
  } catch (error) {
    (await withWriteTransaction(db,async ()=>{
      if(!(await stillClaimed(db,job,now))) return;
      (await audit(db,job.id,'execution_failed',now));
      const terminal=job.attempts>=MAX_ATTEMPTS;
      if(job.kind==='scan'&&terminal) {
        (await finish(db,job,'queued',now,now+SCAN_MS,now+SCAN_MS,0));
      } else {
        (await finish(db,job,terminal?'failed':'queued',now,job.due_at,retryAt(now,job.attempts),job.attempts));
      }
    }));
    throw error;
  }
}

export async function runNotificationOutbox(db: Db, now: number): Promise<boolean> {
  if(!(await db.prepare("SELECT 1 FROM meeting_notification_outbox WHERE state='pending' AND ready_at<=? LIMIT 1").get(now))) return false;
  let job: OutboxJob | undefined;
  try {
    return (await withWriteTransaction(db,async ()=>{
      job=(await db.prepare("SELECT j.*,o.attempts deliveryAttempts FROM meeting_notification_outbox o JOIN meeting_notification_jobs j ON j.id=o.job_id " +
        "WHERE o.state='pending' AND o.ready_at<=? ORDER BY o.ready_at,o.job_id LIMIT 1").get(now)) as unknown as OutboxJob|undefined;
      if (!job) return false;
      const due=(await revalidateReminder(db,job,now));
      if(due===null) {
        (await cancelUnsent(db,job.id,now));
      } else if (due>now) {
        (await db.prepare("UPDATE meeting_notification_outbox SET ready_at=? WHERE job_id=?").run(due,job.id));
      } else {
        // The outbox row is the inbox receipt. Publication and state transition share a SQLite commit.
        (await db.prepare("UPDATE meeting_notification_outbox SET state='delivered',delivered_at=?,attempts=attempts+1,retry_until=NULL WHERE job_id=?").run(now,job.id));
        (await audit(db,job.id,'delivered',now));
      }
      return true;
    }));
  } catch (error) {
    const failed=job;
    if (failed) (await withWriteTransaction(db,async ()=>{
      const attempt=failed.deliveryAttempts+1;
      const changed=(await db.prepare("UPDATE meeting_notification_outbox SET attempts=?,ready_at=?,retry_until=?,state=? WHERE job_id=? AND state='pending' AND attempts=?")
        .run(attempt,retryAt(now,attempt),retryAt(now,attempt),attempt>=MAX_ATTEMPTS?'failed':'pending',failed.id,failed.deliveryAttempts));
      if(changed.changes) (await audit(db,failed.id,attempt>=MAX_ATTEMPTS?'delivery_failed':'delivery_retry',now));
    }));
    throw error;
  }
}

/** Cancel undelivered legacy reminders on upgrade. Keep delivered and read history intact. */
export async function retireMeetingNotifications(db: Db): Promise<void> {
  (await withWriteTransaction(db, async () => {
    (await db.prepare("UPDATE meeting_notification_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL WHERE state IN ('queued','leased') OR (state='finished' AND id IN (SELECT job_id FROM meeting_notification_outbox WHERE state='pending'))").run());
    (await db.prepare("UPDATE meeting_notification_outbox SET state='cancelled' WHERE state='pending'").run());
  }));
}

export function startMeetingNotificationWorker(db: Db, clock = Date.now): () => void {
  const pump = async () => {
    for(let i=0;i<16;i++){
      const now=clock();
      try {
        const delivered=(await runNotificationOutbox(db,now));
        const job=(await claimNotificationJob(db,now));
        if(job) (await executeNotificationJob(db,job,now));
        if(!job&&!delivered) break;
      } catch(error) {
        console.error('组会提醒处理失败，由持久化任务稍后重试。',error);
        break;
      }
    }
  };
  // Give HTTP startup the first turn, including with a backlog and document indexing enabled.
  const first=setTimeout(pump,0).unref();
  const timer=setInterval(pump,10_000).unref();
  return ()=>{clearTimeout(first);clearInterval(timer);};
}
