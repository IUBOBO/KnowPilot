import type { MeetingReminderKind, MeetingReminderPreferences } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { currentCycle } from '../progress/cycles.ts';
import { occurrenceAt } from '../schedule/calendar.ts';
import { preferenceFor } from './preferences.ts';
import type { ProgressCycle } from '../progress/cycles.ts';

export const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RECORD_WINDOW = 14 * DAY;
const PREPARATION_WINDOW = 7 * DAY;

export interface ReminderTarget {
  kind: MeetingReminderKind;
  recipient: string;
  series_id: string;
  sequence_no: number;
  occurrence_id: string | null;
}
interface Occurrence {
  id: string;
  series_id: string;
  sequence_no: number;
  starts_at: string;
  held_at: string | null;
  status: string;
  submission_open: number;
}
interface Series { id: string; title: string; time_zone: string }

type Student = { id: string };
const participantOccurrences = 'SELECT o.id,o.series_id,o.sequence_no,o.starts_at,o.held_at,o.status,o.submission_open ' +
  'FROM meeting_occurrences o JOIN meeting_participants p ON p.occurrence_id=o.id AND p.included=1 WHERE p.user_id=?';
const targetSeries = "SELECT s.id,s.title,sr.time_zone FROM meeting_series s JOIN meeting_schedule_rules sr ON sr.series_id=s.id AND sr.revision=s.revision";
const students = "SELECT u.id FROM meeting_series_scopes s JOIN meeting_memberships m ON m.group_id=s.group_id AND m.active=1 " +
  "JOIN users u ON u.id=m.user_id AND u.status='active' AND u.role='member' WHERE s.id=?";

export function localDaysAfter(start: string, timeZone: string, days: number): number {
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',hourCycle:'h23' });
  const pieces = Object.fromEntries(formatter.formatToParts(new Date(start)).map(x => [x.type,x.value]));
  const localDate = Date.parse(pieces['year']+'-'+pieces['month']+'-'+pieces['day']+'T00:00:00Z');
  const anchorDate = new Date(localDate+days*DAY).toISOString().slice(0,10);
  return Date.parse(occurrenceAt({anchorDate,timeZone,localTime:pieces['hour']+':'+pieces['minute']},0));
}

async function previousUpdate(db: Db, t: ReminderTarget): Promise<boolean> {
  return Boolean((await db.prepare("SELECT 1 FROM research_progress_updates WHERE series_id=? AND sequence_no=? AND owner_id=? AND state='visible' LIMIT 1")
    .get(t.series_id,t.sequence_no,t.recipient)));
}

async function dueForOccurrence(db: Db, t: ReminderTarget, o: Occurrence, prefs: MeetingReminderPreferences, now: number): Promise<number | null> {
  if (t.kind === 'record') {
    if (!prefs.record || o.status!=='held' || o.submission_open!==1 || !o.held_at || Date.parse(o.held_at)<=now-RECORD_WINDOW) return null;
    const confirmed = (await db.prepare("SELECT 1 FROM meeting_record_versions v JOIN meeting_submissions s ON s.occurrence_id=v.occurrence_id AND s.owner_id=v.owner_id " +
      "WHERE v.occurrence_id=? AND v.owner_id=? AND s.state='submitted' AND NOT EXISTS " +
      "(SELECT 1 FROM meeting_record_revocations r WHERE r.version_id=v.id) LIMIT 1").get(o.id,t.recipient));
    return confirmed ? null : Date.parse(o.held_at)+prefs.recordAfterHours*HOUR;
  }
  const starts = Date.parse(o.starts_at);
  return prefs.preparation && (o.status==='planned'||o.status==='rescheduled') && starts>now && starts<=now+PREPARATION_WINDOW
    ? starts-prefs.preparationBeforeHours*HOUR : null;
}

async function dueForProgress(db: Db, t: ReminderTarget, cycle: ProgressCycle | null, zone: string, prefs: MeetingReminderPreferences, now: number): Promise<number | null> {
  if (!prefs.progress || !cycle || cycle.sequence!==t.sequence_no || Date.parse(cycle.endsAt)<=now || (await previousUpdate(db,t))) return null;
  // The effective historical rule can have a different zone from the latest future rule.
  const rule = (await db.prepare('SELECT time_zone FROM meeting_schedule_rules WHERE series_id=? AND from_sequence<=? ORDER BY from_sequence DESC,revision DESC LIMIT 1')
    .get(t.series_id,t.sequence_no));
  const due = localDaysAfter(cycle.startsAt,String(rule?.['time_zone']??zone),prefs.progressAfterDays);
  return due<Date.parse(cycle.endsAt)?due:null;
}

export async function revalidateReminder(db: Db, t: ReminderTarget, now: number): Promise<number | null> {
  if (!(await db.prepare(students+' AND u.id=?').get(t.series_id,t.recipient))) return null;
  const prefs = (await preferenceFor(db,t.recipient));
  if (t.kind==='progress') {
    const series = (await db.prepare(targetSeries+' WHERE s.id=?').get(t.series_id)) as unknown as Series|undefined;
    return series ? (await dueForProgress(db,t,(await currentCycle(db,series.id,series.title,new Date(now))),series.time_zone,prefs,now)) : null;
  }
  const o = (await db.prepare(participantOccurrences+' AND o.id=? AND o.series_id=? AND o.sequence_no=?')
    .get(t.recipient,t.occurrence_id,t.series_id,t.sequence_no)) as unknown as Occurrence|undefined;
  return o ? (await dueForOccurrence(db,t,o,prefs,now)) : null;
}

export async function planReminders(db: Db, now: number): Promise<Array<ReminderTarget & { dueAt: number }>> {
  const pending: Array<ReminderTarget & { dueAt: number }> = [];
  const seriesList = (await db.prepare(targetSeries).all()) as unknown as Series[];
  const occurrenceWindow=db.prepare(participantOccurrences+" AND o.series_id=? AND ((o.status='held' AND o.submission_open=1 AND o.held_at>?) " +
    "OR (o.status IN ('planned','rescheduled') AND o.starts_at>? AND o.starts_at<=?))");
  const startsAfter=new Date(now).toISOString();
  const startsThrough=new Date(now+PREPARATION_WINDOW).toISOString();
  const heldAfter=new Date(now-RECORD_WINDOW).toISOString();
  for (const series of seriesList) {
    const cycle = (await currentCycle(db,series.id,series.title,new Date(now)));
    for (const student of (await db.prepare(students).all(series.id)) as unknown as Student[]) {
      const prefs = (await preferenceFor(db,student.id));
      if (cycle) {
        const t: ReminderTarget = {kind:'progress', recipient:student.id,series_id:series.id,sequence_no:cycle.sequence,occurrence_id:null};
        const dueAt = (await dueForProgress(db,t,cycle,series.time_zone,prefs,now));
        if (dueAt!==null) pending.push({...t,dueAt});
      }
      const occurrences=(await occurrenceWindow.all(student.id,series.id,heldAfter,startsAfter,startsThrough)) as unknown as Occurrence[];
      for (const o of occurrences) {
        const t: ReminderTarget = {kind:o.status==='held'?'record':'preparation',recipient:student.id,series_id:series.id,sequence_no:o.sequence_no,occurrence_id:o.id};
        const dueAt = (await dueForOccurrence(db,t,o,prefs,now));
        if (dueAt!==null) pending.push({...t,dueAt});
      }
    }
  }
  return pending;
}
