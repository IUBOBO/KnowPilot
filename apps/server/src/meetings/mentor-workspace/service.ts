import { withWriteTransaction } from '../../db/index.ts';
import {cohortQuestions} from '../preparation/service.ts';
import { AppError, type MentorMemberProfile, type MentorMemberSummary, type MentorWorkspace, type TaskSubject } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { currentCycle } from '../progress/cycles.ts';

const assignments = "SELECT g.id AS \"groupId\",g.name AS \"groupName\",u.id AS owner,u.display_name AS name\n  FROM meeting_subject_access access\n  JOIN meeting_groups g ON g.id=access.group_id\n  JOIN users u ON u.id=access.student_id AND u.role='member' AND u.status='active'\n  WHERE access.viewer_id=? AND access.relationship='mentor'";

const participating = `FROM meeting_series_scopes scope
  JOIN meeting_series s ON s.id=scope.id
  JOIN meeting_occurrences o ON o.series_id=s.id
  JOIN meeting_participants p ON p.occurrence_id=o.id AND p.included=1`;

async function summary(db: Db, subject: TaskSubject, now: Date, actor:string): Promise<MentorMemberSummary> {
  const { groupId, owner } = subject;
  const at = now.toISOString();
  const recent = (await db.prepare(`SELECT o.id,s.title,o.starts_at AS "startsAt",sub.submitted_at AS "submittedAt",
    v.id AS "recordId",v.revision ${participating}
    LEFT JOIN meeting_submissions sub ON sub.occurrence_id=o.id AND sub.owner_id=p.user_id AND sub.state='submitted'
    LEFT JOIN meeting_record_versions v ON v.occurrence_id=sub.occurrence_id AND v.owner_id=sub.owner_id
      AND v.revision=(SELECT max(newer.revision) FROM meeting_record_versions newer WHERE newer.occurrence_id=o.id AND newer.owner_id=p.user_id)
      AND NOT EXISTS(SELECT 1 FROM meeting_record_revocations withdrawn WHERE withdrawn.version_id=v.id)
    WHERE scope.group_id=? AND p.user_id=? AND o.status='held' AND o.held_at<=?
    ORDER BY o.starts_at DESC,o.id LIMIT 1`).get(groupId, owner, at));
  const upcoming = (await db.prepare(`SELECT o.id,o.series_id,s.title,o.starts_at AS "startsAt" ${participating}
    WHERE scope.group_id=? AND p.user_id=? AND o.status IN ('planned','rescheduled') AND o.starts_at>=?
    ORDER BY o.starts_at,o.id LIMIT 1`).get(groupId, owner, at));
  const series = (await db.prepare(`SELECT s.id,s.title FROM meeting_series s JOIN meeting_series_scopes scope ON scope.id=s.id
    WHERE scope.group_id=? ORDER BY s.title,s.id`).all(groupId));
  const latestProgress = db.prepare("SELECT p.id,p.sequence_no AS sequence,p.revision,p.updated_at AS \"updatedAt\",\n    substr(v.body,1,161) AS excerpt FROM research_progress_updates p\n    JOIN research_progress_versions v ON v.update_id=p.id AND v.revision=p.revision\n    WHERE p.series_id=? AND p.owner_id=? AND p.state='visible' AND p.sequence_no<=?\n    ORDER BY p.sequence_no DESC,p.updated_at DESC,p.id LIMIT 1");
  const cycles = (await Promise.all(series.map(async row => {
    const id = String(row.id);
    const title = String(row.title);
    const cycle = (await currentCycle(db, id, title, now));
    const progress = cycle ? (await latestProgress.get(id, owner, cycle.sequence)) : undefined;
    const excerpt = String(progress?.excerpt ?? '').trim();
    return { series: id, title, sequence: cycle?.sequence ?? null, startsAt: cycle?.startsAt ?? null, endsAt: cycle?.endsAt ?? null,
      latest: progress ? { id: String(progress.id), sequence: Number(progress.sequence), revision: Number(progress.revision),
        updatedAt: String(progress.updatedAt), excerpt: excerpt.length > 160 ? excerpt.slice(0, 160) + '…' : excerpt } : null };
  })));
  const awaitingReview = (await db.prepare(`SELECT id,title,revision FROM research_tasks
    WHERE group_id=? AND owner_id=? AND state='reported' ORDER BY created_at,id`).all(groupId, owner))
    .map(row => ({ id: String(row.id), title: String(row.title), revision: Number(row.revision) }));
  return {
    subject, cycles, awaitingReview,
    upcoming: upcoming ? { id: String(upcoming.id), title: String(upcoming.title), startsAt: String(upcoming.startsAt), questions:(await cohortQuestions(db,groupId,owner,actor,String(upcoming.series_id),now)),preparation:((await db.prepare("SELECT revision,created_at AS \"createdAt\" FROM meeting_preparation_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision DESC LIMIT 1").get(String(upcoming.id),subject.owner)) as unknown as {revision:number;createdAt:string}|undefined)??null } : null,
    recent: recent ? { id: String(recent.id), title: String(recent.title), startsAt: String(recent.startsAt),
      submittedAt: typeof recent.submittedAt === 'string' ? recent.submittedAt : null,
      record: recent.recordId ? { id: String(recent.recordId), revision: Number(recent.revision) } : null } : null,
  };
}

