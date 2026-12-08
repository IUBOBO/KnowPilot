import { AppError } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { meetingReminderDefaults, meetingReminderRanges, type MeetingReminderPreferences } from '@knowpilot/shared';

export async function preferenceFor(db: Db, user: string): Promise<MeetingReminderPreferences> {
  const r = (await db.prepare('SELECT * FROM meeting_notification_preferences WHERE user_id=?').get(user));
  if (!r) return { ...meetingReminderDefaults };
  return {
    record: Boolean(r['record']),recordAfterHours:Number(r['record_hours']),
    progress: Boolean(r['progress']),progressAfterDays:Number(r['progress_days']),
    preparation: Boolean(r['preparation']),preparationBeforeHours:Number(r['preparation_hours']),
  };
}

function checkNumber(input: Record<string,unknown>, key: keyof typeof meetingReminderRanges): number {
  const [min,max]=meetingReminderRanges[key];
  const value=input[key];
  if (typeof value!=='number'||!Number.isInteger(value)||value<min||value>max) {
    throw new AppError('invalid_argument','提醒时间超出允许范围。');
  }
  return value;
}

export async function savePreferences(db: Db, user: string, input: Record<string,unknown>): Promise<MeetingReminderPreferences> {
  const {record,progress,preparation}=input;
  if(typeof record!=='boolean'||typeof progress!=='boolean'||typeof preparation!=='boolean') {
    throw new AppError('invalid_argument','请提供三项提醒的开关。');
  }
  const result={
    record,progress,preparation,
    recordAfterHours:checkNumber(input,'recordAfterHours'),
    progressAfterDays:checkNumber(input,'progressAfterDays'),
    preparationBeforeHours:checkNumber(input,'preparationBeforeHours'),
  };
  (await db.prepare('INSERT INTO meeting_notification_preferences VALUES (?,?,?,?,?,?,?) '+
    'ON CONFLICT(user_id) DO UPDATE SET record=excluded.record,record_hours=excluded.record_hours,progress=excluded.progress,'+
    'progress_days=excluded.progress_days,preparation=excluded.preparation,preparation_hours=excluded.preparation_hours')
    .run(user,Number(record),result.recordAfterHours,Number(progress),result.progressAfterDays,Number(preparation),result.preparationBeforeHours));
  return result;
}
