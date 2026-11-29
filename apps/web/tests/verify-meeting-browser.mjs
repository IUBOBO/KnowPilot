import assert from 'node:assert/strict';
import { participants } from '../../server/src/eval/meeting/fixtures.ts';
import { provisionMeetingGroups } from './meeting-groups.mjs';
import { withMeetingBrowser } from './meeting-browser.mjs';

await withMeetingBrowser(async ({ principal }) => {
  const guest = await principal(null);
  assert.equal((await guest.request.get('/api/v1/auth/me')).status(), 401);
  for (const [id, role] of participants) {
    const page = await principal(id);
    const me = await page.request.get('/api/v1/auth/me');
    assert.equal(me.status(), 200);
    assert.equal((await me.json()).user.id, id);
    await page.goto('/docs');
    await page.getByRole('heading', { name: '知识库', exact: true }).waitFor();
    const response = await page.request.get('/api/v1/system-config');
    assert.equal(response.status(), role === 'admin' ? 200 : 403);
  }
  const ids = await provisionMeetingGroups(principal);
  const subjects = (page, key) => page.request.get('/api/v1/meeting-groups/' + ids.get(key) + '/subjects');
  const student = await principal('student-a');
  const own = await subjects(student, 'alpha');
  assert.equal(own.status(), 200);
  assert.deepEqual((await own.json()).items.map(item => item.studentId), ['student-a']);
  for (const denied of ['student-a', 'mentor-a', 'unassigned', 'admin']) {
    assert.equal((await subjects(await principal(denied), 'beta')).status(), 404);
  }
  const mentor = await subjects(await principal('mentor-b'), 'beta');
  assert.equal(mentor.status(), 200);
  assert.deepEqual((await mentor.json()).items.map(item => item.studentId).sort(), ['mentor-b', 'student-b']);
  console.log('PASS authenticated two-group provisioning, owner/self scope, assigned mentor visibility and four forbidden unrelated viewers');
  console.log('PASS seven isolated user sessions, anonymous denial, real knowledge page, server-side configuration authorization');
});
