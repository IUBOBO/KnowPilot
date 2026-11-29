import assert from 'node:assert/strict';
import { startProgressWorker } from '../../server/src/meetings/progress/worker.ts';

export const progressMaterial='Repeat cycle evidence: independent calibration matched the log.';
const declaredLink='https://example.invalid/student-declared-note';
const taskTitle='双周期重复实验与分组复核';
let stableTask;
export async function verifyCycleProgress({student,mentor,principal,index,db,config}) {
  const opt=(await (await student.request.get('/api/v1/research-progress')).json()).find(o=>o.ownerId==='student-a');
  const api='/api/v1/research-progress/'+opt.id+'/cycles/'+index+'/student-a';
  const read=async who=>{const res=await who.request.get(api);assert.equal(res.status(),200);return res.json();};
  const before=await read(mentor);
  assert.equal(opt.cycle.sequence,index);
  assert.deepEqual(before.updates,[]);
  await student.goto('/research-progress');
  await student.getByText('尚未更新。周期内可自愿提交进展。').waitFor();
  const text=index===0?'本轮自愿记录定标安排。':'完成本轮补充复测。';
  await student.getByLabel('进展描述').fill(text);
  await student.getByLabel('相关链接').fill(declaredLink);
  await student.getByLabel(new RegExp(taskTitle)).check();
  const stop=index===1?startProgressWorker(db,config):undefined;
  let entry;
  try {
    if(index===1)await student.getByLabel('补充材料').setInputFiles({name:'进展复测.txt',mimeType:'text/plain',buffer:Buffer.from(progressMaterial)});
    await student.getByRole('button',{name:'提交进展'}).click();
    await student.getByText('进展已保存。').waitFor();
    await student.getByText(/学生提供，访问状态未核验/).waitFor();
    if(index===1)await student.getByText(/字节 · 可读取/).waitFor();
    [entry]=(await read(mentor)).updates;
    assert.equal(entry.text,text);assert.equal(entry.analysis,null);
    assert.deepEqual(entry.links,[declaredLink]);assert.equal(entry.materials.length,index);
    assert.equal(entry.taskIds.length,1);
    if(index===0){stableTask=entry.taskIds[0];return;}
    assert.equal(entry.taskIds[0],stableTask);
    await student.getByRole('button',{name:'分析材料'}).click();
    await student.getByRole('button',{name:'授权并分析'}).click();
    await student.getByText('分析已保存。').waitFor();
    const published=(await read(mentor)).updates[0];
    const selected=JSON.parse(published.analysis.summary)[0];
    assert.equal(selected.excerpt,progressMaterial);assert.equal(selected.title,'进展复测.txt');
    assert.equal(published.text,text);assert.deepEqual(published.taskIds,[stableTask]);
    const subjects=await (await student.request.get('/api/v1/research-history')).json();
    const group=subjects.find(s=>s.owner==='student-a'&&s.groupName==='alpha').groupId;
    const history='/api/v1/research-history/'+group+'/student-a';
    const archive=async()=>{const r=await mentor.request.get(history);assert.equal(r.status(),200);return r.json();};
    const workspace=async()=>{
      const response=await student.request.get('/api/v1/student-workspace');
      assert.equal(response.status(),200);
      const snapshot=await response.json();
      assert.equal(snapshot.ownerId,'student-a');
      return snapshot.groups.find(g=>g.id===group);
    };
    const overview=await workspace();
    assert.equal(overview.meetings.filter(m=>m.submission==='submitted' && m.versionId).length,2);
    assert.equal(overview.series.find(s=>s.id===opt.id).updates,1);
    assert.deepEqual(overview.tasks,{active:0,blocked:0,reported:0});
    const view=await archive();
    const count=(v,label)=>v.metrics.find(m=>m.label===label).numerator.length;
    assert.equal(count(view,'个人记录覆盖'),2);
    assert.equal(count(view,'正式导师反馈'),2);
    assert.equal(count(view,'周期进展'),2);
    assert.equal(count(view,'期末待办验收'),1);
    assert.equal(view.metrics.find(m=>m.label==='期末待办验收').denominator.length,1);
    assert(view.sources.filter(s=>s.kind==='feedback').every(s=>s.detail.includes('导师已验收')));
    const ids=new Set(view.sources.map(s=>s.id));
    for(const m of view.metrics)for(const id of [...m.numerator,...m.denominator??[]])assert(ids.has(id));
    assert.equal(view.achievements.filter(a=>a.url===declaredLink).length,1);
    for(const id of ['peer-a','mentor-b','admin'])assert.equal((await (await principal(id)).request.get(history)).status(),404);
    const file=api+'/'+entry.id+'/materials/'+entry.materials[0].id;
    assert.equal((await (await mentor.request.get(file)).body()).toString(),progressMaterial);
    for(const id of ['peer-a','mentor-b','admin'])assert.equal((await (await principal(id)).request.get(file)).status(),404);
    await student.getByRole('button',{name:'撤回进展'}).click();
    await student.getByRole('button',{name:'确认撤回',exact:true}).click();
    await student.getByText('进展已撤回。').waitFor();
    assert.equal((await workspace()).series.find(s=>s.id===opt.id).updates,0);
    const after=await archive();
    assert.equal(count(after,'周期进展'),1);
    assert(!after.achievements.some(a=>a.name==='进展复测.txt'));
    const visible=await read(mentor);
    assert(!JSON.stringify(visible).includes(progressMaterial));assert(!JSON.stringify(visible).includes(text));
    assert.equal((await mentor.request.get(file)).status(),404);
  } finally { if(stop)await stop(); }
}

