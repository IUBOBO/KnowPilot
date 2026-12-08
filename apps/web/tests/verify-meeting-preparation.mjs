import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createLabModels} from '../../server/src/agent/models.ts';
import {seedProgress} from '../../server/src/meetings/progress/test-fixture.ts';
import {withMeetingBrowser} from './meeting-browser.mjs';

import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
let excerpt,id,calls=0;
await withMeetingBrowser(async({db,config,principal})=>{
 const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/preparation');await mkdir(out,{recursive:true});
 const f=await seedProgress({db,config,models:createLabModels()});
 const room=db.prepare('SELECT id FROM meeting_occurrences WHERE series_id=? AND sequence_no=1').get(f.series);
 db.prepare("UPDATE meeting_occurrences SET status='rescheduled',starts_at=? WHERE id=?").run(new Date(Date.now()+86400000).toISOString(),room.id);
 const a=await principal(f.owner),m=await principal(f.mentor);
 await a.goto('/student-workspace');
 const reading=a.waitForResponse(r=>r.url().includes('/preparation/')&&r.request().method()==='GET');await a.getByRole('link',{name:'查看组会准备报告'}).click();
 const initial=await (await reading).json();id=initial.ai.sources[0].id;excerpt=initial.ai.sources[0].text.slice(0,10);
 await a.getByText('可选的 AI 讨论提纲').click();await a.getByLabel(/同意发送上述内容/).check();
 await a.getByRole('button',{name:'生成待核验提纲'}).click();await a.getByRole('button',{name:'采纳到待保存提纲'}).click();
 await a.getByLabel('讨论提纲').fill('下次讨论第一轮校准。');await a.getByRole('button',{name:'保存报告版本'}).click();await a.getByText('准备报告已保存。').waitFor();
 await a.getByLabel('讨论提纲').fill('补充实验条件。');await a.getByRole('button',{name:'保存报告版本'}).click();await a.getByText(/第 2 版 ·/).click();
 await a.getByText(/相比第 1 版/).waitFor();await a.getByText('已采纳的 AI 讨论建议').first().waitFor();assert.equal(calls,1);await a.screenshot({path:join(out,'preparation-versions.png'),animations:'disabled'});
 await m.goto('/mentor-workspace');await m.getByText(/本场待讨论问题/).first().click();await m.getByRole('link',{name:'查看组会准备报告'}).first().click();await m.setViewportSize({width:360,height:800});await m.getByText(/第 2 版 ·/).waitFor();
 assert.equal(await m.getByRole('button',{name:'保存报告版本'}).count(),0);assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await m.screenshot({path:join(out,'preparation-mentor-mobile.png'),animations:'disabled'});
 const peer=await principal('student-b');await peer.goto('/meeting-preparation/'+room.id+'/'+f.owner);await peer.getByRole('alert').waitFor();
 console.log('PASS Edge: scoped upcoming report, two manual versions and comparison, read-only mentor, 360px, unauthorized peer.');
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
