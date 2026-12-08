import { AppError } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { activeOffset, occurrenceAt } from '../schedule/calendar.ts';

export interface ProgressCycle { seriesId:string; sequence:number; title:string; startsAt:string; endsAt:string }
type Rule = { fromSequence:number; anchorDate:string; localTime:string; timeZone:string };
async function rulesFor(db:Db,series:string):Promise<Rule[]> {
  return (await db.prepare("SELECT r.from_sequence AS \"fromSequence\",r.anchor_date AS \"anchorDate\",r.local_time AS \"localTime\",r.time_zone AS \"timeZone\"\n    FROM meeting_schedule_rules r WHERE r.series_id=? AND NOT EXISTS (\n      SELECT 1 FROM meeting_schedule_rules newer WHERE newer.series_id=r.series_id\n        AND newer.from_sequence=r.from_sequence AND newer.revision>r.revision\n    ) ORDER BY r.from_sequence DESC").all(series)) as unknown as Rule[];
}
function nextRule(rules:Rule[],sequence:number):Rule|undefined {
  return rules.findLast(rule=>rule.fromSequence>sequence);
}
function cycleWindow(rules:Rule[],rule:Rule,seriesId:string,title:string,sequence:number):ProgressCycle {
  const offset=sequence-rule.fromSequence;
  const upcoming=nextRule(rules,sequence);
  return {seriesId,title,sequence,startsAt:occurrenceAt(rule,offset),
    endsAt:upcoming?.fromSequence===sequence+1?occurrenceAt(upcoming,0):occurrenceAt(rule,offset+1)};
}
export async function cycleForSequence(db:Db,seriesId:string,title:string,sequence:number):Promise<ProgressCycle|null> {
  const rules=(await rulesFor(db,seriesId));
  const rule=rules.find(candidate=>candidate.fromSequence<=sequence);
  return rule?cycleWindow(rules,rule,seriesId,title,sequence):null;
}
export async function currentCycle(db:Db,seriesId:string,title:string,now:Date):Promise<ProgressCycle|null> {
  const rules=(await rulesFor(db,seriesId));
  const timestamp=now.toISOString();
  const rule=rules.find(candidate=>occurrenceAt(candidate,0)<=timestamp);
  if(!rule)return null;
  let offset=activeOffset(rule,now);
  if(occurrenceAt(rule,offset)>timestamp)offset--;
  // Keep the prior period open until the effective (latest) revision of the next anchor.
  const upcoming=nextRule(rules,rule.fromSequence);
  if(upcoming)offset=Math.min(offset,upcoming.fromSequence-rule.fromSequence-1);
  return offset<0?null:cycleWindow(rules,rule,seriesId,title,rule.fromSequence+offset);
}
export async function subject(db:Db,series:string,owner:string,viewer:string){
  const row=(await db.prepare("SELECT s.title,g.group_id AS \"groupId\",m.active AS active,a.relationship\n    FROM meeting_series s JOIN meeting_series_scopes g ON g.id=s.id\n    JOIN meeting_subject_access a ON a.group_id=g.group_id\n    JOIN meeting_memberships m ON m.group_id=a.group_id AND m.user_id=a.student_id\n    JOIN users u ON u.id=a.student_id AND u.role='member'\n    WHERE s.id=? AND a.student_id=? AND a.viewer_id=?").get(series,owner,viewer));
  if(!row)throw new AppError('not_found','找不到可访问的进展。');
  return row;
}
export async function assertCurrent(db:Db,series:string,sequence:number,owner:string,now:Date){
  const row=(await subject(db,series,owner,owner));
  const cycle=(await currentCycle(db,series,String(row.title),now));
  if(!row.active||cycle?.sequence!==sequence)throw new AppError('invalid_argument','此周期当前不可更新。',{httpStatus:409});
  return {groupId:String(row.groupId),cycle};
}
