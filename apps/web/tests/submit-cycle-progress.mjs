import assert from 'node:assert/strict';
import { PDFDocument } from '@napi-rs/canvas';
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
      const pdf = new PDFDocument({title:'Synthetic page locator'});
      const sentences = ['First observation: the reference batch contains four samples.',
        'Second observation: three samples were repeated and one met the threshold.'];
      for (const line of sentences) {
        const page = pdf.beginPage(700,400);
        page.font = '14px Arial';
        page.fillText(line,30,160);
        pdf.endPage();
      }
      const pdfName = '两页对照.pdf';
      await student.locator('input[type=file]').setInputFiles({
        name:pdfName,mimeType:'application/pdf',buffer:Buffer.from(pdf.close()),
      });
      await student.getByRole('button',{name:'上传材料'}).click();
      const pdfRow = student.getByRole('listitem').filter({hasText:pdfName});
      await pdfRow.filter({hasText:'解析完成'}).waitFor();
      const stored = db.prepare("SELECT blocks_json FROM meeting_materials WHERE occurrence_id=? AND owner_id=? AND name=? AND status='ready'").get(id,'student-a',pdfName);
      const blocks = JSON.parse(stored.blocks_json);
      for (const [i,line] of sentences.entries()) {
        const matches = blocks.filter(block=>block.text.includes(line));
        assert.equal(matches.length,1);
        assert.equal(matches[0].page,i+1);
      }
      assert.equal(new Set(blocks.map(block=>block.index)).size,blocks.length);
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
  assert.equal(result.materials.length,index===1?2:0);
  for (const file of result.materials) assert.equal(file.status,'ready');
  for (const viewer of ['peer-a','mentor-b','admin']) {
    assert.equal((await (await principal(viewer)).request.get(api)).status(),404);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM documents').get().n,0);
}
