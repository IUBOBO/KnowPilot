import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withMeetingBrowser} from './meeting-browser.mjs';
import {seedProgress} from '../../server/src/meetings/progress/test-fixture.ts';
import {startProgressWorker} from '../../server/src/meetings/progress/worker.ts';
import {createLabModels} from '../../server/src/agent/models.ts';

await withMeetingBrowser(async({db,config,principal})=>{
  const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/progress');await mkdir(out,{recursive:true});
  const {owner,mentor}=seedProgress({db,config,models:createLabModels()});
  const stop=startProgressWorker(db,config);
  try{
    const a=await principal(owner);await a.goto('/research-history');
    await a.getByText('既有组会记录与工作区',{exact:true}).click();await a.getByRole('link',{name:'周期进展'}).click();
    const gate=Promise.withResolvers();
    const intercept=async route=>{
      if(route.request().method()==='POST')await gate.promise;
      await route.continue();
    };
    const endpoint='**/api/v1/research-progress/**';
    await a.route(endpoint,intercept);
    const sent=a.waitForRequest(req=>req.method()==='POST'&&req.url().includes('/cycles/'),{timeout:5000});
    await a.getByLabel('进展描述').fill('本周期暂无新增结果。');await a.getByRole('button',{name:'提交进展'}).click();
    const lockedControls=[];
    try{
      await sent;
      for(const control of [a.getByLabel('进展描述'),a.getByLabel('相关链接'),a.getByLabel('补充材料'),a.getByRole('checkbox',{name:/复核仪器定标条件/})]){
        lockedControls.push(await control.isDisabled());
      }
    }finally{gate.resolve();}
    await a.locator('article').getByText('本周期暂无新增结果。',{exact:true}).waitFor();
    await a.unroute(endpoint,intercept);
    assert(lockedControls.every(Boolean),'提交正等待响应时，不可输入会被重置的下一次内容。');
    await a.getByLabel('进展描述').fill('完成第二批样本校准。');await a.getByRole('checkbox',{name:/复核仪器定标条件/}).check();
    await a.getByLabel('补充材料').setInputFiles({name:'合成测量.txt',mimeType:'text/plain',buffer:Buffer.from('合成批次复核已完成。')});
    await a.getByRole('button',{name:'提交进展'}).click();const record=a.locator('article').filter({hasText:'完成第二批样本校准。'});
    await record.getByText(/可读取/).waitFor();assert.equal(db.prepare('SELECT v.body FROM research_progress_versions v JOIN progress_material_links f ON f.update_id=v.update_id WHERE f.name=? AND v.revision=1').get('合成测量.txt').body,'完成第二批样本校准。');await record.getByText(/关联任务 · 复核仪器定标条件/).waitFor();
    await record.getByRole('button',{name:'编辑'}).click();await a.getByLabel('进展描述').fill('完成第二批样本校准与复核。');await a.getByRole('button',{name:'保存修改'}).click();
    const updated=a.locator('article').filter({hasText:'完成第二批样本校准与复核。'});
    await updated.getByText('更新历史（2）').click();await updated.getByText(/第 1 版/).waitFor();
    await updated.getByRole('button',{name:'分析材料'}).click();await a.getByText(/未配置可用模型/).waitFor();await a.getByRole('button',{name:'取消',exact:true}).click();
    await updated.scrollIntoViewIfNeeded();await a.screenshot({path:join(out,'student-progress.png'),animations:'disabled'});
    const m=await principal(mentor);await m.goto('/research-progress');await m.setViewportSize({width:360,height:800});
    const visible=m.locator('article').filter({hasText:'完成第二批样本校准与复核。'});await visible.getByText(/关联任务 · 复核仪器定标条件/).waitFor();assert.equal(await m.getByRole('button',{name:'编辑'}).count(),0);
    await visible.scrollIntoViewIfNeeded();await m.screenshot({path:join(out,'mentor-progress-mobile.png'),animations:'disabled'});assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await m.getByLabel('组会周期').selectOption('0');await m.getByText('首周期完成材料准备。').waitFor();await m.getByRole('heading',{name:'第 1 周期更新'}).waitFor();
    await updated.getByRole('button',{name:'撤回进展'}).click();await a.getByRole('button',{name:'确认撤回'}).click();await a.getByText('进展已撤回。').waitFor();
    await m.getByLabel('组会周期').selectOption('1');await m.getByText('本周期暂无新增结果。').waitFor();assert.equal(await m.getByText('完成第二批样本校准与复核。').count(),0);
    console.log('PASS Edge: optional multiple updates, real scoped task link, fresh private file, edit history, no-model, prior cycle, mentor 360px and withdrawal.');
  }finally{await stop();}
});
