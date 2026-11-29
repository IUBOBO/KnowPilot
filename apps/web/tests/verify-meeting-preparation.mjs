import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createLabModels} from '../../server/src/agent/models.ts';
import {seedProgress} from '../../server/src/meetings/progress/test-fixture.ts';
import {withMeetingBrowser} from './meeting-browser.mjs';

await withMeetingBrowser(async({db,config,principal})=>{
 const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/preparation');await mkdir(out,{recursive:true});
 const f=seedProgress({db,config,models:createLabModels()});
 const room=db.prepare('SELECT id FROM meeting_occurrences WHERE series_id=? AND sequence_no=1').get(f.series);
 db.prepare("UPDATE meeting_occurrences SET status='rescheduled',starts_at=? WHERE id=?").run(new Date(Date.now()+86400000).toISOString(),room.id);
 const a=await principal(f.owner),m=await principal(f.mentor);
 await a.goto('/student-workspace');await a.getByRole('link',{name:'查看组会准备报告'}).click();
 await a.getByLabel('讨论提纲').fill('下次讨论第一轮校准。');await a.getByRole('button',{name:'保存报告版本'}).click();await a.getByText('准备报告已保存。').waitFor();
 await a.getByLabel('讨论提纲').fill('补充实验条件。');await a.getByRole('button',{name:'保存报告版本'}).click();await a.getByText(/第 2 版 ·/).click();
 await a.getByText(/相比第 1 版/).waitFor();await a.screenshot({path:join(out,'preparation-versions.png'),animations:'disabled'});
 await m.goto('/meeting-preparation/'+room.id+'/'+f.owner);await m.setViewportSize({width:360,height:800});await m.getByText(/第 2 版 ·/).waitFor();
 assert.equal(await m.getByRole('button',{name:'保存报告版本'}).count(),0);assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await m.screenshot({path:join(out,'preparation-mentor-mobile.png'),animations:'disabled'});
 const peer=await principal('student-b');await peer.goto('/meeting-preparation/'+room.id+'/'+f.owner);await peer.getByRole('alert').waitFor();
 console.log('PASS Edge: scoped upcoming report, two manual versions and comparison, read-only mentor, 360px, unauthorized peer.');
});
