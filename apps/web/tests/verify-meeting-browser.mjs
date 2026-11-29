import assert from 'node:assert/strict';
import { participants } from '../../server/src/eval/meeting/fixtures.ts';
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
  console.log('PASS seven isolated user sessions, anonymous denial, real knowledge page, server-side configuration authorization');
});
