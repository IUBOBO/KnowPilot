import { AppError } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { activeOffset, occurrenceAt } from '../schedule/calendar.ts';

export interface ProgressCycle { seriesId:string; sequence:number; title:string; startsAt:string; endsAt:string }
type Rule = { fromSequence:number; anchorDate:string; localTime:string; timeZone:string };
function rulesFor(db:Db,series:string):Rule[] {
  return db.prepare(`SELECT from_sequence AS fromSequence,anchor_date AS anchorDate,local_time AS localTime,time_zone AS timeZone
    FROM meeting_schedule_rules WHERE series_id=? ORDER BY from_sequence DESC,revision DESC`).all(series) as unknown as Rule[];
}
export function currentCycle(db:Db,seriesId:string,title:string,now:Date):ProgressCycle|null {
  const rules=rulesFor(db,seriesId);
  const rule=rules.find(r=>occurrenceAt(r,0)<=now.toISOString());
  if(!rule)return null;
  let offset=activeOffset(rule,now);
  if(occurrenceAt(rule,offset)>now.toISOString())offset--;
  if(offset<0)return null;
  // An earlier rule stops at the next rule's effective sequence even if its new anchor moved later.
  const upcoming=rules.filter(r=>r.fromSequence>rule.fromSequence)
    .reduce<Rule|undefined>((a,r)=>!a||r.fromSequence<a.fromSequence?r:a,undefined);
  if(upcoming)offset=Math.min(offset,upcoming.fromSequence-rule.fromSequence-1);
  return {seriesId,title,sequence:rule.fromSequence+offset,startsAt:occurrenceAt(rule,offset),
    endsAt:upcoming && rule.fromSequence+offset+1===upcoming.fromSequence?occurrenceAt(upcoming,0):occurrenceAt(rule,offset+1)};
}
export function subject(db:Db,series:string,owner:string,viewer:string){
  const row=db.prepare(`SELECT s.title,g.group_id AS groupId,m.active AS active,a.relationship
    FROM meeting_series s JOIN meeting_series_scopes g ON g.id=s.id
    JOIN meeting_subject_access a ON a.group_id=g.group_id
    JOIN meeting_memberships m ON m.group_id=a.group_id AND m.user_id=a.student_id
    JOIN users u ON u.id=a.student_id AND u.role='member'
    WHERE s.id=? AND a.student_id=? AND a.viewer_id=?`).get(series,owner,viewer);
  if(!row)throw new AppError('not_found','找不到可访问的进展。');
  return row;
}
export function assertCurrent(db:Db,series:string,sequence:number,owner:string,now:Date){
  const row=subject(db,series,owner,owner);
  const cycle=currentCycle(db,series,String(row.title),now);
  if(!row.active||cycle?.sequence!==sequence)throw new AppError('invalid_argument','此周期当前不可更新。',{httpStatus:409});
  return {groupId:String(row.groupId),cycle};
}
