import type { KnowledgeDeps } from '../../knowledge/generate.ts';
import { changeMeetingAccess, createMeetingGroup } from '../domain.ts';
import { seedHistory } from '../history/fixture.ts';
import { currentCycle } from '../progress/cycles.ts';
import { saveProgress } from '../progress/service.ts';
import { confirmRecord } from '../records/confirmation.ts';
import { saveManual } from '../records/draft-service.ts';
import { collectSources } from '../records/sources.ts';
import { tickMeetingSchedule } from '../schedule/service.ts';
import { saveSubmission } from '../submissions/service.ts';
import { availableResearchTasks } from '../tasks/service.ts';

export async function seedMentorWorkspace(deps: KnowledgeDeps, now = new Date()) {
  const { db } = deps;
  const history = (await seedHistory(deps));
  const [earlier, latest] = history.occurrences;
  const otherGroup = (await createMeetingGroup(db, 'admin', '独立材料组')).id;
  for (const userId of ['mentor-b', 'student-b']) (await changeMeetingAccess(db, 'admin', otherGroup, { kind: 'membership', userId, enabled: true }));
  const appoint = async (group: string, mentorId: string, studentId: string, enabled: boolean) =>
    (await changeMeetingAccess(db, 'admin', group, { kind: 'mentorship', mentorId, studentId, enabled }));
  (await appoint(otherGroup, 'mentor-b', 'student-b', true));
  (await appoint(history.group, history.mentor, 'peer-a', true));

  const privateText = '合成私密草稿，仅本人可见';
  (await saveSubmission(db, latest!.id, 'peer-a', { action: 'save', revision: 0, text: privateText }));
  (await saveSubmission(db, earlier!.id, 'peer-a', { action: 'submit', revision: 0, text: '可见提交，记录尚未确认' }));
  const peerSources = (await collectSources(db, earlier!.id, 'peer-a'));
  (await saveManual(deps, earlier!.id, 'peer-a', { sourceVersion: peerSources.version, revision: 0, items: [{ field: 'question', text: privateText }] }));

  const revision = (await collectSources(db, earlier!.id, history.owner));
  (await saveManual(deps, earlier!.id, history.owner, { sourceVersion: revision.version, revision: 1,
    items: [{ field: 'question', text: '经修订的合成实验问题' }] }));
  (await confirmRecord(db, earlier!.id, history.owner, history.owner, { sourceVersion: revision.version, draftRevision: 2,
    revision: 1, reason: '补记实验问题', requestId: 'mentor-workspace-fixture' }));
  const pendingText = '核对第三批传感器。';
  const pending = db.prepare(`INSERT INTO meeting_feedback(id,record_version_id,author_id,source_type,source_key,source_json,candidate,status,request_hash,started_at)
    VALUES(?,?,?,?,?,?,?,'pending','fixture',?)`);
  (await pending.run('mentor-workspace-pending', history.versions[0]!, history.mentor, 'transcript', 'fixture-pending', null, pendingText, now.getTime()));
  (await pending.run('mentor-workspace-withdrawn-source', history.versions[0]!, history.mentor, 'material', 'fixture-missing-material',
    JSON.stringify({ materialId: 'withdrawn-material' }), '已撤回来源的反馈草稿', now.getTime()));

  const cycle = (await currentCycle(db, history.series, '时序校准双周组会', now))!;
  (await tickMeetingSchedule(db, now));
  const currentText = '本周期已核对量程和偏差。';
  const progress = (await saveProgress(db, history.series, cycle.sequence, history.owner,
    { text: currentText, links: [], taskIds: [], revision: 0 }, [], availableResearchTasks, now));

  return { ...history, otherGroup, appoint, privateText, pendingText, currentText, progress, cycle };
}
