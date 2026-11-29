import type { MeetingReminderKind, MeetingReminderPreferences } from './types.ts';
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

function previousUpdate(db: Db, t: ReminderTarget): boolean {
  return Boolean(db.prepare("SELECT 1 FROM research_progress_updates WHERE series_id=? AND sequence_no=? AND owner_id=? AND state='visible' LIMIT 1")
    .get(t.series_id,t.sequence_no,t.recipient));
}

function dueForOccurrence(db: Db, t: ReminderTarget, o: Occurrence, prefs: MeetingReminderPreferences, now: number): number | null {
  if (t.kind === 'record') {
    if (!prefs.record || o.status!=='held' || o.submission_open!==1 || !o.held_at || Date.parse(o.held_at)<=now-RECORD_WINDOW) return null;
    const confirmed = db.prepare("SELECT 1 FROM meeting_record_versions v JOIN meeting_submissions s ON s.occurrence_id=v.occurrence_id AND s.owner_id=v.owner_id " +
      "WHERE v.occurrence_id=? AND v.owner_id=? AND s.state='submitted' AND NOT EXISTS " +
      "(SELECT 1 FROM meeting_record_revocations r WHERE r.version_id=v.id) LIMIT 1").get(o.id,t.recipient);
    return confirmed ? null : Date.parse(o.held_at)+prefs.recordAfterHours*HOUR;
  }
  const starts = Date.parse(o.starts_at);
  return prefs.preparation && (o.status==='planned'||o.status==='rescheduled') && starts>now && starts<=now+PREPARATION_WINDOW
    ? starts-prefs.preparationBeforeHours*HOUR : null;
}

function dueForProgress(db: Db, t: ReminderTarget, cycle: ProgressCycle | null, zone: string, prefs: MeetingReminderPreferences, now: number): number | null {
  if (!prefs.progress || !cycle || cycle.sequence!==t.sequence_no || Date.parse(cycle.endsAt)<=now || previousUpdate(db,t)) return null;
  // The effective historical rule can have a different zone from the latest future rule.
  const rule = db.prepare('SELECT time_zone FROM meeting_schedule_rules WHERE series_id=? AND from_sequence<=? ORDER BY from_sequence DESC,revision DESC LIMIT 1')
    .get(t.series_id,t.sequence_no);
  const due = localDaysAfter(cycle.startsAt,String(rule?.['time_zone']??zone),prefs.progressAfterDays);
  return due<Date.parse(cycle.endsAt)?due:null;
}

function included(db: Db, occurrence: string, user: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM meeting_participants WHERE occurrence_id=? AND user_id=? AND included=1').get(occurrence,user));
}

export function revalidateReminder(db: Db, t: ReminderTarget, now: number): number | null {
  if (!db.prepare(students+' AND u.id=?').get(t.series_id,t.recipient)) return null;
  const prefs = preferenceFor(db,t.recipient);
  if (t.kind==='progress') {
    const series = db.prepare(targetSeries+' WHERE s.id=?').get(t.series_id) as unknown as Series|undefined;
    return series ? dueForProgress(db,t,currentCycle(db,series.id,series.title,new Date(now)),series.time_zone,prefs,now) : null;
  }
  const o = db.prepare('SELECT * FROM meeting_occurrences WHERE id=? AND series_id=? AND sequence_no=?')
    .get(t.occurrence_id,t.series_id,t.sequence_no) as unknown as Occurrence|undefined;
  return o && included(db,o.id,t.recipient) ? dueForOccurrence(db,t,o,prefs,now) : null;
}

export function planReminders(db: Db, now: number): Array<ReminderTarget & { dueAt: number }> {
  const pending: Array<ReminderTarget & { dueAt: number }> = [];
  const seriesList = db.prepare(targetSeries).all() as unknown as Series[];
  for (const series of seriesList) {
    const cycle = currentCycle(db,series.id,series.title,new Date(now));
    const occurrences = db.prepare("SELECT * FROM meeting_occurrences WHERE series_id=? AND ((status='held' AND submission_open=1 AND held_at>?) " +
      "OR (status IN ('planned','rescheduled') AND starts_at>? AND starts_at<=?))")
      .all(series.id,new Date(now-RECORD_WINDOW).toISOString(),new Date(now).toISOString(),new Date(now+PREPARATION_WINDOW).toISOString()) as unknown as Occurrence[];
    for (const student of db.prepare(students).all(series.id) as unknown as Student[]) {
      const prefs = preferenceFor(db,student.id);
      if (cycle) {
        const t: ReminderTarget = {kind:'progress', recipient:student.id,series_id:series.id,sequence_no:cycle.sequence,occurrence_id:null};
        const dueAt = dueForProgress(db,t,cycle,series.time_zone,prefs,now);
        if (dueAt!==null) pending.push({...t,dueAt});
      }
      for (const o of occurrences) {
        if (!included(db,o.id,student.id)) continue;
        const t: ReminderTarget = {kind:o.status==='held'?'record':'preparation',recipient:student.id,series_id:series.id,sequence_no:o.sequence_no,occurrence_id:o.id};
        const dueAt = dueForOccurrence(db,t,o,prefs,now);
        if (dueAt!==null) pending.push({...t,dueAt});
      }
    }
  }
  return pending;
}
