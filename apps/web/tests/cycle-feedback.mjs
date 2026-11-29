import assert from 'node:assert/strict';

export const feedbackQuote='请复核样本分组。';
export async function verifyCycleFeedback({student,mentor,principal,id,index},versionId) {
  const api='/api/v1/meetings/'+id+'/feedback/student-a/'+versionId;
  const read=async page=>{
    const response=await page.request.get(api);
    assert.equal(response.status(),200);
    return response.json();
  };
  await mentor.goto('/meetings/'+id+'/submissions/student-a');
  const panel=mentor.getByRole('heading',{name:'导师反馈',exact:true}).locator('xpath=ancestor::section[1]');
  const formal=index===0?'请在下轮提交重复实验的结果。':'按批次复核样本分组。';
  if(index===0){
    await panel.getByLabel('正式反馈',{exact:true}).fill(formal);
    await panel.getByRole('button',{name:'确认发布手写反馈'}).click();
  }else{
    const transcript='mentor-a：'+feedbackQuote.repeat(2);
    await panel.getByText('从带说话人的转写提取候选').click();
    await panel.getByLabel('本人转写原文').fill(transcript);
    await panel.getByLabel(/我已核对原文/).check();
    await panel.getByLabel(/同意本次将该条发言/).check();
    await panel.getByRole('button',{name:'提取待确认反馈'}).click();
    await panel.getByRole('button',{name:'核对候选'}).waitFor();
    const [candidate]=(await read(mentor)).entries;
    assert.equal(candidate.status,'pending');
    assert.equal(candidate.candidate,feedbackQuote);
    assert.equal(candidate.candidateOffset,transcript.lastIndexOf(feedbackQuote));
    assert(candidate.candidateOffset>transcript.indexOf(feedbackQuote));
    assert.deepEqual((await read(student)).entries,[]);
    await student.reload();
    await student.getByText('本版记录暂无可见反馈。').waitFor();
    await panel.getByRole('button',{name:'核对候选'}).click();
    await panel.getByLabel('拟发布内容').fill(formal);
    await panel.getByRole('button',{name:'确认发布',exact:true}).click();
  }
  await panel.getByText('正式反馈已保存，学生可见。').waitFor();
  const [entry]=(await read(student)).entries;
  assert.equal(entry.status,'confirmed');
  assert.equal(entry.versions[0].text,formal);
  assert.equal(entry.candidate,null);
  assert.equal(entry.candidateOffset,null);
  assert.equal(entry.source?.text??'','');
  await student.reload();
  await student.getByText(formal,{exact:true}).first().waitFor();
  for(const user of ['peer-a','mentor-b','admin']){
    assert.equal((await (await principal(user)).request.get(api)).status(),404);
  }
}

