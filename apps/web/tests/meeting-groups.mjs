import assert from 'node:assert/strict';
import { groups } from '../../server/src/eval/meeting/fixtures.ts';

// Provision via authorized Hono writes, exercising the same membership checks as the admin UI.
export async function provisionMeetingGroups(principal) {
  const admin = await principal('admin');
  const ids = new Map();
  for (const group of groups) {
    const response = await admin.request.post('/api/v1/meeting-groups', { data: { name: group.id } });
    assert.equal(response.status(), 201);
    const { id } = await response.json();
    ids.set(group.id, id);
    const grant = async data => {
      const result = await admin.request.put('/api/v1/meeting-groups/' + id + '/access', { data });
      assert.equal(result.status(), 200);
    };
    for (const userId of [group.mentor, ...group.students]) {
      await grant({ kind: 'membership', userId, enabled: true });
    }
    for (const studentId of group.students) {
      await grant({ kind: 'mentorship', mentorId: group.mentor, studentId, enabled: true });
    }
  }
  return ids;
}
