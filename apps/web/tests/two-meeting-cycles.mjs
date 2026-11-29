import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { withMeetingBrowser } from './meeting-browser.mjs';
import { provisionMeetingGroups } from './meeting-groups.mjs';
import { cycles } from '../../server/src/eval/meeting/fixtures.ts';

// The server clock advances; only Date is virtual. HTTP, SQLite, browser and timers are real.
export async function runTwoMeetingCycles(afterHeld, configureSyntheticTransport) {
  const afterStart = cycle => Date.parse(cycle.scheduled) + 3600000;
  mock.timers.enable({ apis: ['Date'], now: afterStart(cycles[0]) });
  try {
    await withMeetingBrowser(async context => {
      const { principal } = context;
      const groups = await provisionMeetingGroups(principal);
      const admin = await principal('admin');
      const grant = await admin.request.put('/api/v1/meeting-groups/' + groups.get('alpha') + '/access', {
        data: { kind: 'series-creator', userId: 'mentor-a', enabled: true },
      });
      assert.equal(grant.status(), 200);
      const mentor = await principal('mentor-a');
      const student = await principal('student-a');
      await mentor.goto('/meetings');
      await mentor.getByLabel('系列名称').fill('合成双周科研回顾');
      await mentor.getByLabel('首次组会日期').fill('2026-03-02');
      await mentor.getByRole('button',{name:'创建双周系列'}).click();
      const ids = [];
      for (const [i, cycle] of cycles.entries()) {
        mock.timers.setTime(afterStart(cycle));
        const label = '合成双周科研回顾 · 第 ' + (i + 1) + ' 场';
        if (i > 0) await mentor.goto('/meetings');
        await mentor.getByRole('link',{name:label}).click();
        await mentor.getByRole('button',{name:'确认已召开'}).click();
        await mentor.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
        await mentor.getByRole('button',{name:'关闭提交窗口'}).waitFor();
        await student.goto('/meetings');
        await student.getByRole('link',{name:label}).click();
        const id = new URL(student.url()).pathname.split('/').pop();
        const state = await student.request.get('/api/v1/meetings/' + id);
        assert.equal(state.status(), 200);
        const { meeting, participants } = await state.json();
        assert.equal(meeting.startsAt,cycle.scheduled.replace('Z','.000Z'));
        assert.equal(meeting.heldAt,new Date(afterStart(cycle)).toISOString());
        assert.equal(meeting.canSubmit,true);
        assert.deepEqual(participants.map(p=>p.userId),['student-a']);
        assert(!ids.includes(id));
        ids.push(id);
        await afterHeld({ ...context, student, mentor, id, cycle, index:i });
      }
    }, configureSyntheticTransport, { sessionDays: 21 });
  } finally { mock.timers.reset(); }
}
