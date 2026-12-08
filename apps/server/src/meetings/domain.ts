import { randomUUID } from 'node:crypto';
import { AppError, type AuthUser, type MeetingAccessChange, type MeetingGroup, type MeetingGroupAccess, type MeetingSubject } from '@knowpilot/shared';
import { withWriteTransaction, type Db } from '../db/index.ts';

function required(value: unknown, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new AppError('invalid_argument', '请输入有效的名称或编号。');
  return value.trim();
}
function missing(): never { throw new AppError('not_found', '无法访问此组会对象。'); }

async function audit(db: Db, actor: string, group: string, action: string, target: object) {
  (await db.prepare('INSERT INTO meeting_access_audit(actor_id,group_id,action,target_json,created_at) VALUES (?,?,?,?,?)')
    .run(actor, group, action, JSON.stringify(target), new Date().toISOString()));
}
export async function createMeetingGroup(db: Db, actor: string, input: unknown): Promise<MeetingGroup> {
  const name = required(input, 120);
  return (await withWriteTransaction(db, async () => {
    if ((await db.prepare('SELECT 1 FROM meeting_groups WHERE name=?').get(name))) throw new AppError('invalid_argument', '该组名已存在。', { httpStatus: 409 });
    const id = randomUUID();
    (await db.prepare('INSERT INTO meeting_groups VALUES (?,?)').run(id,name));
    (await audit(db,actor,id,'group.create',{ name }));
    return {id,name};
  }));
}

export async function listMeetingGroups(db: Db, user: AuthUser): Promise<MeetingGroupAccess[]> {
  const rows = (await db.prepare(`SELECT g.id,g.name,coalesce(m.can_create_series,0) AS can_create
    FROM meeting_groups g LEFT JOIN meeting_memberships m ON m.group_id=g.id AND m.user_id=?
    WHERE ? OR m.user_id IS NOT NULL ORDER BY g.name`).all(user.id, Number(user.role === 'admin')));
  return rows.map(row => ({ id: String(row.id), name: String(row.name), canCreateSeries: row.can_create === 1 }));
}
export async function listMeetingSubjects(db: Db, viewerId: string, group: string): Promise<MeetingSubject[]> {
  if (!(await db.prepare('SELECT 1 FROM meeting_subject_access WHERE viewer_id=? AND group_id=?').get(viewerId,group))) missing();
  return (await db.prepare("SELECT group_id AS \"groupId\",student_id AS \"studentId\",relationship FROM meeting_subject_access WHERE viewer_id=? AND group_id=? ORDER BY student_id")
    .all(viewerId,group)) as unknown as MeetingSubject[];
}

/**
 * The repository projects stored rows as r(group_id, owner_id, mentor_visible).
 * mentor_visible must be derived from the persisted publication state in SQL.
 * Bind only the authenticated viewer id; the query filters candidates before fetching content.
 */
export const MEETING_RECORD_VISIBLE = `EXISTS (
  SELECT 1 FROM meeting_subject_access a
   WHERE a.group_id=r.group_id AND a.student_id=r.owner_id AND a.viewer_id=?
     AND (a.relationship='owner' OR r.mentor_visible=1)
)`;

export async function assertActiveMeetingMember(db: Db, group: string, userId: string): Promise<void> {
  if (!(await db.prepare("SELECT 1 FROM meeting_memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.user_id=? AND m.active=1 AND u.status='active'").get(group,userId))) missing();
}
export async function assertSeriesManager(db: Db, group: string, series: string, userId: string): Promise<void> {
  (await assertActiveMeetingMember(db,group,userId));
  if (!(await db.prepare('SELECT 1 FROM meeting_series_managers WHERE group_id=? AND series_id=? AND user_id=?').get(group,series,userId))) missing();
}
// Called inside the series-creation transaction; a later failure rolls back identity and owner together.
export async function createSeriesScope(db: Db, group: string, series: string, managerId: string): Promise<void> {
  if (!(await db.prepare("SELECT 1 FROM meeting_memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.user_id=? AND m.active=1 AND m.can_create_series=1 AND u.status='active'").get(group,managerId))) missing();
  (await db.prepare('INSERT INTO meeting_series_scopes(id,group_id) VALUES (?,?)').run(series,group));
  (await db.prepare('INSERT INTO meeting_series_managers VALUES (?,?,?)').run(group,series,managerId));
}

