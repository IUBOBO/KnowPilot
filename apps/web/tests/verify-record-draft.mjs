import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { withMeetingBrowser } from './meeting-browser.mjs';
import { changeMeetingAccess,createMeetingGroup } from '../../server/src/meetings/domain.ts';
import { createMeetingSeries,changeOccurrence,readSchedule } from '../../server/src/meetings/schedule/service.ts';
import { saveSubmission } from '../../server/src/meetings/submissions/service.ts';

const text='完成了两组样本的时间序列核对。';
let turns=0;
await withMeetingBrowser(async({principal,db,config})=>{
  const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/record-draft');
  await mkdir(out,{recursive:true});
  const group=(await createMeetingGroup(db,'admin','科研小组')).id;
  for(const userId of ['mentor-a','student-a','student-b'])await changeMeetingAccess(db,'admin',group,{kind:'membership',enabled:true,userId});
  await changeMeetingAccess(db,'admin',group,{kind:'series-creator',enabled:true,userId:'mentor-a'});
  await changeMeetingAccess(db,'admin',group,{kind:'mentorship',enabled:true,mentorId:'mentor-a',studentId:'student-a'});
  const when=new Date('2026-10-01T08:00:00Z');
  const series=await createMeetingSeries(db,group,'mentor-a',{title:'秋季研究组会',anchorDate:'2026-10-01',localTime:'09:00',timeZone:'Asia/Shanghai'},when);
  const id=(await readSchedule(db,group,series.id,'mentor-a')).occurrences[0].id;
  await changeOccurrence(db,group,series.id,id,'mentor-a',{action:'hold',expectedRevision:1},when);
  for(const owner of ['student-a','student-b'])await saveSubmission(db,id,owner,{revision:0,action:'submit',text});
  const a=await principal('student-a');
  await a.goto('/meetings/'+id);await a.getByRole('link',{name:'我的会后提交'}).click();
  const panel=a.locator('section').filter({has:a.getByRole('heading',{name:'个人组会记录草稿'})});
  const generate=panel.getByRole('button',{name:'整理为记录草稿'});
  await generate.waitFor();assert(await generate.isDisabled());assert.equal(turns,0);
  await panel.getByRole('checkbox').check();await generate.click();
  await panel.getByText('整理完成，请核对来源与草稿。').waitFor();
  await panel.locator('summary').click();await panel.locator('blockquote').getByText(text).waitFor();
  await panel.getByRole('heading',{name:'个人组会记录草稿'}).scrollIntoViewIfNeeded();
  await a.screenshot({path:join(out,'record-agent.png'),animations:'disabled'});
  await panel.getByLabel('科研进展内容').fill('人工核对后的实验结论。');
  await panel.getByRole('button',{name:'保存记录草稿'}).click();await panel.getByText('私人记录草稿已保存。').waitFor();
  await a.reload();await panel.getByText('需核实 · 无匹配摘录').waitFor();
  assert.equal(await panel.getByLabel('科研进展内容').inputValue(),'人工核对后的实验结论。');
  const mentor=await principal('mentor-a');
  await mentor.goto('/meetings');await mentor.getByRole('link',{name:'student-a · 秋季研究组会'}).click();
  await mentor.getByText(text).waitFor();assert.equal(await mentor.getByRole('heading',{name:'个人组会记录草稿'}).count(),0);
  config.deepseekApiKey=undefined;
  const b=await principal('student-b');await b.setViewportSize({width:360,height:800});
  await b.goto('/meetings/'+id);await b.getByRole('link',{name:'我的会后提交'}).click();
  await b.getByText('模型未配置，可手动填写。').waitFor();await b.getByRole('button',{name:'添加当前问题'}).click();
  await b.getByLabel('当前问题内容').fill('需要复核旧版图表。');await b.getByRole('button',{name:'保存记录草稿'}).click();
  await b.getByText('私人记录草稿已保存。').waitFor();assert.equal(turns,1);
  await b.getByRole('heading',{name:'个人组会记录草稿'}).scrollIntoViewIfNeeded();
  await b.screenshot({path:join(out,'record-manual-mobile.png'),animations:'disabled'});
  assert(await b.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  console.log('PASS browser: consent, generated evidence, manual revision, mentor visibility, no-model narrow screen');
},(models,config)=>{
  config.deepseekApiKey='synthetic-only';config.modelBaseUrl='https://fixture.invalid';
  models.streamSimple=model=>{
    const stream=createAssistantMessageEventStream();turns++;
    const msg={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'toolUse',
      content:[{type:'toolCall',name:'submit_record_draft',id:'test'+turns,arguments:{items:[{field:'progress',source:'S1',text,excerpt:text,offset:0}]}}],
      usage:{input:20,output:10,cacheRead:0,cacheWrite:0,totalTokens:30,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message:msg}));return stream;
  };
});
