import assert from 'node:assert/strict';

const title='双周期重复实验与分组复核';
const noteBytes='Synthetic result: repeated trials, grouping checked.';
let firstId;

export async function verifyCycleTask({student,mentor,principal,index},versionId) {
  const subjects=await (await student.request.get('/api/v1/research-tasks')).json();
  const subject=subjects.find(s=>s.owner==='student-a' && s.groupName==='alpha');
  assert(subject);
  const root='/api/v1/research-tasks/'+subject.groupId+'/student-a';
  const board=async who=>{
    const res=await who.request.get(root);
    assert.equal(res.status(),200);
    return res.json();
  };
  const profileUrl='/api/v1/mentor-workspace/'+subject.groupId+'/student-a';
  const profile=async()=>{const r=await mentor.request.get(profileUrl);assert.equal(r.status(),200);return r.json();};
  const current=await profile();
  assert.equal(current.recent.record.id,versionId);
  assert.equal(current.pendingFeedback.length,0);
  assert.deepEqual(current.awaitingReview,[]);
  assert.equal((await (await principal('mentor-b')).request.get(profileUrl)).status(),404);
  const before=await board(student);
  assert.equal(before.tasks.length,index);
  const source=before.candidates.find(c=>c.source.kind==='feedback' && c.source.version===versionId);
  assert(source && !source.linkedTask);
  await student.goto('/research-tasks');
  await student.getByLabel('选择来源').selectOption(JSON.stringify(source.source));
  if(index===0) {
    await student.getByLabel('任务名称').fill(title);
    await student.getByRole('button',{name:'确认创建待办'}).click();
  } else {
    await student.getByLabel('处理方式').selectOption(firstId);
    await student.getByRole('button',{name:'确认关联'}).click();
  }
  await student.getByText('待办已更新。').waitFor();
  const {tasks}=await board(student);
  assert.equal(tasks.length,1);
  const [task]=tasks;
  assert.equal(task.title,title);assert.equal(task.sources.length,index+1);
  if(index===0){firstId=task.id;return;}
  assert.equal(task.id,firstId);
  const url=root+'/'+task.id+'/events';
  const row=student.getByRole('article').filter({has:student.getByRole('heading',{name:title})});
  await row.getByLabel('操作').selectOption('report');
  await row.getByLabel('备注或澄清').fill('第二轮已复测，交导师核对。');
  await row.getByLabel('可选材料').setInputFiles({name:'复测.txt',mimeType:'text/plain',buffer:Buffer.from(noteBytes)});
  const write=student.waitForResponse(r=>r.url().endsWith(url)&&r.request().method()==='POST');
  await row.getByRole('button',{name:'保存任务更新'}).click();
  assert.equal((await write).status(),200);
  const [reported]=(await board(mentor)).tasks;
  assert.deepEqual((await profile()).awaitingReview.map(t=>t.id),[firstId]);
  assert.equal(reported.state,'reported');
  assert.equal(reported.events[0].actor,'student-a');
  const file=url+'/'+reported.revision+'/file';
  for(const actor of [student,mentor]){
    const response=await actor.request.get(file);
    assert.equal(response.status(),200);
    assert.equal((await response.body()).toString(),noteBytes);
  }
  for(const actor of ['peer-a','mentor-b','admin']){
    const other=await principal(actor);
    assert.equal((await other.request.get(root)).status(),404);
    assert.equal((await other.request.get(file)).status(),404);
  }
  assert.equal((await student.request.post(url,{data:{action:'accept',revision:reported.revision,note:''}})).status(),403);
  await mentor.goto('/research-tasks');
  await mentor.getByLabel('课题组与负责人').selectOption({label:'alpha · student-a'});
  const mentorRow=mentor.getByRole('article').filter({has:mentor.getByRole('heading',{name:title})});
  await mentorRow.getByLabel('操作').selectOption('accept');
  const accepted=mentor.waitForResponse(r=>r.url().endsWith(url)&&r.request().method()==='POST');
  await mentorRow.getByRole('button',{name:'保存任务更新'}).click();
  assert.equal((await accepted).status(),200);
  const [final]=(await board(student)).tasks;
  assert.deepEqual((await profile()).awaitingReview,[]);
  assert.equal(final.id,firstId);
  assert.equal(final.state,'accepted');
  assert.equal(final.events[0].actor,'mentor-a');
  assert.deepEqual(final.events.map(e=>e.action),['accept','report','link','create']);
}

