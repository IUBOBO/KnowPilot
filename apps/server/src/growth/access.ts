import { AppError, canManageGrowthArchive, hasPermission, type AuthUser, type GrowthPerson } from '@knowpilot/shared';
import { findUserById, toAuthUser } from '../auth/users.ts';
import type { Db } from '../db/index.ts';

export function invalid(message: string): never {
  throw new AppError('invalid_argument', message);
}
export function conflict(message: string): never {
  throw new AppError('invalid_argument', message, { httpStatus: 409 });
}
export function denied(): never {
  throw new AppError('permission_denied', '当前账号没有这项操作权限。');
}
export function absent(): never {
  throw new AppError('not_found', '该档案或材料当前不可访问。');
}
export function field(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    invalid('请检查' + label + '，最多 ' + max + ' 字。');
  return value.trim();
}
export function actorUser(db: Db, id: string): AuthUser {
  const row = findUserById(db, id);
  if (!row || row.status !== 'active') denied();
  return toAuthUser(row);
}
// Registered lab members can start archives without a meeting series. Explicit meeting
// scopes take precedence over the single-lab default, including after access is revoked.
export function peopleFor(db: Db, actor: AuthUser, id: string | null = null): GrowthPerson[] {
  return db
    .prepare(
      `WITH candidates AS (
    SELECT p.*, CASE
      WHEN $role='admin' THEN 'admin'
      WHEN p.user_id=$actor THEN 'self'
      WHEN $role='mentor' AND (EXISTS(SELECT 1 FROM meeting_subject_access a WHERE a.student_id=p.user_id AND a.viewer_id=$actor AND a.relationship='mentor')
        OR (coalesce(p.group_id,u.group_id) IS $lab AND NOT EXISTS(SELECT 1 FROM meeting_memberships m WHERE m.user_id=p.user_id))) THEN 'mentor'
      WHEN EXISTS(SELECT 1 FROM growth_recorders r WHERE r.person_id=p.id AND r.user_id=$actor) THEN 'recorder' END AS access
    FROM people p LEFT JOIN users u ON u.id=p.user_id
    WHERE ($id IS NULL OR p.id=$id) AND (p.user_id IS NULL OR (u.role='member' AND (u.status='active' OR $role='admin'))))
    SELECT id,name,access,CASE WHEN $sensitive OR user_id=$actor THEN student_no END AS studentNo,
      coalesce((SELECT g.cohort FROM growth_archives a JOIN growth_programs g ON g.id=a.program_id WHERE a.person_id=c.id AND c.access<>'recorder'),
        CASE WHEN student_no GLOB '[0-9][0-9][0-9][0-9]*' THEN substr(student_no,3,2) END) AS grade,
      (SELECT g.degree FROM growth_archives a JOIN growth_programs g ON g.id=a.program_id WHERE a.person_id=c.id AND c.access<>'recorder') AS degree,
      CASE WHEN access<>'recorder' THEN (SELECT direction FROM theses t WHERE t.person_id=c.id AND deleted_at IS NULL ORDER BY updated_at DESC,id LIMIT 1) END AS direction
    FROM candidates c WHERE access IS NOT NULL ORDER BY name,student_no,id`,
    )
    .all({
      $actor: actor.id,
      $role: actor.role,
      $lab: actor.groupId,
      $id: id,
      $sensitive: Number(hasPermission(actor.role, 'people.read.sensitive')),
    }) as unknown as GrowthPerson[];
}
export function personFor(db: Db, actor: AuthUser, id: string, allowRecord = false) {
  const p = peopleFor(db, actor, id)[0];
  if (!p || (!allowRecord && p.access === 'recorder')) absent();
  return p;
}
export function recorderOptions(db: Db, actor: AuthUser, id: string) {
  if (!canManageGrowthArchive(personFor(db, actor, id))) denied();
  // An administrator may manage a student in another lab. Their recorder options
  // must still be scoped to that student's lab, just like a mentor's normal list.
  const lab = actor.role === 'admin'
    ? db.prepare('SELECT coalesce(p.group_id,u.group_id) AS lab FROM people p LEFT JOIN users u ON u.id=p.user_id WHERE p.id=?').get(id)!.lab
    : actor.groupId;
  return db
    .prepare(
      `SELECT u.id,u.display_name AS name,u.username,EXISTS(SELECT 1 FROM growth_recorders r WHERE r.person_id=? AND r.user_id=u.id) AS assigned
    FROM users u WHERE u.status='active' AND u.role='member' AND u.id IS NOT (SELECT user_id FROM people WHERE id=?)
    AND u.group_id IS ? ORDER BY u.display_name,u.username`,
    )
    .all(id, id, lab ?? null);
}
export function setRecorder(db: Db, actor: AuthUser, id: string, body: Record<string, unknown>) {
  if (
    typeof body.userId !== 'string' ||
    typeof body.enabled !== 'boolean' ||
    !recorderOptions(db, actor, id).some((x) => x.id === body.userId)
  )
    invalid('请选择可指定的记录人。');
  if (body.enabled) db.prepare('INSERT OR IGNORE INTO growth_recorders VALUES(?,?)').run(id, body.userId);
  else db.prepare('DELETE FROM growth_recorders WHERE person_id=? AND user_id=?').run(id, body.userId);
}
