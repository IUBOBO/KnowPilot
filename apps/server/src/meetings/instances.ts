import { AppError, type MeetingInstance, type MeetingInstanceDetail, type MeetingParticipant, type MeetingPerson } from '@knowpilot/shared';
import { withWriteTransaction, type Db } from '../db/index.ts';
import { assertActiveMeetingMember } from './domain.ts';

const projection = `WITH viewer(id) AS (VALUES (?)), scoped AS (
 SELECT o.id,o.series_id seriesId,o.sequence_no sequence,o.revision,o.status,o.original_at originalAt,o.starts_at startsAt,
 o.held_at heldAt,s.group_id groupId,t.title,r.time_zone timeZone,o.submission_open submissionOpen,
 (m.active=1 AND mgr.user_id IS NOT NULL) managing,
 (p.included=1 AND m.active=1 AND o.submission_open=1 AND o.status='held') canSubmit,
 (p.included=1 AND (m.active=1 OR o.status IN ('cancelled','held'))) participating
 FROM viewer JOIN users u ON u.id=viewer.id AND u.status='active'
 CROSS JOIN meeting_occurrences o JOIN meeting_series_scopes s ON s.id=o.series_id
 JOIN meeting_series t ON t.id=s.id JOIN meeting_schedule_rules r ON r.series_id=s.id AND r.revision=o.rule_revision
 LEFT JOIN meeting_memberships m ON m.group_id=s.group_id AND m.user_id=u.id
 LEFT JOIN meeting_series_managers mgr ON mgr.group_id=s.group_id AND mgr.series_id=s.id AND mgr.user_id=u.id
 LEFT JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=u.id
) SELECT * FROM scoped WHERE (managing OR participating)`;

function normalize(row: Record<string, unknown>): MeetingInstance {
  const { participating: _internal, managing, canSubmit, submissionOpen, ...data } = row;
  return { ...data, managing: Boolean(managing), submissionOpen: Boolean(submissionOpen), canSubmit: Boolean(canSubmit) } as MeetingInstance;
}
async function instance(db: Db, id: string, viewer: string): Promise<MeetingInstance> {
  const row = (await db.prepare(projection + ' AND id=?').get(viewer,id));
  if (!row) throw new AppError('not_found','这场组会不存在或不可访问。');
  return normalize(row);
}
export async function listInstances(db: Db, viewer: string) {
  return (await db.prepare(projection+' ORDER BY startsAt DESC,id').all(viewer)).map(normalize);
}
export async function instanceDetail(db: Db, id: string, viewer: string): Promise<MeetingInstanceDetail> {
  return (await withWriteTransaction(db,async ()=>(await readDetail(db,id,viewer))));
}
async function readDetail(db: Db, id: string, viewer: string): Promise<MeetingInstanceDetail> {
  const meeting = (await instance(db,id,viewer));
  const members = (await db.prepare('SELECT user_id userId,display_name name,included,origin FROM meeting_participants WHERE occurrence_id=?' +
    (meeting.managing ? '' : ' AND user_id=?') + ' ORDER BY name,user_id').all(...(meeting.managing ? [id] : [id,viewer])));
  const candidates = meeting.managing ? (await db.prepare(`SELECT u.id,u.display_name name FROM meeting_memberships m JOIN users u ON m.user_id=u.id
    WHERE m.group_id=? AND m.active=1 AND u.status='active' ORDER BY name,u.id`).all(meeting.groupId)) : [];
  return { meeting, participants: members.map(m=>({...m,included:Boolean(m.included)})) as MeetingParticipant[], candidates: candidates as unknown as MeetingPerson[] };
}
// Call in the same write transaction as any submission mutation.
export async function assertSubmissionOpen(db: Db, occurrenceId: string, actor: string): Promise<void> {
  if (!(await instance(db,occurrenceId,actor)).canSubmit) throw new AppError('permission_denied','会后提交尚未开放或你不在本场参与名单中。');
}
export async function editInstance(db: Db,id:string,actor:string,body:Record<string,unknown>) {
  return (await withWriteTransaction(db,async ()=>{
    const meeting = (await instance(db,id,actor));
    if(!meeting.managing) throw new AppError('permission_denied','仅本系列负责人可以管理场次。');
    if(meeting.revision!==body.expectedRevision) throw new AppError('invalid_argument','场次已更新，请刷新再试。',{httpStatus:409});
    if(typeof body.enabled!=='boolean') throw new AppError('invalid_argument','请指定启用或停用。');
    const enabled=Number(body.enabled);
    let target: string|null=null;
    if(body.action==='window'){
      if(meeting.status!=='held') throw new AppError('invalid_argument','请先确认已召开。',{httpStatus:409});
      if(meeting.submissionOpen===body.enabled) return (await readDetail(db,id,actor));
      (await db.prepare('UPDATE meeting_occurrences SET submission_open=? WHERE id=?').run(enabled,id));
    } else if(body.action==='participant' && typeof body.userId==='string'){
      if(meeting.status==='cancelled') throw new AppError('invalid_argument','已取消场次不能修改名单。',{httpStatus:409});
      target=body.userId;
      const prior=(await db.prepare('SELECT included FROM meeting_participants WHERE occurrence_id=? AND user_id=?').get(id,target));
      if(body.enabled) (await assertActiveMeetingMember(db,meeting.groupId,target));
      if((prior?.included??0)===enabled) return (await readDetail(db,id,actor));
      (await db.prepare(`INSERT INTO meeting_participants SELECT ?,id,display_name,?,'invited' FROM users WHERE id=?
        ON CONFLICT(occurrence_id,user_id) DO UPDATE SET included=excluded.included`).run(id,enabled,target));
    } else throw new AppError('invalid_argument','未知场次操作。');
    (await db.prepare('UPDATE meeting_occurrences SET revision=revision+1 WHERE id=?').run(id));
    (await db.prepare('INSERT INTO meeting_schedule_events(series_id,occurrence_id,actor_id,kind,payload_json,created_at) VALUES(?,?,?,?,?,?)')
      .run(meeting.seriesId,id,actor,body.action,JSON.stringify({target,enabled:body.enabled,revision:meeting.revision+1}),new Date().toISOString()));
    return (await readDetail(db,id,actor));
  }));
}
