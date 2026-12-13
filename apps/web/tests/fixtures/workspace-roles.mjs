import assert from 'node:assert/strict';
import {join} from 'node:path';
import {createSession, SESSION_COOKIE} from '../../../server/src/auth/session.ts';

const labels = {member:'学生', mentor:'导师', admin:'管理员'};
const studentAccount = {username:'new-student', displayName:'新建学生账号', password:'synthetic-student-password'};

async function checkOptions(select) {
  const entries = await select.locator('option').evaluateAll(options=>options.map(o=>[o.value,o.textContent]));
  assert.deepEqual(Object.fromEntries(entries.filter(([value])=>value!=='all')),labels);
}

async function checkAccountTable(page, shots) {
  await page.goto('/admin/users');
  const table=page.getByRole('table');
  const accountRow=role=>table.getByRole('row').filter({hasText:labels[role]+'验收账号'});
  for (const role of Object.keys(labels)) await accountRow(role).getByRole('cell',{name:labels[role],exact:true}).waitFor();
  await page.screenshot({path:join(shots,'workspace-roles-accounts.png')});
  const filter=page.getByRole('combobox',{name:'角色',exact:true});
  await checkOptions(filter);
  await filter.selectOption('member');
  assert.equal(await table.getByRole('row').count(),2);
  await accountRow('member').getByRole('button',{name:'编辑'}).click();
  const edit=table.getByRole('combobox',{name:'角色',exact:true});
  assert.equal(await edit.inputValue(),'member');
  await checkOptions(edit);
  await table.getByRole('button',{name:'取消'}).click();

  await page.getByRole('button',{name:/新建账号/}).click();
  const dialog=page.getByRole('dialog',{name:'新建账号'});
  const select=dialog.getByRole('combobox',{name:'角色',exact:true});
  assert.equal(await select.inputValue(),'member');
  await checkOptions(select);
  await dialog.getByLabel('用户名',{exact:true}).fill(studentAccount.username);
  await dialog.getByLabel(/显示名/).fill(studentAccount.displayName);
  await dialog.getByLabel('初始口令').fill(studentAccount.password);
  await dialog.getByRole('button',{name:'建号',exact:true}).click();
  await table.getByRole('cell',{name:studentAccount.displayName,exact:true}).waitFor();
}

async function checkNewStudent(browser,origin,shots) {
  const context=await browser.newContext({baseURL:origin,viewport:{width:1440,height:950}});
  try {
    const page=await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto('/login');
    await page.getByLabel('用户名',{exact:true}).fill(studentAccount.username);
    await page.getByLabel('密码',{exact:true}).fill(studentAccount.password);
    const sessionResponse = page.waitForResponse(r =>
      new URL(r.url()).pathname === '/api/v1/auth/me' && r.status() === 200);
    await page.getByRole('button',{name:'登录',exact:true}).click();
    const me = await (await sessionResponse).json();
    assert.equal(me.user.username,studentAccount.username);
    assert.equal(me.user.role,'member');
    assert.equal(me.workspaceId,'lab');
    await page.getByRole('region',{name:'最近消息'}).waitFor();
    const sidebar=page.getByRole('complementary',{name:'主导航'});
    await sidebar.locator('.identity-name').getByText(studentAccount.displayName,{exact:true}).waitFor();
    const sourceList=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v2/sources' && r.status()===200);
    await sidebar.getByRole('link',{name:'资料库',exact:true}).click();
    await sourceList;
    await page.getByRole('button',{name:'导入资料',exact:true}).waitFor();
    await page.screenshot({path:join(shots,'workspace-roles-new-student.png')});
    console.log('PASS newly created student: first sign-in returns the default workspaceId, home and library open');
  } finally {
    await context.close();
  }
}

async function checkModelLimits(page, sidebar, role, shots) {
  const path = '/api/v2/model-limits';
  const read = async () => {
    const response = await page.request.get(path,{headers:{'x-knowpilot-protocol':'2'}});
    assert.equal(response.status(),200);
    return (await response.json()).limits;
  };
  const values = {maxDailyRequests: 37, maxDailyTokens: 240000};
  if (role === 'admin') {
    const menu = sidebar.getByRole('button',{name:'平台管理',exact:true});
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
    await sidebar.getByRole('link',{name:'系统配置',exact:true}).click();
    const before = await read();
    await page.getByLabel('每日请求上限').fill(String(values.maxDailyRequests));
    await page.getByLabel('每日 token 上限').fill(String(values.maxDailyTokens));
    await page.getByRole('button',{name:'保存模型限额'}).click();
    await page.getByText('已保存模型限额。',{exact:true}).waitFor();
    const after = await read();
    assert.equal(after.revision,before.revision + 1);
    assert.equal(after.maxDailyRequests,values.maxDailyRequests);
    assert.equal(after.maxDailyTokens,values.maxDailyTokens);
    await page.getByRole('heading',{name:'资料库模型限额'}).locator('..').screenshot({path:join(shots,'model-limits-admin.png')});
  } else {
    await sidebar.getByRole('link',{name:'我的用量',exact:true}).click();
    await page.getByText(/今日请求 .* \/ 37 次，已使用或预留 .* \/ 240,?000 token/).waitFor();
    assert.equal(await page.getByRole('button',{name:'保存模型限额'}).count(),0);
    const before = await read();
    const denied = await page.request.patch(path,{
      headers:{'x-knowpilot-protocol':'2'},
      data:{...values,maxDailyRequests:38,expectedRevision:before.revision},
    });
    assert.equal(denied.status(),403);
    assert.deepEqual(await read(),before);
  }
  console.log('PASS default library model limits: '+role);
}

export async function checkWorkspaceRoles({browser, origin, db, shots}) {
  for (const id of ['admin','member','mentor']) {
    const label = labels[id];
    const context=await browser.newContext({baseURL:origin,viewport:{width:1440,height:950},reducedMotion:'reduce'});
    try {
      const {token}=await createSession(db,{userId:id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:'role-ui'});
      await context.addCookies([{name:SESSION_COOKIE,value:token,url:origin,httpOnly:true}]);
      const page=await context.newPage();
      page.setDefaultTimeout(6000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto('/workspace-settings');
      await page.waitForURL(origin+'/');
      const sidebar=page.getByRole('complementary',{name:'主导航'});
      await sidebar.locator('.identity-role').getByText(label,{exact:true}).waitFor();
      assert.equal(await page.getByRole('combobox',{name:'切换课题组'}).count(),0);
      assert.equal(await page.getByRole('link',{name:'课题组与成员'}).count(),0);
      await page.getByRole('button',{name:'全局搜索',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'全局搜索'});
      await dialog.getByRole('combobox').fill('课题组与成员');
      assert.equal(await dialog.getByRole('group',{name:'页面',exact:true}).getByRole('option',{name:/课题组与成员/}).count(),0);
      await dialog.getByRole('combobox').press('Escape');
      await dialog.waitFor({state:'hidden'});
      await page.getByRole('region',{name:'最近消息'}).waitFor();
      await page.screenshot({path:join(shots,'workspace-roles-'+id+'.png')});
      await checkModelLimits(page,sidebar,id,shots);
      if (id==='admin') await checkAccountTable(page, shots);
      else {
        await page.goto('/admin/users');
        await page.getByRole('heading',{name:/没有权限/}).waitFor();
        assert.equal((await page.request.get('/api/v1/users')).status(),403);
      }
      assert.deepEqual(errors,[]);
      console.log('PASS single workspace, sidebar role and platform account permissions: '+id);
    } finally {
      await context.close();
    }
  }
  await checkNewStudent(browser,origin,shots);
}
