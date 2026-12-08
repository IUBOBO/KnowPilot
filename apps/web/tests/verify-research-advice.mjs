import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {withMeetingBrowser} from './meeting-browser.mjs';
import {seedHistory} from '../../server/src/meetings/history/fixture.ts';
import {createLabModels} from '../../server/src/agent/models.ts';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
let excerpt,id,calls=0;
await withMeetingBrowser(async({principal,db,config})=>{
  const f=await seedHistory({db,config,models:createLabModels()});
  const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/research-advice');await mkdir(out,{recursive:true});
  const owner=await principal(f.owner),mentor=await principal(f.mentor);
  const url='/research-advice?group='+f.group+'&owner='+f.owner;
  await owner.goto('/meetings');await owner.getByRole('link',{name:'科研优化建议'}).click();
  await owner.goto(url);await owner.getByLabel('研究问题').fill('如何核对两个周期的时序观测？');
  const response=owner.waitForResponse(r=>r.url().endsWith('/preview'));
  await owner.getByRole('button',{name:'预览发送范围'}).click();
  const preview=await (await response).json();
  const source=preview.sources.find(s=>s.kind==='history'&&s.text.includes('时'));assert(source);
  id=source.id;excerpt=source.text.slice(0,24);
  const generate=owner.getByRole('button',{name:'生成建议'});assert(await generate.isDisabled());assert.equal(calls,0);
  await owner.getByLabel(/我有权将/).check();await generate.click();
  await owner.getByRole('heading',{name:/待验证假设 · 对照所引记录/}).waitFor();
  await owner.getByText(/历史依据 ·/).first().click();
  await owner.getByText(excerpt,{exact:true}).waitFor();
  await owner.screenshot({path:join(out,'advisor-owner.png'),animations:'disabled'});
  await owner.getByRole('button',{name:'采纳建议'}).click();await owner.getByText(/已采纳 · 私人建议/).waitFor();
  await mentor.goto(url);await mentor.getByText('暂无可见建议。').waitFor();
  await owner.getByRole('button',{name:'共享给授权导师'}).click();await owner.getByText(/已采纳 · 已共享/).waitFor();
  await mentor.setViewportSize({width:360,height:800});await mentor.reload();
  await mentor.getByRole('heading',{name:/待验证假设 · 对照/}).waitFor();
  assert.equal(await mentor.getByRole('button',{name:'生成建议'}).count(),0);
  assert.equal(await mentor.getByRole('button',{name:'采纳建议'}).count(),0);
  assert(await mentor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await mentor.screenshot({path:join(out,'advisor-mentor-mobile.png'),animations:'disabled'});
  db.prepare('UPDATE users SET display_name=? WHERE id=?').run('学生改名',f.owner);
  await owner.reload();await owner.getByRole('button',{name:'停止共享'}).click();
  db.prepare('UPDATE users SET display_name=? WHERE id=?').run(f.owner,f.owner);await owner.reload();await owner.getByText(/已采纳 · 私人建议/).waitFor();
  await mentor.reload();await mentor.getByText('暂无可见建议。').waitFor();
  assert.equal(calls,1);console.log('PASS Edge: owner scope, consent, exact cited excerpt, decision, explicit mentor sharing/revocation and narrow screen.');
},(models,config)=>{
  config.deepseekApiKey='synthetic';config.modelBaseUrl='https://fixture.invalid';
  models.streamSimple=model=>{
    calls++;const stream=createAssistantMessageEventStream();
    const msg={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'toolUse',
      content:[{type:'toolCall',name:'propose_research_advice',id:'synthetic',arguments:{items:[{kind:'待验证假设',basis:'个人历史',action:'compare',method:'records',citations:[{id,excerpt}]}]}}],
      usage:{input:50,output:20,cacheRead:0,cacheWrite:0,totalTokens:70,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message:msg}));return stream;
  };
});
