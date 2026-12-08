import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withMeetingBrowser} from './meeting-browser.mjs';
import {createMeetingGroup,changeMeetingAccess} from '../../server/src/meetings/domain.ts';
import {createMeetingSeries,readSchedule,changeOccurrence} from '../../server/src/meetings/schedule/service.ts';

await withMeetingBrowser(async({db,config,principal})=>{
  const out=resolve(process.env.KP_UI_ARTIFACTS??'tmp/student-workspace');await mkdir(out,{recursive:true});
  const student='student-a',mentor='mentor-a',a=await principal(student),m=await principal(mentor),peer=await principal('student-b');
  const enter=()=>a.goto('/student-workspace');
  await enter();await a.getByText(/尚未加入课题组/).waitFor();
  assert.equal((await m.request.get('/api/v1/student-workspace')).status(),403);
  await m.goto('/student-workspace');await m.getByText('学生本人可访问此工作区。').waitFor();
  assert.equal(await m.getByRole('link',{name:'我的科研工作区',exact:true}).count(),0);
  const g=(await createMeetingGroup(db,'admin','学生科研组')).id;
  for(const userId of [mentor,student,'student-b'])await changeMeetingAccess(db,'admin',g,{kind:'membership',enabled:true,userId});
  await changeMeetingAccess(db,'admin',g,{kind:'series-creator',enabled:true,userId:mentor});
  await changeMeetingAccess(db,'admin',g,{kind:'mentorship',enabled:true,mentorId:mentor,studentId:student});
  const now=new Date(),prior=new Date(now.getTime()-15*86400000);
  const series=await createMeetingSeries(db,g,mentor,{title:'组内科研讨论',anchorDate:prior.toISOString().slice(0,10),localTime:'00:00',timeZone:'UTC'},prior);
  const meetings=(await readSchedule(db,g,series.id,mentor)).occurrences;
  for(const [i,when] of [prior,now].entries()){
    await changeOccurrence(db,g,series.id,meetings[i].id,mentor,{action:'hold',expectedRevision:1},when);
    await enter();const row=a.locator('li').filter({has:a.getByText('组内科研讨论 · 第 '+(i+1)+' 场',{exact:true})});
    await row.getByRole('link',{name:'填写会后提交'}).click();
    if(i===1){
      const broken='**/api/v1/meetings/*/submissions/student-a/materials';
      await a.route(broken,r=>r.abort('connectionreset'));
      await a.getByLabel('选择或拖入一份材料').setInputFiles({name:'合成资料.txt',mimeType:'text/plain',buffer:Buffer.from('合成资料。')});
      await a.getByRole('button',{name:'上传材料'}).click();await a.getByText(/请检查连接后重试/).waitFor();await a.unroute(broken);
    }
    await a.getByLabel('本次科研进展与问题').fill('第 '+(i+1)+' 轮实验观察。');await a.getByRole('button',{name:'提交给导师'}).click();await a.getByRole('button',{name:'确认',exact:true}).click();
    if(i===0){
      await a.getByRole('checkbox').check();await a.getByRole('button',{name:'整理为记录草稿'}).click();await a.getByText(/整理未完成/).waitFor();
      config.deepseekApiKey=undefined;
    }
    await a.getByRole('button',{name:'添加科研进展'}).click();await a.getByLabel('科研进展内容').fill('本人记录第 '+(i+1)+' 轮。');
    await a.getByRole('button',{name:'保存记录草稿'}).click();await a.getByText('私人记录草稿已保存。').waitFor();
    await enter();await row.getByText(/草稿待本人核对/).waitFor();await row.getByRole('link',{name:'核对个人草稿'}).click();
    if(i===1){
      await a.waitForFunction(()=>document.querySelector('textarea[maxlength="800"]')?.value==='本人记录第 2 轮。');
      await a.getByLabel('科研进展内容').fill('未保存的修改不可确认为正式版本');
      assert(await a.getByRole('button',{name:'确认个人记录'}).isDisabled());
      await a.reload();
      await a.waitForFunction(()=>document.querySelector('textarea[maxlength="800"]')?.value==='本人记录第 2 轮。');
      const endpoint='/api/v1/meetings/'+meetings[i].id+'/record-draft';
      const saved=await (await a.request.get(endpoint)).json();
      assert.equal((await a.request.put(endpoint,{data:{revision:saved.draft.revision,sourceVersion:saved.sourceVersion,items:[{field:'progress',text:'另一个窗口核对了第二轮实验。'}]}})).status(),200);
      await a.getByRole('button',{name:'确认个人记录'}).click();await a.getByRole('button',{name:'确认保存正式版本'}).click();
      await a.getByText('草稿或来源已变化，请重新核对。',{exact:false}).waitFor();
      await a.getByRole('button',{name:'重新读取正式记录'}).click();await a.waitForFunction(()=>document.querySelector('textarea[maxlength="800"]')?.value==='另一个窗口核对了第二轮实验。');
    }
    await a.getByRole('button',{name:'确认个人记录'}).click();await a.getByRole('button',{name:'确认保存正式版本'}).click();await a.getByText('正式记录已保存。').waitFor();
  }
  await enter();await a.getByRole('link',{name:'查看或更新进展'}).click();await a.getByLabel('进展描述').fill('自愿更新第二轮进展。');await a.getByRole('button',{name:'提交进展'}).click();
  await a.locator('article').getByText('自愿更新第二轮进展。',{exact:true}).waitFor();
  await enter();await a.getByText(/第 2 周期 · 已更新 1 次/).waitFor();await a.getByRole('link',{name:'查看我的待办'}).click();await a.getByRole('heading',{name:'student-a的任务'}).waitFor();
  await enter();await a.getByRole('link',{name:'查看个人成长档案'}).click();await a.getByRole('heading',{name:'个人成长档案'}).waitFor();await a.waitForFunction(()=>document.querySelector('.research-growth select')?.selectedOptions[0]?.textContent?.includes('student-a'));assert.equal(new URL(a.url()).searchParams.get('group'),g);
  await enter();const history=a.getByRole('link',{name:'组内科研讨论 · 第 1 场 · 已确认第 1 版'});
  await history.focus();await a.keyboard.press('Enter');await a.getByText('本人记录第 1 轮。',{exact:true}).first().waitFor();
  await a.route('**/api/v1/student-workspace',route=>route.abort('connectionreset'));await enter();await a.getByRole('button',{name:'重新加载工作区'}).waitFor();await a.unroute('**/api/v1/student-workspace');await a.getByRole('button',{name:'重新加载工作区'}).click();
  await a.getByText(/第 2 周期 · 已更新 1 次/).waitFor();await a.screenshot({path:join(out,'student-workspace.png'),animations:'disabled'});
  await a.setViewportSize({width:360,height:800});assert(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await a.screenshot({path:join(out,'student-workspace-mobile.png'),animations:'disabled'});
  const other=await (await peer.request.get('/api/v1/student-workspace')).json();assert.equal(other.ownerId,'student-b');assert(other.groups[0].meetings.every(r=>!r.version&&!r.draftReady));
  await changeMeetingAccess(db,'admin',g,{kind:'membership',enabled:false,userId:student});
  await enter();await a.getByText(/已离组/).waitFor();assert.equal(await a.getByRole('link',{name:'填写会后提交'}).count(),0);
  db.prepare("UPDATE users SET status='disabled' WHERE id=?").run(student);assert.equal((await a.request.get('/api/v1/student-workspace')).status(),401);
  console.log('PASS Edge student workspace: two held cycles, optional text-only and failed upload, offline Agent failure/manual confirmation, current progress, historical records, scoped tasks, retry, keyboard, 360px, role/identity lifecycle.');
},(_models,config)=>{config.deepseekApiKey='offline-synthetic';config.modelBaseUrl='https://fixture.invalid';});