async function withSnapshot<T>(db: Db, read: () => T): Promise<T> {
  return await withWriteTransaction(db, async () => {
    const value = read();

    return value;
  });
}

function subjectOf(row: Record<string, unknown>): TaskSubject {
  return { groupId: String(row.groupId), groupName: String(row.groupName), owner: String(row.owner), name: String(row.name), active: true };
}

export async function mentorWorkspace(db: Db, actor: string, now: Date): Promise<MentorWorkspace> {
  return (await withSnapshot(db, async () => {
    const subjects = (await db.prepare(assignments + ' ORDER BY g.name,g.id,u.display_name,u.id').all(actor));
    return { members: (await Promise.all(subjects.map(async row => (await summary(db, subjectOf(row), now,actor))))) };
  }));
}

export async function mentorMemberProfile(db: Db, actor: string, group: string, owner: string, now: Date): Promise<MentorMemberProfile> {
  return (await withSnapshot(db, async () => {
    const subject = (await db.prepare(assignments + ' AND access.group_id=? AND access.student_id=?').get(actor, group, owner));
    if (!subject) throw new AppError('not_found', '找不到可指导的成员。');
    const member = (await summary(db, subjectOf(subject), now,actor));
    const pending = (await db.prepare(`SELECT o.id,s.title,o.starts_at AS "startsAt",v.id AS version,v.revision,count(*) AS count ${participating}
      JOIN meeting_submissions sub ON sub.occurrence_id=o.id AND sub.owner_id=p.user_id AND sub.state='submitted'
      JOIN meeting_record_versions v ON v.occurrence_id=sub.occurrence_id AND v.owner_id=sub.owner_id
      JOIN meeting_feedback f ON f.record_version_id=v.id AND f.author_id=? AND f.status='pending'
      WHERE scope.group_id=? AND p.user_id=? AND o.status='held'
        AND NOT EXISTS(SELECT 1 FROM meeting_record_revocations withdrawn WHERE withdrawn.version_id=v.id)
        AND (f.source_type<>'material' OR EXISTS(
          SELECT 1 FROM meeting_materials m JOIN meeting_material_originals original ON original.material_id=m.id
          WHERE m.id=json_extract(f.source_json,'$.materialId') AND m.occurrence_id=o.id AND m.owner_id=p.user_id AND m.status='ready'
        ))
      GROUP BY o.id,v.id ORDER BY o.starts_at DESC,v.revision DESC,v.id`).all(actor, group, owner));
    return { ...member, pendingFeedback: pending.map(row => ({ id: String(row.id), title: String(row.title),
      startsAt: String(row.startsAt), version: String(row.version), revision: Number(row.revision), count: Number(row.count) })) };
  }));
}
