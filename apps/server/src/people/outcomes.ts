import { hasPermission, SUBMISSION_STATUS_LABELS, type AuthUser, type Person, type PersonOutcome } from '@knowpilot/shared';
import { scopePredicate, submissionScope } from '../auth/scope.ts';
import type { Db } from '../db/index.ts';
import { peopleFor } from '../growth/access.ts';

/** A text-only match is a review candidate, never a confirmed work. */
export async function personOutcomes(db: Db, person: Person, user: AuthUser): Promise<PersonOutcome[]> {
  const results: PersonOutcome[] = [];
  const archive = (await peopleFor(db, user, person.id))[0];
  const proofPerson = archive && archive.access !== 'recorder' ? person.id : null;
  // The proof is private to the growth archive. Only release the participation role.
  const proofJoin = (kind: '论文' | '专利', workId: string) => `LEFT JOIN (
    SELECT p.work_id, p.rank FROM growth_work_proofs p
    JOIN growth_files f ON f.id=p.file_id AND f.person_id=p.person_id AND f.withdrawn=0
    WHERE p.person_id=? AND p.kind='${kind}'
  ) proof ON proof.work_id=${workId}`;
  type Row = Omit<PersonOutcome, 'kind'|'role'|'confirmed'> & {
    linked: string | null; proofId?: string | null; rank?: number | null;
  };
  function add(kind: PersonOutcome['kind'], role: string, rows: Row[]) {
    for (const row of rows) {
      const direct = row.linked === person.id;
      const roles = direct ? [role] : [];
      if (row.proofId) {
        const contribution = kind === 'submission' ? '作者' : '发明人';
        roles.push(row.rank == null ? contribution : contribution + '（第 ' + row.rank + ' 位）');
      }
      results.push({
        id: row.id, kind, title: row.title, year: row.year,
        confirmed: roles.length > 0, role: roles.join('、') || role,
        status: kind === 'submission'
          ? SUBMISSION_STATUS_LABELS[row.status as keyof typeof SUBMISSION_STATUS_LABELS] ?? row.status
          : row.status,
      });
    }
  }
  if (hasPermission(user.role, 'submission.read.all')) {
    const scope = scopePredicate('s.user_id', submissionScope(user));
    add('submission', '投稿人', (await db.prepare(`SELECT s.id,s.title,s.status,coalesce(s.submitter_person_id,account.id) AS linked,proof.work_id AS "proofId",proof.rank,
      substr(coalesce((SELECT r.submitted_on FROM submission_rounds r WHERE r.submission_id=s.id ORDER BY round_no LIMIT 1),s.submitted_at),1,4) AS year
      FROM submissions s LEFT JOIN people account ON account.user_id=s.submitter_user_id
      ${proofJoin('论文','s.id')} WHERE s.deleted_at IS NULL AND ${scope.sql}
      AND (coalesce(s.submitter_person_id,account.id)=? OR proof.work_id IS NOT NULL
        OR (s.submitter_person_id IS NULL AND s.submitter_user_id IS NULL AND s.submitter_name=?))`).all(
        proofPerson,...scope.params,person.id,person.name)) as unknown as Row[]);
  }
  if (hasPermission(user.role, 'patent.read.all')) {
    add('patent', '申请人', (await db.prepare(`SELECT k.id,k.name AS title,k.applicant_person_id AS linked,proof.work_id AS "proofId",proof.rank,substr(first_submitted_on,1,4) AS year,
      CASE WHEN granted_on IS NOT NULL THEN '已授权' WHEN published_on IS NOT NULL THEN '已公开'
      WHEN substantive_exam_on IS NOT NULL THEN '已实审' WHEN first_submitted_on IS NOT NULL THEN '已提交' ELSE '进度未记载' END AS status
      FROM patents k ${proofJoin('专利','k.id')} WHERE deleted_at IS NULL
      AND (applicant_person_id=? OR proof.work_id IS NOT NULL OR (applicant_person_id IS NULL AND applicant_name=?))`)
      .all(proofPerson,person.id,person.name)) as unknown as Row[]);
  }
  if (hasPermission(user.role, 'thesis.read')) {
    add('thesis', '作者', (await db.prepare(`SELECT id,coalesce(nullif(title,''),'未定题') AS title,person_id AS linked,
      substr(created_at,1,4) AS year,CASE WHEN nullif(title,'') IS NULL THEN '未定题' ELSE '已登记题目' END AS status
      FROM theses WHERE deleted_at IS NULL AND (person_id=? OR (person_id IS NULL AND author_name=?))`)
      .all(person.id,person.name)) as unknown as Row[]);
  }
  return results.sort((a,b) => (b.year ?? '').localeCompare(a.year ?? '') || a.title.localeCompare(b.title,'zh-CN') || a.id.localeCompare(b.id));
}
