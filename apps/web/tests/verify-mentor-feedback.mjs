import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
import {withMeetingBrowser} from './meeting-browser.mjs';
import {changeMeetingAccess,createMeetingGroup} from '../../server/src/meetings/domain.ts';
import {createMeetingSeries,changeOccurrence,readSchedule} from '../../server/src/meetings/schedule/service.ts';
import {saveSubmission} from '../../server/src/meetings/submissions/service.ts';
import {collectSources} from '../../server/src/meetings/records/sources.ts';
import {saveManual} from '../../server/src/meetings/records/draft-service.ts';
import {confirmRecord} from '../../server/src/meetings/records/confirmation.ts';

const excerpt='请复核样本分组。';
let turns=0;
await withMeetingBrowser(async({principal,db,config})=>{
  const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/mentor-feedback');await mkdir(out,{recursive:true});
  const group=(await createMeetingGroup(db,'admin','合成科研组')).id;
  for(const userId of ['mentor-a','student-a'])await changeMeetingAccess(db,'admin',group,{kind:'membership',enabled:true,userId});
  await changeMeetingAccess(db,'admin',group,{kind:'series-creator',enabled:true,userId:'mentor-a'});
  await changeMeetingAccess(db,'admin',group,{kind:'mentorship',enabled:true,mentorId:'mentor-a',studentId:'student-a'});
  const now=new Date('2026-10-10T12:00Z');
  const series=await createMeetingSeries(db,group,'mentor-a',{title:'秋季科研组会',anchorDate:'2026-10-10',localTime:'08:00',timeZone:'UTC'},now);
  const occ=(await readSchedule(db,group,series.id,'mentor-a')).occurrences[0].id;
  await changeOccurrence(db,group,series.id,occ,'mentor-a',{action:'hold',expectedRevision:1},now);
  await saveSubmission(db,occ,'student-a',{action:'submit',revision:0,text:'本周完成初步统计。'});
  const sourceVersion=(await collectSources(db,occ,'student-a')).version;
  await saveManual({db,config},occ,'student-a',{sourceVersion,revision:0,items:[{field:'progress',text:'初步统计完成。'}]});
  await confirmRecord(db,occ,'student-a','student-a',{sourceVersion,draftRevision:1,revision:0,requestId:'browser-confirm-1',reason:''});
  const mentor=await principal('mentor-a');
  await mentor.goto('/meetings');await mentor.getByRole('link',{name:'student-a · 秋季科研组会'}).click();
  const panel=mentor.locator('section').filter({has:mentor.getByRole('heading',{name:'导师反馈',exact:true})}).last();
  await panel.getByLabel('正式反馈',{exact:true}).fill('下次汇报请带上误差分析。');
  await panel.getByRole('button',{name:'确认发布手写反馈'}).click();
  await panel.getByText('正式反馈已保存，学生可见。').waitFor();
  await panel.getByText('从带说话人的转写提取候选').click();
  await panel.getByLabel('本人转写原文').fill('mentor-a：'+excerpt+excerpt);
  assert(await panel.getByRole('button',{name:'提取待确认反馈'}).isDisabled());
  await panel.getByLabel(/我已核对原文/).check();await panel.getByLabel(/同意本次将该条发言/).check();
  await panel.getByRole('button',{name:'提取待确认反馈'}).click();await panel.getByRole('button',{name:'核对候选'}).waitFor();
  await panel.getByText('发言来源 · 导师核对的转写').click();
  await panel.getByText('最初提取 · 位置 '+('mentor-a：'+excerpt).length+' · '+excerpt,{exact:true}).waitFor();
  await panel.getByRole('button',{name:'核对候选'}).click();
  await panel.getByLabel('拟发布内容').fill('请按批次复核样本分组。');
  await panel.getByRole('heading',{name:'导师反馈',exact:true}).scrollIntoViewIfNeeded();
  await mentor.screenshot({path:join(out,'mentor-review.png'),animations:'disabled'});
  await panel.getByRole('button',{name:'确认发布',exact:true}).click();await panel.getByText('正式反馈已保存，学生可见。').waitFor();
  const student=await principal('student-a');await student.setViewportSize({width:360,height:800});
  await student.goto('/meetings/'+occ);await student.getByRole('link',{name:'我的会后提交'}).click();
  const studentPanel=student.locator('section').filter({has:student.getByRole('heading',{name:'导师反馈',exact:true})}).last();
  await studentPanel.getByText('请按批次复核样本分组。',{exact:true}).first().waitFor();
  assert.equal(await studentPanel.getByText(excerpt,{exact:true}).count(),0);
  assert.equal(await studentPanel.getByRole('button',{name:'核对候选'}).count(),0);
  assert.equal(await studentPanel.getByRole('button',{name:'修订本人反馈'}).count(),0);
  await studentPanel.getByRole('heading',{name:'导师反馈',exact:true}).scrollIntoViewIfNeeded();
  await student.screenshot({path:join(out,'student-feedback.png'),animations:'disabled'});
  assert(await student.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  assert.equal(turns,1);
  console.log('PASS real Edge: manual feedback, explicit consent, candidate preview and revision, student-only published feedback at 360px.');
},(models,config)=>{
  config.deepseekApiKey='synthetic-only';config.modelBaseUrl='https://fixture.invalid';
  models.streamSimple=model=>{
    turns++;const stream=createAssistantMessageEventStream();
    const msg={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'toolUse',
      content:[{type:'toolCall',name:'select_feedback_quote',id:'e'+turns,arguments:{excerpt,offset:excerpt.length}}],
      usage:{input:20,output:10,cacheRead:0,cacheWrite:0,totalTokens:30,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message:msg}));return stream;
  };
});
