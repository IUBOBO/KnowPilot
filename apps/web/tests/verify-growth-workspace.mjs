import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { preview } from 'vite';
import { createApp } from '../../server/src/app.ts';
import { openDb } from '../../server/src/db/index.ts';
import { startGrowthWorker } from '../../server/src/growth/advice.ts';
import { fixtureDeps, seedGrowth, quote } from '../../../scripts/fixtures/growth/fixture.mjs';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const root = await mkdtemp(join(tmpdir(), 'knowpilot-growth-browser-')),
  shots = process.env.GROWTH_SCREENSHOTS ?? join(root, 'images');
await mkdir(shots, { recursive: true });
const { db, migration } = openDb(join(root, 'ui.sqlite')),
  d = fixtureDeps(db, root),
  pw = 'Growth-Synthetic-UI-2026';
await seedGrowth(d, pw);
db.prepare("UPDATE patents SET patent_no='SYNTHETIC-2026' WHERE id='demo-patent'").run();
const stop = startGrowthWorker(d);
let api, web, browser;
try {
  api = serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (await createApp({ ...d, schemaVersion: migration.toVersion, startedAt: Date.now() })).fetch,
  });
  if (!api.listening) await once(api, 'listening');
  const target = 'http://127.0.0.1:' + api.address().port;
  web = await preview({
    root: fileURLToPath(new URL('../', import.meta.url)),
    ...(process.env.GROWTH_WEB_DIST && { build: { outDir: process.env.GROWTH_WEB_DIST } }),
    preview: { host: '127.0.0.1', port: 0, proxy: { '/api': target, '/health': target } },
  });
  const origin = 'http://127.0.0.1:' + web.httpServer.address().port;
  browser = await chromium.launch({ headless: true, executablePath: process.env.KP_UI_BROWSER || undefined });
  const errors = [];
  async function login(name, entry = '/research-history?person=lin') {
    const ctx = await browser.newContext({ baseURL: origin, viewport: { width: 1536, height: 1024 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8500);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(entry);
    await page.getByPlaceholder('请输入用户名').fill(name);
    await page.getByPlaceholder('请输入密码').fill(pw);
    await page.locator('button[type=submit]').click();
    try {
      await page.getByRole('heading', { name: entry === '/' ? '智能问答' : '个人成长档案', exact: true }).waitFor();
    } catch (err) {
      throw Error('登录后未到预期页面 ' + page.url() + '：' + (await page.locator('main, body > #root').last().innerText()).slice(0, 300), { cause: err });
    }
    return page;
  }
  async function shot(page, name) {
    await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
  }
  async function fits(page) {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '页面超出视口');
  }
  async function checkMeetingNavigation(page) {
    const sidebar = page.locator('.sidebar');
    await sidebar.getByRole('link', { name: '工作概览', exact: true }).click();
    await page.getByRole('heading', { name: '工作概览', exact: true }).waitFor();
    const shell = await sidebar.elementHandle();
    const headingStyle = () => page.locator('main h1').evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.fontFamily, style.fontSize, style.fontWeight, style.color];
    });
    const siteHeading = await headingStyle();
    const meeting = sidebar.getByRole('button', { name: '科研协作', exact: true });
    const menuItems = () => sidebar.getByRole('link').allTextContents();
    const otherItems = await menuItems();
    await meeting.click();
    const openItems = await menuItems();
    assert.deepEqual(openItems.filter((item) => !otherItems.includes(item)), ['个人成长档案', '科研优化建议']);
    const ledger = sidebar.getByRole('button', { name: '成果与投稿', exact: true });
    try {
      for (const label of ['科研优化建议', '个人成长档案']) {
        await sidebar.getByRole('link', { name: label, exact: true }).click();
        await page.getByRole('heading', { name: label, exact: true }).waitFor();
        assert.equal(new URL(page.url()).origin, origin);
        assert.equal(page.context().pages().length, 1);
        assert(await shell.evaluate((el) => el === document.querySelector('.sidebar')), '应沿用首页的站内导航');
        assert.equal(await ledger.getAttribute('aria-expanded'), 'false', '站内切换保留原侧栏折叠状态');
        assert.deepEqual(await headingStyle(), siteHeading, '组会页面沿用全站标题字体、字号、字重和颜色');
        const recent = page.getByRole('button', {name:/^最近(消息|入库)$/});
        await recent.click();
        await page.getByRole('dialog', {name:/^最近(消息|入库)$/}).waitFor();
        await page.keyboard.press('Escape');
        assert.ok(await recent.evaluate(el => document.activeElement === el));
        assert.equal(await page.getByText('既有组会记录与工作区', { exact: true }).count(), 0);
        for (const href of ['/meetings', '/student-workspace', '/mentor-workspace', '/research-progress', '/research-tasks', '/meeting-notifications']) {
          assert.equal(await page.locator('a[href="' + href + '"]').count(), 0, '旧组会入口已移除：' + href);
        }
      }
    } finally {
      await shell.dispose();
    }
  }
  async function checkAdminWorkspace(admin, student, teacher) {
    const sidebar = admin.locator('.sidebar');
    await sidebar.getByRole('button', { name: '科研协作', exact: true }).click();
    await student.locator('.sidebar').getByRole('link', { name: '科研优化建议' }).click();
    await student.getByRole('button', { name: '停止共享给导师' }).click();
    await student.getByRole('button', { name: '共享给导师', exact: true }).waitFor();
    const advicePath = '/api/v1/growth/people/lin/advice';
    const read = async (page, path) => {
      const res = await page.request.get(path);
      assert.equal(res.status(), 200);
      return res.json();
    };
    assert.deepEqual((await read(teacher, advicePath)).versions[0].items, []);
    await sidebar.getByRole('link', { name: '科研优化建议' }).click();
    const studentPicker = admin.getByRole('combobox', { name: '选择学生' });
    await studentPicker.fill('林澄');
    await admin.getByRole('option', { name: '林澄', exact: true }).waitFor();
    await studentPicker.press('ArrowDown');
    await studentPicker.press('Enter');
    assert.equal(await studentPicker.inputValue(), '林澄');
    await admin.getByRole('button', { name: '展开建议' }).first().click();
    await admin.getByRole('button', { name: '采纳建议', exact: true }).click();
    await admin.getByRole('button', { name: '取消采纳' }).waitFor();
    assert.deepEqual((await read(student, advicePath)).versions[0].adopted, [0]);
    assert.equal((await read(student, advicePath)).versions[0].shared, false);
    await admin.getByRole('button', { name: '取消采纳' }).click();
    await admin.getByRole('button', { name: '采纳建议', exact: true }).waitFor();
    await student.getByRole('button', { name: '共享给导师', exact: true }).click();
    await student.getByRole('button', { name: '停止共享给导师' }).waitFor();

    await sidebar.getByRole('link', { name: '个人成长档案' }).click();
    await studentPicker.click();
    await admin.getByRole('listbox', { name: '选择学生' }).waitFor();
    await shot(admin, '学生选择-桌面');
    await studentPicker.fill('陈宁');
    const firstChen = admin.getByRole('option', { name: '陈宁 · 2024018', exact: true });
    const secondChen = admin.getByRole('option', { name: '陈宁 · 2025032', exact: true });
    await firstChen.waitFor();
    await secondChen.waitFor();
    await shot(admin, '学生筛选-桌面');
    await studentPicker.press('Escape');
    assert.equal(await studentPicker.getAttribute('aria-expanded'), 'false');
    await admin.emulateMedia({colorScheme:'dark', reducedMotion:'reduce'});
    await admin.setViewportSize({width:360,height:860});
    await studentPicker.fill('2025032');
    await secondChen.waitFor();
    assert.equal(await firstChen.count(), 0);
    assert.equal(await admin.getByRole('listbox', {name:'选择学生'}).evaluate(el => getComputedStyle(el).animationName), 'none');
    await fits(admin);
    await shot(admin, '学生筛选-360-暗色');
    const profile = admin.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/growth/people/chen25');
    await secondChen.click();
    assert.equal((await profile).status(), 200);
    assert.equal(await studentPicker.inputValue(), '陈宁 · 2025032');
    await admin.setViewportSize({width:1536,height:1024});
    await admin.emulateMedia({colorScheme:'light', reducedMotion:'no-preference'});
    const dialog = admin.getByRole('dialog');
    for (const [side, text] of [['mentor', '需复核对照样本。'], ['student', '学生记录了对照实验。']]) {
      await admin.getByRole('button', { name: '导入组会意见' }).click();
      await dialog.getByRole('button', { name: '个人导入' }).click();
      assert.equal(await dialog.getByLabel('归档学生').inputValue(), 'chen25');
      await dialog.getByLabel('内容来源').selectOption(side);
      await dialog.getByLabel('组会原文', { exact: true }).fill(text);
      await dialog.getByRole('button', { name: '预览归档' }).click();
      await dialog.getByRole('button', { name: '确认归档' }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    await admin.getByRole('button', { name: '变化记录' }).click();
    const row = admin.locator('main li').filter({ hasText: '学生记录了对照实验。' });
    await row.getByRole('button').click();
    await dialog.getByText(/管理员代录学生转述.*验收管理员/).first().waitFor();
    await dialog.getByLabel('学生回应').fill('已收到两轮测量结果。');
    await dialog.getByRole('button', { name: '保存进展' }).click();
    await dialog.getByText('已收到两轮测量结果。', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: '修订意见' }).click();
    await dialog.getByLabel('修订意见').fill('新增检查第三轮测量结果。');
    await dialog.getByRole('button', { name: '保存修订' }).click();
    await dialog.getByText(/管理员复核.*验收管理员/).first().waitFor();
    await shot(admin, '09-管理员意见与回应');
    const savedProfile = await read(admin, '/api/v1/growth/people/chen25');
    assert(savedProfile.entries.some((e) => e.versions[0].source === '管理员代录导师意见'));
    assert(savedProfile.entries.some((e) => e.responses.some((r) => r.by === '验收管理员')));
    assert.equal((await student.request.get('/api/v1/growth/people/chen25')).status(), 404);
    await dialog.getByRole('button', { name: '关闭', exact: true }).last().click();
    await admin.context().close();
  }
  const teacher = await login('mentor'),
    student = await login('lin');
  await checkMeetingNavigation(student);
  console.log('PASS 科研协作导航、标题、最近动态抽屉与登录会话');
  await checkAdminWorkspace(await login('admin', '/'), student, teacher);
  console.log('PASS 管理员从原站选人查看私有建议、采纳、代录两侧意见及追加进展，其他学生和导师可见范围保持独立');
  await teacher.getByText(quote, { exact: true }).first().waitFor();
  await shot(teacher, '01-档案概览');
  await fits(teacher);
  console.log('PASS 双角色真实登录、档案首页与稳定人员绑定');
  await teacher.getByRole('button', { name: '实审中 1 件', exact: true }).click({timeout:2500});
  const patentDialog = teacher.getByRole('dialog', { name: '专利 · 实审中', exact: true });
  await patentDialog.getByText('2026-10-06', { exact: true }).waitFor();
  await patentDialog.getByText('专利号 SYNTHETIC-2026', { exact: true }).waitFor();
  await shot(teacher, '专利实审明细');
  const focusedPatent = teacher.waitForResponse(res =>
    new URL(res.url()).pathname === '/api/v1/patents/demo-patent' && res.request().method() === 'GET');
  await patentDialog.getByRole('link', {name:'遥感反演样本分层标定方法',exact:true}).click();
  assert.equal((await focusedPatent).status(), 200);
  await teacher.waitForURL('**/patents?focus=demo-patent');
  await teacher.locator('#patent-demo-patent').getByText('2026-10-06', {exact:true}).waitFor();
  await teacher.getByRole('button',{name:'返回专利列表',exact:true}).click();
  await teacher.waitForURL('**/patents');
  await teacher.goto('/patents?focus=demo-patent&filter=granted&q=does-not-match');
  await teacher.locator('#patent-demo-patent').getByText('2026-10-06', {exact:true}).waitFor();
  await teacher.goto('/patents?focus=missing-patent');
  await teacher.getByText('没有这条专利记录。',{exact:true}).waitFor();
  await teacher.getByRole('button',{name:'返回专利列表',exact:true}).click();
  await teacher.goto('/research-history?person=lin');
  await teacher.getByRole('button', { name: '导入组会意见' }).click();
  const modal = teacher.getByRole('dialog');
  await modal
    .getByLabel('组会原文', { exact: true })
    .fill('补正文献表。——林澄\n整理基线参数。——陈宁\n待核实。——未登记同学');
  await modal.getByRole('button', { name: '预览归档' }).click();
  await modal.getByText('有重名', { exact: true }).waitFor();
  assert(await modal.getByRole('button', { name: '确认归档' }).isDisabled());
  await shot(teacher, '02-批量导入');
  await teacher.keyboard.press('Escape');
  assert.equal(await teacher.getByRole('dialog').count(), 0);
  await teacher.getByRole('button', { name: '查看记录' }).first().click();
  await modal.getByRole('heading', { name: '本次变化' }).waitFor();
  await modal.getByRole('link', { name: '分季节误差表.csv' }).waitFor();
  await shot(teacher, '03-变化与证据');
  await teacher.keyboard.press('Escape');
  await teacher.getByRole('button', { name: '成果与毕业条件' }).click();
  const unmetConditions = teacher.getByText('未满足', { exact: true });
  await unmetConditions.first().waitFor();
  assert.equal(await unmetConditions.count(), 2);
  await shot(teacher, '04-成果条件');
  const ledgerHref = await teacher
    .getByRole('link', { name: '多季节遥感反演的误差表征', exact: true })
    .first()
    .getAttribute('href');
  await teacher.goto(ledgerHref);
  await teacher.locator('#submission-demo-paper').waitFor();
  await student.goto('/research-advice?person=lin');
  await student.getByText('汇总四季误差指标', { exact: true }).waitFor();
  await shot(student, '05-科研建议');
  await student.getByRole('button', { name: '展开建议' }).first().click();
  await student.locator('mark').waitFor();
  assert.equal(await student.locator('mark').textContent(), '补充分季节验证');
  await shot(student, '06-建议原文');
  await student.getByRole('button', { name: '采纳建议', exact: true }).click();
  await student.getByRole('button', { name: '取消采纳' }).waitFor();
  await student.reload();
  await student.getByRole('button', { name: '取消采纳' }).waitFor();
  await student.getByRole('link', { name: '查看组会原文' }).click();
  await student.getByRole('dialog').getByRole('heading', { name: '本次变化' }).waitFor();
  await student.getByLabel('学生回应').fill('新增验证记录，已核对样本。');
  await student
    .getByRole('dialog')
    .locator('input[type=file]')
    .setInputFiles({ name: '合成结果.txt', mimeType: 'text/plain', buffer: Buffer.from('合成样本') });
  await student.getByRole('button', { name: '保存进展' }).click();
  await student.getByRole('link', { name: '合成结果.txt' }).waitFor();
  const download = student.waitForEvent('download');
  await student.getByRole('link', { name: '合成结果.txt' }).click();
  assert.equal((await download).suggestedFilename(), '合成结果.txt');
  await student.keyboard.press('Escape');
  await student.goto('/research-advice?person=lin');
  await student.getByText('新增验证记录，已核对样本。', { exact: false }).first().waitFor();
  const consent = student.getByRole('checkbox', {name: /上述意见及所列回应文字/});
  await consent.check();
  await shot(student, '08-回应授权预览');
  await student.getByRole('button', { name: '授权生成建议' }).click();
  await student.getByRole('button', { name: '展开建议' }).first().waitFor();
  await student.getByRole('link', {name:'查看原文',exact:true}).first().click();
  const response = student.getByRole('dialog').getByText('新增验证记录，已核对样本。', {exact:true}).locator('..');
  await response.getByRole('button', {name:'撤回回应',exact:true}).click();
  await response.getByRole('button', {name:'确认撤回回应'}).click();
  await response.waitFor({state:'hidden'});
  await student.keyboard.press('Escape');
  console.log('PASS 引文定位、采纳持久化、学生回应、证据上传和下载');
  await teacher.goto('/research-history?person=lin');
  await teacher.getByRole('button', { name: '导入组会意见' }).click();
  await modal
    .getByLabel('读取文本文件')
    .setInputFiles(
      fileURLToPath(
        new URL(
          '../../../scripts/fixtures/growth/' + encodeURIComponent('组会意见-批量.txt'),
          import.meta.url,
        ),
      ),
    );
  await modal.getByRole('button', { name: '预览归档' }).click();
  await modal.getByLabel('第 2 条归属').selectOption('chen24');
  await modal.getByLabel('第 3 条归属').selectOption('exclude');
  await modal.getByRole('checkbox').check();
  await modal.getByRole('button', { name: '确认归档' }).click();
  await teacher.getByText('已归档，涉及 2 名学生。').waitFor();
  const researchNav = teacher.locator('.sidebar').getByRole('button', {name:'科研协作'});
  if (await researchNav.getAttribute('aria-expanded') === 'false') await researchNav.click();
  await teacher.locator('.sidebar').getByRole('link', { name: '科研优化建议', exact: true }).click();
  await teacher.getByText('落实本次意见', { exact: true }).waitFor();
  console.log('PASS 批量文件导入、重名选择、排除未匹配条目、归档后自动生成');
  await student.goto('/research-history?person=lin');
  await student.setViewportSize({ width: 360, height: 800 });
  await student.getByRole('button', { name: '实审中 1 件', exact: true }).click();
  await student.getByRole('dialog',{name:'专利 · 实审中'}).getByText('2026-10-06',{exact:true}).waitFor();
  await fits(student);
  await shot(student, '专利实审明细-窄屏');
  await student.keyboard.press('Escape');
  await student.getByRole('button', { name: '导入组会意见' }).click();
  await student.getByLabel('组会原文', { exact: true }).fill('请复核个人阶段结果。');
  await student.getByRole('button', { name: '预览归档' }).click();
  await student.getByRole('button', { name: '确认归档' }).click();
  await student.getByText('已归档，涉及 1 名学生。').waitFor();
  await fits(student);
  await student.getByRole('button', { name: '成果与毕业条件' }).click();
  await fits(student);
  await shot(student, '07-窄屏条件');
  await student.goto('/research-history?person=lin');
  await student.getByRole('button', { name: '导入组会意见' }).click();
  await fits(student);
  await student.keyboard.press('Escape');
  await student.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await shot(student, '08-窄屏暗色');
  assert.deepEqual(errors, []);
  console.log('PASS 个人录入、360px、暗色及键盘关闭，全程无浏览器脚本错误。截图 ' + shots);
} finally {
  await browser?.close();
  await stop();
  if (web) await new Promise((r) => web.httpServer.close(r));
  if (api) {
    api.closeAllConnections();
    await new Promise((r) => api.close(r));
  }
  db.close();
}
