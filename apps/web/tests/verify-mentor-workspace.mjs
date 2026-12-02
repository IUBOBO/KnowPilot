import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createLabModels } from '../../server/src/agent/models.ts';
import { changeMeetingAccess } from '../../server/src/meetings/domain.ts';
import { seedMentorWorkspace } from '../../server/src/meetings/mentor-workspace/fixture.ts';
import { withMeetingBrowser } from './meeting-browser.mjs';

await withMeetingBrowser(async ({ principal, db, config }) => {
  const f = seedMentorWorkspace({ db, config, models: createLabModels() });
  const shots = resolve(process.env.KP_UI_ARTIFACTS ?? 'tmp/mentor-workspace');
  await mkdir(shots, { recursive: true });
  const path = '/mentor-workspace/' + f.group + '/' + f.owner;
  const oldRecord = '/meetings/' + f.occurrences[0].id + '/submissions/' + f.owner + '#record-' + f.versions[0];
  const progress = '/api/v1/research-progress/' + f.series + '/cycles/' + f.cycle.sequence + '/' + f.owner;
  const [mentorA, mentorB, student, admin] = await Promise.all(['mentor-a', 'mentor-b', f.owner, 'admin'].map(principal));

  await Promise.all([
    (async () => {
      await mentorA.goto('/research-history');
      await mentorA.getByText('既有组会记录与工作区',{exact:true}).click();
      await mentorA.getByRole('link', { name: '导师工作台', exact: true }).click();
      await mentorA.getByRole('heading', { name: '时序实验组' }).waitFor();
      assert.equal(await mentorA.getByRole('link', { name: 'student-b 的档案' }).count(), 0);
      await mentorA.getByText('尚未提交', { exact: true }).waitFor();
      await mentorA.getByText('本周期已更新', { exact: true }).waitFor();
      assert.equal(await mentorA.getByText(f.privateText).count(), 0);
      await mentorA.screenshot({ path: join(shots, 'mentor-overview.png'), animations: 'disabled' });
    })(),
    (async () => {
      await mentorB.goto('/mentor-workspace');
      await mentorB.getByRole('link', { name: 'student-b 的档案' }).click();
      await mentorB.getByText('暂无组会系列。', { exact: true }).waitFor();
      await mentorB.getByText('该时段暂无可见事件。', { exact: true }).waitFor();
      await mentorB.goto(path);
      await mentorB.getByRole('alert').getByText('找不到可指导的成员。').waitFor();
      assert.equal((await mentorB.request.get(progress)).status(), 404);
    })(),
    ...[student, admin].map(async page => {
      await page.goto(path);
      await page.getByRole('alert').getByText('导师工作台仅对导师开放。').waitFor();
      assert.equal(await page.getByRole('link', { name: '导师工作台', exact: true }).count(), 0);
      assert.equal((await page.request.get('/api/v1' + path)).status(), 403);
    }),
  ]);

  await mentorA.getByRole('link', { name: 'student-a 的档案', exact: true }).click();
  await mentorA.getByRole('heading', { name: 'student-a 的成员档案' }).waitFor();
  const pending = mentorA.getByRole('link', { name: /核对.*第 1 版的 1 条候选/ });
  assert.equal(await pending.getAttribute('href'), oldRecord);
  assert.equal(await mentorA.getByText(f.pendingText).count(), 0);
  await pending.click();
  await mentorA.getByRole('button', { name: '核对候选', exact: true }).click();
  await mentorA.getByLabel('拟发布内容').fill('正式指导：提交第三批校准结果。');
  await mentorA.getByRole('button', { name: '确认发布', exact: true }).click();
  await mentorA.getByRole('status').getByText('正式反馈已保存，学生可见。').waitFor();

  await mentorA.goto(path);
  await mentorA.getByText('暂无本人待确认的反馈。', { exact: true }).waitFor();
  await mentorA.getByRole('link', { name: '查看本周期进展', exact: true }).click();
  await mentorA.getByRole('heading', { name: '周期科研进展' }).waitFor();
  await mentorA.getByText(f.currentText, { exact: true }).waitFor();
  assert(new URL(mentorA.url()).hash.startsWith('#progress-' + f.progress.id));

  await mentorA.goto(path);
  await mentorA.getByRole('link', { name: '复查时序误差', exact: true }).click();
  await mentorA.getByRole('heading', { name: '复查时序误差', exact: true }).waitFor();
  assert.equal(new URL(mentorA.url()).hash, '#task-' + f.task + '-5');
  await mentorA.getByRole('combobox', { name: /^操作/ }).selectOption('accept');
  await mentorA.getByRole('button', { name: '保存任务更新' }).click();
  await mentorA.getByText('导师已验收', { exact: false }).first().waitFor();

  await mentorA.setViewportSize({ width: 360, height: 800 });
  await mentorA.goto(path);
  await mentorA.getByRole('heading', { name: 'student-a 的成员档案' }).waitFor();
  await mentorA.getByRole('heading', { name: '月度趋势' }).waitFor();
  await mentorA.getByText('暂无待验收的任务。', { exact: true }).waitFor();
  assert(await mentorA.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mentorA.screenshot({ path: join(shots, 'mentor-member-360.png'), animations: 'disabled' });
  const growth = mentorA.getByRole('region', { name: '历史指导与科研成长' });
  await growth.getByText('经修订的合成实验问题', { exact: true }).waitFor();
  await growth.getByText(/^正式导师反馈\s+2 条$/).click();
  await growth.locator('summary').filter({ hasText: /^mentor-a · 正式导师反馈/ }).first().click();
  await growth.getByRole('link', { name: '打开原始记录' }).click();
  await mentorA.getByRole('heading', { name: '已确认的个人记录' }).waitFor();
  assert.equal(new URL(mentorA.url()).hash, '#record-' + f.versions[0]);

  changeMeetingAccess(db, 'admin', f.group, { kind: 'membership', userId: 'mentor-b', enabled: true });
  f.appoint(f.group, 'mentor-b', f.owner, true);
  f.appoint(f.group, 'mentor-a', f.owner, false);
  await Promise.all([
    (async () => {
      await mentorA.goto(path);
      await mentorA.getByRole('alert').getByText('找不到可指导的成员。').waitFor();
      await mentorA.goto(oldRecord);
      assert.equal((await mentorA.request.get('/api/v1' + oldRecord.split('#')[0])).status(), 404);
      assert.equal(await mentorA.getByRole('heading', { name: '已确认的个人记录' }).count(), 0);
    })(),
    (async () => {
      await mentorB.goto(path);
      await mentorB.getByRole('heading', { name: 'student-a 的成员档案' }).waitFor();
      await mentorB.getByText('暂无本人待确认的反馈。', { exact: true }).waitFor();
    })(),
  ]);
  changeMeetingAccess(db, 'admin', f.group, { kind: 'membership', userId: f.owner, enabled: false });
  await mentorB.reload();
  await mentorB.getByRole('alert').getByText('找不到可指导的成员。').waitFor();
  console.log('PASS Edge mentor workspace: desktop and 360px, feedback publication, task approval, exact source links, and cross-group/reassigned access.');
});
