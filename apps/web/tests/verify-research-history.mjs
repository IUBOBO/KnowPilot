import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {withMeetingBrowser} from './meeting-browser.mjs';
import {seedHistory} from '../../server/src/meetings/history/fixture.ts';
import {createLabModels} from '../../server/src/agent/models.ts';

await withMeetingBrowser(async({principal,db,config})=>{
  const f=await seedHistory({db,config,models:createLabModels()});
  const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/research-history');await mkdir(out,{recursive:true});
  const owner=await principal(f.owner),page='/research-history?group='+f.group+'&owner='+f.owner;
  await owner.goto(page);
  const chooser=owner.getByLabel('课题组与成员');await chooser.selectOption({label:'时序实验组 · student-a'});
  await owner.getByRole('heading',{name:'客观指标'}).waitFor();
  const coverage=owner.locator('.growth-metrics>details').filter({has:owner.locator('summary').getByText('个人记录覆盖',{exact:false})}).first();
  await owner.getByText('个人记录覆盖',{exact:false}).first().click();
  await coverage.locator('summary').filter({hasText:'时序校准双周组会 · 已确认记录'}).first().click();
  const link=coverage.getByRole('link',{name:'打开原始记录'}).first();assert((await link.getAttribute('href')).includes('#record-'));
  await link.click();await owner.getByRole('heading',{name:'已确认的个人记录'}).waitFor();
  await owner.goto(page);await owner.getByRole('heading',{name:'客观指标'}).waitFor();
  const profile=await (await owner.request.get('/api/v1/research-history/'+f.group+'/'+f.owner)).json();
  for(const kind of ['task','progress']){
    const ref=profile.sources.find(x=>x.kind===kind&&x.href&&x.id.startsWith(kind+':'));assert(ref);
    await owner.goto(ref.href);await owner.locator('[id="'+new URL(ref.href,'http://fixture').hash.slice(1)+'"]').waitFor({state:'visible'});
  }
  await owner.goto(page);await owner.getByRole('heading',{name:'客观指标'}).waitFor();
  const mentorMetric=owner.locator('.growth-metrics>details').filter({hasText:'按首次正式发布时间'});await mentorMetric.locator('summary').first().click();
  await mentorMetric.locator('summary').filter({hasText:'正式导师反馈'}).last().click();
  await mentorMetric.getByText(/落实状态.*学生报告完成/).waitFor();
  await owner.screenshot({path:join(out,'growth-desktop.png'),animations:'disabled'});
  await owner.getByLabel('成果类别').selectOption('代码');await owner.getByText('本人分类 · 代码').waitFor();
  const problem=owner.locator('.growth-row').filter({has:owner.getByRole('heading',{name:'观察到时间差，原因待核实。'})});
  await problem.getByLabel('问题状态').selectOption('持续');await problem.getByRole('button',{name:'保存问题标注'}).click();await problem.getByText('本人标记 · 持续').waitFor();
  const next=owner.locator('.growth-row').filter({has:owner.getByRole('heading',{name:'跨周期复查时间差'})});
  await next.getByLabel('关联问题').selectOption({label:'观察到时间差，原因待核实。'});await next.getByLabel('问题状态').selectOption('已解决');
  await next.getByRole('button',{name:'保存问题标注'}).click();await next.getByText('本人标记 · 已解决').waitFor();
  const mentor=await principal(f.mentor);await mentor.setViewportSize({width:360,height:800});await mentor.goto(page);
  await mentor.getByText('本人分类 · 代码').waitFor();assert.equal(await mentor.getByRole('button',{name:'保存问题标注'}).count(),0);
  await mentor.getByText('2026-01 · 进展',{exact:false}).click();
  await mentor.getByRole('heading',{name:'月度趋势'}).scrollIntoViewIfNeeded();
  await mentor.screenshot({path:join(out,'growth-mentor-mobile.png'),animations:'disabled'});
  assert(await mentor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await mentor.getByLabel('开始日期（UTC）').fill('2023-01-01');await mentor.getByLabel('结束日期（含当日）').fill('2023-01-02');
  await mentor.getByRole('button',{name:'应用日期范围'}).click();await mentor.getByText('该时段暂无可见事件。').waitFor();
  const peer=await principal('peer-a');await peer.goto(page);await peer.getByText('请选择有权查看的成员').waitFor({state:'attached'});assert.equal(await peer.getByText('时序校准双周组会 · 已确认记录',{exact:true}).count(),0);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO people(id,name,user_id,created_at,updated_at) VALUES(?,?,?,?,?)')
    .run('legacy-test', '历史档案学生', f.owner, now, now);
  const admin = await principal('admin');
  const archive = '/api/v1/growth/people/legacy-test';
  const available = await admin.request.get(archive);
  assert.equal(available.status(),200);
  const {past} = await available.json();
  for (const kind of ['feedback','record','progress']) assert(past.some((event) => event.kind === kind));
  assert(past.every((event) => event.href === null), '档案可读不向管理员提供旧系统代理操作');
  assert.equal((await peer.request.get(archive)).status(),404);
  console.log('PASS Edge desktop and 360px: reachable history, record source, date filters, explicit problem linkage, classified links, mentor read-only, peer denied.');
});
