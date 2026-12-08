import { randomUUID } from 'node:crypto';
import { AppError, type MeetingOccurrence, type MeetingSchedule, type MeetingSeries, type MeetingWallClock } from '@knowpilot/shared';
import { withWriteTransaction, type Db } from '../../db/index.ts';
import { assertSeriesManager, createSeriesScope } from '../domain.ts';
import { activeOffset, invalid, occurrenceAt, wallClock } from './calendar.ts';

const SERIES = "SELECT s.id,c.group_id AS \"groupId\",s.title,s.revision,r.from_sequence AS \"fromSequence\",\n  r.anchor_date AS \"anchorDate\",r.local_time AS \"localTime\",r.time_zone AS \"timeZone\"\n  FROM meeting_series s JOIN meeting_series_scopes c ON c.id=s.id\n  JOIN meeting_schedule_rules r ON r.series_id=s.id AND r.revision=s.revision";
const OCCURRENCE = "SELECT id, series_id AS \"seriesId\",sequence_no AS sequence, revision,status,\n  original_at AS \"originalAt\",starts_at AS \"startsAt\",held_at AS \"heldAt\" FROM meeting_occurrences";
function missing(): never { throw new AppError('not_found','找不到可管理的组会。'); }
function conflict(message: string): never { throw new AppError('invalid_argument',message,{httpStatus:409}); }
function checkVersion(current: number, expected: unknown) {
  if (!Number.isSafeInteger(expected)) invalid('缺少有效的修订版本，请刷新。');
  if (current !== expected) conflict('组会已更新，请刷新后再操作。');
}
async function findSeries(db: Db, id: string): Promise<MeetingSeries> {
  return (await db.prepare(SERIES+' WHERE s.id=?').get(id)) as unknown as MeetingSeries ?? missing();
}
async function event(db: Db, series: string, occurrence: string|null, actor: string|null, kind:string, data:object, now: Date) {
  (await db.prepare('INSERT INTO meeting_schedule_events(series_id,occurrence_id,actor_id,kind,payload_json,created_at) VALUES (?,?,?,?,?,?)')
    .run(series,occurrence,actor,kind,JSON.stringify(data),now.toISOString()));
}
async function saveRule(db: Db, id: string, revision:number, from:number, rule:MeetingWallClock) {
  (await db.prepare('INSERT INTO meeting_schedule_rules VALUES (?,?,?,?,?,?)').run(id,revision,from,rule.anchorDate,rule.localTime,rule.timeZone));
}
async function generate(db: Db, series: MeetingSeries, now: Date) {
  const offset=activeOffset(series,now);
  for (const n of [offset,offset+1]) {
    const seq=series.fromSequence+n;
    const starts=occurrenceAt(series,n);
    const id=randomUUID();
    const added=(await db.prepare(`INSERT INTO meeting_occurrences(id,series_id,sequence_no,original_at,starts_at,status,rule_revision)
      VALUES (?,?,?,?,?,'planned',?) ON CONFLICT(series_id,sequence_no) DO NOTHING`).run(id,series.id,seq,starts,starts,series.revision));
    if (added.changes) (await event(db,series.id,id,null,'generate',{sequence:seq, startsAt:starts, ruleRevision:series.revision},now));
  }
}
export async function tickMeetingSchedule(db:Db,now=new Date()) {
  const ownsTransaction=!db.isTransaction;
  for(const {id} of (await db.prepare('SELECT id FROM meeting_series').all())) {
    const generateSeries=async ()=>(await generate(db,(await findSeries(db,String(id))),now));
    if(ownsTransaction) (await withWriteTransaction(db,generateSeries));
    else (await generateSeries());
  }
}
export async function createMeetingSeries(db:Db,group:string,actor:string,body:Record<string,unknown>,now=new Date()) {
  const rule=wallClock(body);
  if(typeof body.title!=='string' || !body.title.trim() || body.title.length>120) invalid('请输入不超过 120 字的系列名称。');
  const title=body.title.trim();
  return (await withWriteTransaction(db,async ()=>{
    const id=randomUUID();
    (await createSeriesScope(db,group,id,actor));
    (await db.prepare('INSERT INTO meeting_series(id,title,created_at) VALUES (?,?,?)').run(id,title,now.toISOString()));
    (await saveRule(db,id,1,0,rule));
    (await event(db,id,null,actor,'create',{title,...rule},now));
    const series=(await findSeries(db,id));
    (await generate(db,series,now));
    return series;
  }));
}
export async function managedSchedules(db:Db,group:string,actor:string):Promise<MeetingSeries[]> {
  return (await db.prepare(SERIES+` JOIN meeting_series_managers mgr ON mgr.series_id=s.id AND mgr.group_id=c.group_id
    JOIN meeting_memberships m ON m.group_id=mgr.group_id AND m.user_id=mgr.user_id
    WHERE c.group_id=? AND mgr.user_id=? AND m.active=1 ORDER BY s.title,s.id`).all(group,actor)) as unknown as MeetingSeries[];
}
export async function readSchedule(db:Db,group:string,id:string,actor:string):Promise<MeetingSchedule> {
  return (await withWriteTransaction(db,async ()=>{
    (await assertSeriesManager(db,group,id,actor));
    return {series:(await findSeries(db,id)),occurrences:(await db.prepare(OCCURRENCE+' WHERE series_id=? ORDER BY sequence_no').all(id)) as unknown as MeetingOccurrence[]};
  }));
}
export async function changeRule(db:Db,group:string,id:string,actor:string,body:Record<string,unknown>,now=new Date()) {
  return (await withWriteTransaction(db,async ()=>{
    (await assertSeriesManager(db,group,id,actor));
    const old=(await findSeries(db,id));
    checkVersion(old.revision,body.expectedRevision);
    if(body.confirmed!==true) invalid('长期改期需要负责人明确确认。');
    const rule=wallClock(body);
    if(occurrenceAt(rule,0)<=now.toISOString()) invalid('新规则必须从未来开始。');
    const current=activeOffset(old,now);
    const offset=occurrenceAt(old,current)>now.toISOString()?current:current+1;
    const from=old.fromSequence+offset;
    const revision=old.revision+1;
    (await saveRule(db,id,revision,from,rule));
    (await db.prepare('UPDATE meeting_series SET revision=? WHERE id=?').run(revision,id));
    for(const row of (await db.prepare("SELECT id,sequence_no FROM meeting_occurrences WHERE series_id=? AND sequence_no>=? AND status='planned' AND starts_at>?").all(id,from,now.toISOString()))) {
      (await db.prepare('UPDATE meeting_occurrences SET starts_at=?,revision=revision+1,rule_revision=? WHERE id=?')
        .run(occurrenceAt(rule,Number(row.sequence_no)-from),revision,String(row.id)));
    }
    (await event(db,id,null,actor,'rule',{revision,from,...rule},now));
    (await generate(db,(await findSeries(db,id)),now));
    return (await findSeries(db,id));
  }));
}
export async function changeOccurrence(db:Db,group:string,series:string,id:string,actor:string,body:Record<string,unknown>,now=new Date()) {
  return (await withWriteTransaction(db,async ()=>(await changeOccurrenceInTransaction(db,group,series,id,actor,body,now))));
}
export async function changeOccurrenceInTransaction(db:Db,group:string,series:string,id:string,actor:string,body:Record<string,unknown>,now=new Date()) {
    if (!db.isTransaction) throw new Error('组会变更需要写事务');
    (await assertSeriesManager(db,group,series,actor));
    const row=(await db.prepare(OCCURRENCE+' WHERE series_id=? AND id=?').get(series,id)) as unknown as MeetingOccurrence|undefined;
    if(!row) return missing();
    checkVersion(row.revision,body.expectedRevision);
    if(row.status==='held'||row.status==='cancelled') conflict('已召开或已取消的场次不能再次修改。');
    let starts=row.startsAt;
    let status:MeetingOccurrence['status'];
    switch(body.action){
      case 'hold':
        if(starts>now.toISOString()) conflict('计划时间尚未到，不能确认已召开。');
        status='held'; break;
      case 'cancel': status='cancelled'; break;
      case 'reschedule':
        starts=occurrenceAt(wallClock({...body,anchorDate:body.date}),0);
        if(starts<=now.toISOString()) invalid('改期时间必须在未来。');
        status='rescheduled'; break;
      default: return invalid('未知的组会操作。');
    }
    const heldAt=status==='held' ? now.toISOString() : null;
    (await db.prepare('UPDATE meeting_occurrences SET status=?,starts_at=?,held_at=?,revision=revision+1 WHERE id=?').run(status,starts,heldAt,id));
    (await event(db,series,id,actor,status,{before:row.startsAt,after:starts,revision:row.revision+1},now));
    return {...row,status,startsAt:starts,heldAt,revision:row.revision+1};
}
