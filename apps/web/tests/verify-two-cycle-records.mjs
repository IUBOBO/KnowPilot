import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { runTwoMeetingCycles } from './two-meeting-cycles.mjs';
import { submitCycleProgress } from './submit-cycle-progress.mjs';

import { verifyCycleProgress,progressMaterial } from './cycle-progress.mjs';
import { startMeetingNotificationWorker } from '../../server/src/meetings/notifications/worker.ts';
import { prepareNextMeeting } from './cycle-preparation.mjs';
import { verifyCycleTask } from './cycle-task.mjs';
import { feedbackQuote,verifyCycleFeedback } from './cycle-feedback.mjs';

const quote='Second observation: three samples were repeated and one met the threshold.';
const manual='请复核下一轮试验条件。';
let firstEndpoint, nextPreparation;
let turns=0,adviceCalls=0;
function configure(models) {
  models.streamSimple=(model,context)=>{

    const prompt=context.messages.find(m=>m.role==='user').content;
    const rows=JSON.parse(typeof prompt==='string'?prompt:prompt.find(p=>p.type==='text').text);
    let spec;
    if(rows.question==='calibration' && Array.isArray(rows.sources)){
      adviceCalls++;
      const citations=['H','E'].map(prefix=>{
        const source=rows.sources.find(s=>s.id.startsWith(prefix));assert(source);
        return {id:source.id,excerpt:source.text.slice(0,20)};
      });
      spec={name:'propose_research_advice',arguments:{items:['compare','repeat','mentor','evidence'].map((action,i)=>({
        kind:i%2?'待验证假设':'建议',basis:'历史与文献',action,method:['records','replicate','discussion','literature'][i],citations
      }))}};
    } else if (Array.isArray(rows) && rows.some(r=>r.id==='description')) {
      assert(!JSON.stringify(rows).includes('example.invalid'));
      const file=rows.find(r=>r.text===progressMaterial);
      assert(file);
      spec={name:'select_progress_evidence',arguments:{items:[{kind:'summary',source:file.id,excerpt:progressMaterial}]}};
    } else if (rows.utterance !== undefined) {
      assert.equal(rows.utterance, feedbackQuote.repeat(2));
      spec={name:'select_feedback_quote',arguments:{excerpt:feedbackQuote,offset:rows.utterance.lastIndexOf(feedbackQuote)}};
    } else {
      turns++;
      assert.equal(new Set(rows.map(s=>s.source)).size,rows.length);
      const first=rows.find(s=>s.preview.includes('First observation:'));
      const second=rows.find(s=>s.preview.includes('Second observation:'));
      assert(first && second && first.source!==second.source);
      const history=rows.find(s=>s.kind==='history'&&s.preview===manual);
      assert(history);
      if(turns===2)assert(context.messages.some(m=>m.role==='toolResult' && JSON.stringify(m.content).includes(manual)));
      if(turns===3)assert(context.messages.some(m=>m.role==='toolResult' && JSON.stringify(m.content).includes(quote)));
      spec=turns===1?{name:'read_record_source',arguments:{source:history.source}}:turns===2?{name:'read_record_source',arguments:{source:second.source}}:
        {name:'submit_record_draft',arguments:{items:[{field:'fact',source:second.source,text:quote,excerpt:quote,offset:0},{field:'question',source:history.source,text:manual,excerpt:manual,offset:0}]}};
    }
    const stream=createAssistantMessageEventStream();
    const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'toolUse',
      content:[{type:'toolCall',id:'fixture-'+turns,...spec}],usage:{input:30,output:20,cacheRead:0,cacheWrite:0,totalTokens:50,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message}));return stream;
  };
}
await runTwoMeetingCycles(async ctx=>{
  const {student,mentor,config,db,id,index}=ctx;
  const endpoint='/api/v1/meetings/'+id+'/confirmed-record/student-a';
  const versions=async()=>{const response=await mentor.request.get(endpoint);assert.equal(response.status(),200);return (await response.json()).versions;};
  async function confirm(){
    assert.deepEqual(await versions(),[]);
    await student.getByRole('button',{name:'确认个人记录'}).click();
    await student.getByRole('button',{name:'确认保存正式版本'}).click();
    await student.getByText('正式记录已保存。').waitFor();
    const saved=(await versions())[0];
    await verifyCycleFeedback(ctx,saved.id);
    const recordUrl=student.url();
    await verifyCycleTask(ctx,saved.id);
    await verifyCycleProgress(ctx);
    await student.goto(recordUrl);
    return saved;
  }
  if(index===1){config.deepseekApiKey='offline-fixture';config.modelBaseUrl='https://fixture.invalid';}
  if(index===1){
    assert(nextPreparation.api.includes('/'+id+'/'));
    const carried=await nextPreparation.read(student);
    assert.equal(carried.meeting.status,'held');
    assert.equal(carried.canEdit,false);
    assert.equal(carried.versions.length,2);
    assert.deepEqual(nextPreparation.persisted(),nextPreparation.snapshots);
  }
  const meetingPage=student.url();
  const base='/api/v1/meeting-notifications';
  const clock=()=>Date.now()+8*86400000;
  const stop=startMeetingNotificationWorker(db,clock);
  let record;
  try {
    await student.waitForFunction(async({base,id})=>(await (await fetch(base)).json()).items.some(i=>i.kind==='record'&&i.occurrenceId===id),{base,id});
    record=(await (await student.request.get(base)).json()).items.find(i=>i.kind==='record'&&i.occurrenceId===id);
    await student.goto('/meeting-notifications');
    const row=student.locator('.notification-list li').filter({hasText:'确认个人组会记录'}).filter({has:student.locator('a[href*="'+id+'"]')});
    await row.getByRole('button',{name:/标为已读/}).click();
    await row.getByText('已读',{exact:true}).waitFor();
  } finally {stop();}
  const restarted=startMeetingNotificationWorker(db,clock);
  try {
    await new Promise(resolve=>setTimeout(resolve,30));
    const inbox=await (await student.request.get(base)).json(),items=inbox.items.filter(i=>i.id===record.id);
    assert.equal(items.length,1);assert(items[0].readAt);
    assert.equal(inbox.items.filter(i=>i.kind==='record'&&i.occurrenceId===id).length,1);
    const peer=await ctx.principal('peer-a');
    assert(!(await (await peer.request.get(base)).json()).items.some(i=>i.id===record.id));
    assert.equal((await peer.request.post(base+'/'+record.id+'/read',{data:{}})).status(),404);
  } finally {restarted();}
  await student.goto(meetingPage);
  await submitCycleProgress(ctx);
  const panel=student.locator('section').filter({has:student.getByRole('heading',{name:'个人组会记录草稿'})});
  if(index===0){
    await panel.getByText('模型未配置，可手动填写。').waitFor();
    await panel.getByRole('button',{name:'添加当前问题'}).click();
    await panel.getByLabel('当前问题内容').fill('请复核下一轮试验条件。');
    await panel.getByRole('button',{name:'保存记录草稿'}).click();
    await panel.getByText('私人记录草稿已保存。').waitFor();
    assert.equal(turns,0);firstEndpoint=endpoint;assert.equal((await confirm()).items[0].text,manual);
    db.prepare(`INSERT INTO people(id,name,user_id,created_at,updated_at)
      VALUES('cycle-person','周期验收学生','student-a',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`).run();
    const archivePath='/api/v1/growth/people/cycle-person';
    const admin=await ctx.principal('admin');
    const response=await admin.request.get(archivePath);
    assert.equal(response.status(),200);
    const archive=await response.json();
    assert(archive.past.some(e=>e.kind==='record' && e.detail.includes(manual)));
    assert(archive.past.every(e=>e.href===null));
    assert.equal((await (await ctx.principal('peer-a')).request.get(archivePath)).status(),404);
    nextPreparation=await prepareNextMeeting(ctx);
  }else{
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button',{name:'整理为记录草稿'}).click();
    await panel.getByText('整理完成，请核对来源与草稿。').waitFor();
    await panel.locator('summary').filter({hasText:'第 2 页'}).click();
    await panel.locator('blockquote').getByText(quote).waitFor();
    const data=await (await student.request.get('/api/v1/meetings/'+id+'/record-draft')).json();
    const a=data.draft.items[0].anchor;
    const file=db.prepare("SELECT id,blocks_json FROM meeting_materials WHERE occurrence_id=? AND name='两页对照.pdf'").get(id);
    assert.equal(a.sourceId,file.id);
    const block=JSON.parse(file.blocks_json).find(b=>b.index===a.block);
    assert.equal(a.page,2);assert.equal(a.page,block.page);
    assert.equal(block.text.slice(a.offset,a.offset+a.excerpt.length),quote);
    assert.equal(turns,3);
    const version=await confirm();
    db.prepare("INSERT INTO documents(id,material,title,content_hash,created_at,status,consent_confirmed_by,consent_confirmed_at) VALUES('advice-fixture','paper','合成校准资料','fixture','2025','ready','student-a','2025')").run();
    db.prepare("INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,section_path,token_count) VALUES('advice-block','advice-fixture',0,'calibration reference check','calibration reference check',2,'[]',3)").run();
    const group=(await (await student.request.get('/api/v1/research-advice')).json()).find(s=>s.owner==='student-a').groupId;
    const api='/api/v1/research-advice/'+group+'/student-a';
    const input={question:'calibration',cutoff:new Date(Date.now()+1).toISOString(),documents:['advice-fixture']};
    const p=await (await student.request.post(api+'/preview',{data:input})).json();
    const send={...input,model:p.model,destination:p.destination,digest:p.digest,consent:true};
    assert.equal((await student.request.post(api+'/generate',{data:{...send,consent:false}})).status(),403);
    assert.equal((await (await ctx.principal('mentor-b')).request.post(api+'/generate',{data:send})).status(),404);
    assert.equal(adviceCalls,0);assert(!p.overBudget);
    const res=await student.request.post(api+'/generate',{data:send});assert.equal(res.status(),200);
    const [saved]=await res.json();assert.equal(new Set(saved.items.map(i=>i.proposal)).size,4);assert.equal(adviceCalls,1);
    for(const item of saved.items)for(const c of item.citations)assert(p.sources.find(s=>s.id===c.id).text.includes(c.excerpt));
    const shared=async()=>await (await mentor.request.get(api)).json();
    assert.deepEqual(await shared(),[]);
    const decision=api+'/'+saved.id+'/decision';
    assert.equal((await student.request.post(decision,{data:{state:'已采纳'}})).status(),200);
    assert.equal((await student.request.post(decision,{data:{shared:true}})).status(),200);
    assert.equal((await shared())[0].state,'已采纳');
    assert.equal((await student.request.post(decision,{data:{shared:false}})).status(),200);
    assert.deepEqual(await shared(),[]);
    assert.equal(version.items[0].anchor.page,2);assert.equal(version.items[1].anchor.kind,'history');
    const beforePreparation=student.url();
    const preparation=await prepareNextMeeting(ctx);
    await student.goto(beforePreparation);
    const original=()=>db.prepare('SELECT id,items_json FROM meeting_record_versions ORDER BY id').all();
    const bytes=original();
    const sub='/api/v1/meetings/'+id+'/submissions/student-a';
    const rev=(await (await student.request.get(sub)).json()).revision;
    assert.equal((await student.request.post(sub+'/materials/'+file.id,{data:{action:'remove',revision:rev}})).status(),200);
    const masked=(await versions())[0].items;
    assert.equal(masked[0].unavailable,true);assert.equal(masked[0].anchor,null);
    assert(!JSON.stringify(masked).includes(quote));assert.equal(masked[1].text,manual);
    assert.equal((await student.request.post(firstEndpoint+'/withdraw',{data:{reason:'合成撤回',revision:1}})).status(),200);
    const afterWithdrawal=await (await ctx.principal('admin')).request.get('/api/v1/growth/people/cycle-person');
    assert.equal(afterWithdrawal.status(),200);
    assert(!(await afterWithdrawal.json()).past.some(e=>e.kind==='record' && e.detail.includes(manual)));
    const both=(await versions())[0].items;
    assert(both.every(i=>i.unavailable && i.anchor===null));
    assert(!JSON.stringify(both).includes(manual));assert.deepEqual(original(),bytes);
    const afterReports=await preparation.read(mentor);
    assert.equal(afterReports.versions.length,2);assert.deepEqual(preparation.persisted(),preparation.snapshots);
    assert(!JSON.stringify(afterReports.versions).includes(quote));
    const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/two-cycle-records');
    await mkdir(out,{recursive:true});
    await student.reload(); await student.getByRole('heading',{name:'已确认的个人记录'}).waitFor();
    await student.getByRole('heading',{name:'已确认的个人记录'}).locator('xpath=ancestor::section[1]').screenshot({path:join(out,'two-cycle-formal-records.png'),animations:'disabled'});
  }
},configure);
console.log('PASS two cycles: personal submission and confirmation, scoped Pi evidence and withdrawals, mentor feedback, two sources on one stable task, student report and mentor acceptance, optional progress, source-based analysis and withdrawal.');
