import assert from 'node:assert/strict';
import { startPrivateMaterialWorker } from '../../server/src/meetings/submissions/worker.ts';

export async function submitCycleProgress({ student, mentor, principal, db, config, cycle, id, index }) {
  const api = '/api/v1/meetings/' + id + '/submissions/student-a';
  await student.getByRole('link', {name:'我的会后提交'}).click();
  await student.getByLabel('本次科研进展与问题').fill(cycle.submitted);
  await student.getByRole('button', {name:'保存草稿'}).click();
  await student.getByText('草稿已保存。').waitFor();
  assert.equal((await mentor.request.get(api)).status(),404);
  if (index === 1) {
    const stop = startPrivateMaterialWorker(db,config);
    try {
      await student.locator('input[type=file]').setInputFiles({
        name:'模拟复测.txt',mimeType:'text/plain',buffer:Buffer.from('privatecycleprobebeta '+cycle.submitted),
      });
      await student.getByRole('button',{name:'上传材料'}).click();
      await student.getByText('解析完成',{exact:false}).waitFor();
    } finally { await stop(); }
  }
  await student.getByRole('button',{name:'提交给导师'}).click();
  await student.getByRole('button',{name:'确认',exact:true}).click();
  await student.getByText('已提交给有指导权限的导师。').waitFor();
  const response = await mentor.request.get(api);
  assert.equal(response.status(),200);
  const result = await response.json();
  assert.equal(result.state,'submitted');
  assert.equal(result.text,cycle.submitted);
  assert.equal(result.materials.length,index);
  if (index === 1) assert.equal(result.materials[0].status,'ready');
  for (const viewer of ['peer-a','mentor-b','admin']) {
    assert.equal((await (await principal(viewer)).request.get(api)).status(),404);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM documents').get().n,0);
}
