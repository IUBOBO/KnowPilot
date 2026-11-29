import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { startMeetingNotificationWorker } from '../../server/src/meetings/notifications/worker.ts';

const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/two-cycle-records');

export async function prepareNextMeeting(ctx) {
  const {student,mentor,id,db,index,principal}=ctx;
  const next=db.prepare('SELECT n.id,n.starts_at FROM meeting_occurrences m JOIN meeting_occurrences n ON n.series_id=m.series_id AND n.sequence_no=m.sequence_no+1 WHERE m.id=?').get(id);
  assert(next);
  const path='/meeting-preparation/'+next.id+'/student-a';
  const api='/api/v1/meetings/'+next.id+'/preparation/student-a';
  const read=async who=>{const r=await who.request.get(api);assert.equal(r.status(),200);return r.json();};
  const stop=startMeetingNotificationWorker(db,()=>Date.parse(next.starts_at)-3600_000);
  try {
    await student.waitForFunction(async occ=>(await (await fetch('/api/v1/meeting-notifications')).json()).items.some(i=>i.kind==='preparation'&&i.occurrenceId===occ),next.id);
  } finally {stop();}
  await student.getByRole('link',{name:/组会通知/}).click();
  await student.locator('a[href="'+path+'"]').click();
  await student.getByRole('heading',{name:'组会准备报告',exact:true}).waitFor();
  const initial=await read(student);
  assert.equal(initial.canEdit,true);assert(initial.items.length);
  if(index===0)assert.equal(initial.ai.available,false);
  const mentorView=await read(mentor);
  if(index===1){
    assert(initial.items.some(i=>i.kind==='advice'));
    assert(!mentorView.items.some(i=>i.kind==='advice'));
  }
  const notes=['讨论已确认的观察和下次复测条件。','追加讨论下一轮的样本选择依据。'];
  for(const [i,note] of notes.entries()){
    await student.getByLabel('讨论提纲').fill(note);
    const saved=student.waitForResponse(r=>r.url().endsWith(api)&&r.request().method()==='POST');
    await student.getByRole('button',{name:'保存报告版本'}).click();
    assert.equal((await saved).status(),200);
    const current=await read(student);
    assert.equal(current.versions.length,i+1);
    assert.equal(current.versions.find(v=>v.revision===1).discussion,notes[0]);
  }
  const visible=await read(mentor);
  assert.equal(visible.canEdit,false);assert.equal(visible.versions.length,2);
  assert.equal((await (await principal('mentor-b')).request.get(api)).status(),404);
  assert.equal((await mentor.request.post(api,{data:{action:'save',revision:2,digest:visible.digest,cutoff:visible.cutoff,discussion:'无写权限'}})).status(),403);
  const versionQuery=db.prepare('SELECT revision,discussion,items_json FROM meeting_preparation_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision');
  const persisted=()=>versionQuery.all(next.id,'student-a');
  const snapshots=persisted();
  assert.deepEqual(snapshots.map(s=>s.discussion),notes);
  await mkdir(out,{recursive:true});
  await student.getByRole('heading',{name:'组会准备报告',exact:true}).scrollIntoViewIfNeeded();
  if(index===1){
    await student.screenshot({path:join(out,'preparation-two-cycle.png'),animations:'disabled'});
    await student.setViewportSize({width:360,height:800});
    assert(await student.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await student.screenshot({path:join(out,'preparation-two-cycle-mobile.png'),animations:'disabled'});
    await student.setViewportSize({width:1280,height:800});
  }
  return {read,api,persisted,snapshots};
}