function parseChange(body: Record<string,unknown>): MeetingAccessChange {
  if (typeof body.enabled !== 'boolean') throw new AppError('invalid_argument','请选择授权或撤销。');
  const enabled = body.enabled;
  switch (body.kind) {
    case 'series-creator': return { kind: body.kind, enabled, userId: required(body.userId) };
    case 'membership': return { kind: body.kind, enabled, userId: required(body.userId) };
    case 'mentorship': return { kind: body.kind, enabled, mentorId: required(body.mentorId), studentId: required(body.studentId) };
    case 'manager': return { kind: body.kind, enabled, seriesId: required(body.seriesId), userId: required(body.userId) };
    default: throw new AppError('invalid_argument','未知授权类型。');
  }
}

export async function changeMeetingAccess(db: Db, actor: string, group: string, body: Record<string,unknown>): Promise<void> {
  const change = parseChange(body);
  (await withWriteTransaction(db, async () => {
    if (!(await db.prepare('SELECT 1 FROM meeting_groups WHERE id=?').get(group))) missing();
    switch (change.kind) {
      case 'series-creator':
        (await assertActiveMeetingMember(db,group,change.userId));
        (await db.prepare('UPDATE meeting_memberships SET can_create_series=? WHERE group_id=? AND user_id=?').run(Number(change.enabled),group,change.userId));
        break;
      case 'membership': {
        const user = (await db.prepare('SELECT status FROM users WHERE id=?').get(change.userId));
        if (!user || (change.enabled && user.status !== 'active')) missing();
        if (change.enabled) {
          (await db.prepare('INSERT INTO meeting_memberships(group_id,user_id,active) VALUES (?,?,1) ON CONFLICT(group_id,user_id) DO UPDATE SET active=1')
            .run(group,change.userId));
        } else {
          (await db.prepare('UPDATE meeting_memberships SET active=0,can_create_series=0 WHERE group_id=? AND user_id=?').run(group,change.userId));
        }
        if (!change.enabled) {
          (await db.prepare('DELETE FROM meeting_series_managers WHERE group_id=? AND user_id=?').run(group,change.userId));
          (await db.prepare('DELETE FROM meeting_mentor_assignments WHERE group_id=? AND (mentor_id=? OR student_id=?)').run(group,change.userId,change.userId));
        }
        break;
      }
      case 'mentorship':
        if (change.enabled) {
          (await assertActiveMeetingMember(db,group,change.mentorId));
          (await assertActiveMeetingMember(db,group,change.studentId));
          if (!(await db.prepare("SELECT 1 FROM users m,users s WHERE m.id=? AND m.role='mentor' AND s.id=? AND s.role='member'").get(change.mentorId,change.studentId))) {
            throw new AppError('invalid_argument','指导关系需要在组导师和学生。');
          }
          (await db.prepare("INSERT INTO meeting_mentor_assignments VALUES (?,?,?) ON CONFLICT DO NOTHING").run(group,change.mentorId,change.studentId));
        } else (await db.prepare('DELETE FROM meeting_mentor_assignments WHERE group_id=? AND mentor_id=? AND student_id=?').run(group,change.mentorId,change.studentId));
        break;
      case 'manager':
        if (change.enabled) {
          (await assertActiveMeetingMember(db,group,change.userId));
          if (!(await db.prepare('SELECT 1 FROM meeting_series_scopes WHERE group_id=? AND id=?').get(group,change.seriesId))) missing();
          (await db.prepare("INSERT INTO meeting_series_managers VALUES (?,?,?) ON CONFLICT DO NOTHING").run(group,change.seriesId,change.userId));
        } else (await db.prepare('DELETE FROM meeting_series_managers WHERE group_id=? AND series_id=? AND user_id=?').run(group,change.seriesId,change.userId));
        break;
    }
    (await audit(db,actor,group,'access.' + change.kind,change));
  }));
}
