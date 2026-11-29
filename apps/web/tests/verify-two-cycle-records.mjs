import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { runTwoMeetingCycles } from './two-meeting-cycles.mjs';
import { submitCycleProgress } from './submit-cycle-progress.mjs';

const quote='Second observation: three samples were repeated and one met the threshold.';
let turns=0;
function configure(models) {
  models.streamSimple=(model,context)=>{
    turns++;
    const prompt=context.messages.find(m=>m.role==='user').content;
    const rows=JSON.parse(typeof prompt==='string'?prompt:prompt.find(p=>p.type==='text').text);
    assert.equal(new Set(rows.map(s=>s.source)).size,rows.length);
    const first=rows.find(s=>s.preview.includes('First observation:'));
    const second=rows.find(s=>s.preview.includes('Second observation:'));
    assert(first && second && first.source!==second.source);
    if(turns===2)assert(context.messages.some(m=>m.role==='toolResult' && JSON.stringify(m.content).includes(quote)));
    const spec=turns===1?{name:'read_record_source',arguments:{source:second.source}}:
      {name:'submit_record_draft',arguments:{items:[{field:'fact',source:second.source,text:quote,excerpt:quote,offset:0}]}};
    const stream=createAssistantMessageEventStream();
    const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'toolUse',
      content:[{type:'toolCall',id:'fixture-'+turns,...spec}],usage:{input:30,output:20,cacheRead:0,cacheWrite:0,totalTokens:50,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message}));return stream;
  };
}
await runTwoMeetingCycles(async ctx=>{
  const {student,config,db,id,index}=ctx;
  if(index===1){config.deepseekApiKey='offline-fixture';config.modelBaseUrl='https://fixture.invalid';}
  await submitCycleProgress(ctx);
  const panel=student.locator('section').filter({has:student.getByRole('heading',{name:'个人组会记录草稿'})});
  if(index===0){
    await panel.getByText('模型未配置，可手动填写。').waitFor();
    await panel.getByRole('button',{name:'添加当前问题'}).click();
    await panel.getByLabel('当前问题内容').fill('请复核下一轮试验条件。');
    await panel.getByRole('button',{name:'保存记录草稿'}).click();
    await panel.getByText('私人记录草稿已保存。').waitFor();
    assert.equal(turns,0);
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
    assert.equal(turns,2);
    const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/two-cycle-records');
    await mkdir(out,{recursive:true});
    await panel.screenshot({path:join(out,'two-cycle-pdf-anchor.png'),animations:'disabled'});
  }
},configure);
console.log('PASS offline two-cycle records: manual entry then two-turn Pi tool call with distinct source IDs and verified physical PDF page 2 anchor');
