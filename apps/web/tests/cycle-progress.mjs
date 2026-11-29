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
    const file=api+'/'+entry.id+'/materials/'+entry.materials[0].id;
    assert.equal((await (await mentor.request.get(file)).body()).toString(),progressMaterial);
    for(const id of ['peer-a','mentor-b','admin'])assert.equal((await (await principal(id)).request.get(file)).status(),404);
    await student.getByRole('button',{name:'撤回进展'}).click();
    await student.getByRole('button',{name:'确认撤回',exact:true}).click();
    await student.getByText('进展已撤回。').waitFor();
    const visible=await read(mentor);
    assert(!JSON.stringify(visible).includes(progressMaterial));assert(!JSON.stringify(visible).includes(text));
    assert.equal((await mentor.request.get(file)).status(),404);
  } finally { if(stop)await stop(); }
}

