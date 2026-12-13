import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {preview} from 'vite';
import {permissionsOf} from '@knowpilot/shared';

const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const app=await preview({configFile:false,root:fileURLToPath(new URL('../',import.meta.url)),preview:{host:'127.0.0.1',port:0}});
const origin='http://127.0.0.1:'+app.httpServer.address().port;
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER||undefined});
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const selected={id:'source-one',workspaceId:'lab',kind:'document',material:'sop',title:'实验方法',revision:'1',indexState:'ready',state:'published',visibility:'private',grounded:true,canEdit:true,updatedAt:'2026-12-12T00:00:00Z'};
  const draft={id:'method-one',title:'待确认的方法草案',kind:'draft',createdAt:'2026-12-01T00:00:00Z'};
  const question='实验方法有哪些？', excerpt='实验方法的原文';
  const citedSource={kind:'document',sourceId:selected.id,workspaceId:'lab',revision:'1',contentHash:'a'.repeat(64),locator:{page:1,chunkId:'method',sectionPath:[]}};
  const researchAnswer={
    runId:'run-one',question,answer:{answer:'这份制度说明了实验条件和操作方法。[E1]',
      citations:[{id:'E1',sourceType:'knowledge',source:citedSource,title:selected.title,sourceVersion:'1',excerpt,quote:excerpt,score:1,originalChars:excerpt.length}],
      evidenceGaps:[],limits:[],confidenceNotes:[],conflicts:[],warnings:[],verification:{status:'not_checked',claims:[],counts:{}},
      usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},rounds:1,durationMs:100},
    delivery:{status:'verified',stopReason:'completed',evidenceCount:1,contextChars:excerpt.length,verifiedClaimIds:[],unverifiedClaimIds:[]}
  };
  let owner=false, objection, savedRequestId;
  let uploaded=false, ready=false, sent, analysisThread, role='member', loggedOut=false;
  const job=()=>({jobId:'job',documentId:'new-file',fileName:'新方法.txt',status:ready?'COMPLETED':'PROCESSING',ingest:null});
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    let data={};
    if(path==='/api/v1/auth/me')data={user:{id:owner?'owner':'tester',username:'tester',displayName:'测试账号',role},permissions:permissionsOf(role)};
    if(path==='/api/v1/auth/logout'&&route.request().method()==='POST')loggedOut=true;
    if(path==='/api/v1/users')data={items:[]};
    if(['/api/v1/submissions','/api/v1/patrol/tasks','/api/v1/ledger-imports'].includes(path))data={items:[]};
    if(path==='/api/v1/journals'||path==='/api/v1/people')data={items:[],total:0,matched:0};
    if(path==='/api/v2/workspaces')data={workspaces:[{id:'lab',name:'课题组',role,status:'active',revision:1}]};
    if(path==='/api/v1/me/overview'){
      const reviewQueue=[draft];
      if(owner && objection && !objection.resolvedAt)reviewQueue.push({id:objection.id,sourceId:selected.id,title:selected.title,description:objection.reason,kind:'objection',createdAt:objection.createdAt});
      data={reviewQueue,askRecords:[],pending:{overdueSubmissions:1,proposedKnowledge:1,unfinishedUploads:0},library:{
        total:1,collection:'sources',recent:[{id:selected.id,title:selected.title,target:'source',status:'ready',failureReason:null,ingestedAt:selected.updatedAt}]}};
    }
    if(path==='/api/v2/sources/source-one/objections'){
      if(route.request().method()==='POST'){
        assert.equal(owner,false);
        const {reason,revision,requestId}=route.request().postDataJSON();
        assert.equal(revision,1);
        assert.match(requestId,/^[0-9a-f-]{36}$/i);
        if(!savedRequestId){
          savedRequestId=requestId;
          objection={id:'concern-one',sourceId:selected.id,reporterName:'提出人甲',revision,reason,response:null,createdAt:selected.updatedAt,resolvedAt:null};
          return route.fulfill({status:503,json:{error:{code:'upstream_unavailable',title:'服务暂不可用',message:'请重试提交',retryable:true}}});
        }
        assert.equal(requestId,savedRequestId);
        data={item:objection};
      }else data={items:objection?[objection]:[]};
    }
    if(path==='/api/v2/sources/source-one/objections/concern-one/resolve' && route.request().method()==='POST'){
      assert.equal(owner,true);
      objection={...objection,response:route.request().postDataJSON().response,resolvedAt:new Date().toISOString()};
      data={item:objection};
    }
    if(path==='/api/v2/sources/source-one')data={source:{...selected,revision:1,currentRevision:1,canRaiseObjection:!owner,canResolveObjections:owner,body:'此处是实验方法的原文。',metadata:{fileName:'实验方法.txt'}}};
    if(path==='/api/v2/sources/source-one/original')return route.fulfill({body:'此处是实验方法的原文。',contentType:'text/plain;charset=utf-8'});
    if(path==='/api/v2/sources/source-one/versions')data={versions:[{revision:1}]};
    if(path==='/api/v2/sources/source-one/dependencies')data={sources:[]};
    if(path==='/api/v2/sources'){
      const sources=[selected,...(ready?[{...selected,id:'new-file',title:'新方法.txt'}]:[])].filter(item=>!url.searchParams.has('material')||item.material===url.searchParams.get('material'));
      data={sources,total:sources.length,counts:{all:sources.length,document:sources.length},page:1};
    }
    if(path==='/api/v2/directories')data={directories:[]};
    if(path==='/api/v2/chat/history'){
      const turn={id:'analysis:run-one',kind:'analysis',threadId:analysisThread,originalId:'run-one',status:'completed',question,createdAt:selected.updatedAt};
      data={items:analysisThread&&url.searchParams.get('group')==='thread:'+analysisThread?[turn]:[],hasMore:false};
    }
    if(decodeURIComponent(path)==='/api/v2/chat/history/analysis:run-one')data={kind:'analysis',question,response:researchAnswer,status:'completed'};
    if(path==='/api/v2/sources/read')data={source:citedSource,title:selected.title,body:'此处是实验方法的原文。',metadata:{fileName:'实验方法.txt'}};
    if(path==='/api/v2/question-watches')data={items:[]};
    if(path==='/api/v2/qq/channels')data={canManage:false,channels:[],groups:[],candidates:[],bindings:[],challenges:[]};
    if(path==='/api/v2/qq/deliveries')data={deliveries:[]};
    if(path==='/api/v2/index-jobs')data={jobs:[]};
    if(path==='/api/v2/knowledge-jobs')data={jobs:[],activeCount:0};
    if(path==='/api/v1/document-ingest-jobs')data={items:uploaded?[job()]:[]};
    if(path==='/api/v1/documents'&&route.request().method()==='POST'){uploaded=true;data={job:job(),duplicated:false};}
    if(path==='/api/v1/ask/stream'){
      sent=route.request().postDataJSON();
      analysisThread=route.request().headers()['x-knowpilot-analysis-thread'];
      return route.fulfill({contentType:'text/event-stream',body:'event: verified_final\ndata: '+JSON.stringify({type:'verified_final',response:researchAnswer})+'\n\n'});
    }
    await route.fulfill({json:data});
  });
  await page.goto(origin+'/overview');
  await page.waitForURL(origin+'/');
  const agenda=page.getByRole('region',{name:'今天待办'});
  const recent=page.getByRole('region',{name:'最近消息'});
  assert.equal(await agenda.getByRole('link',{name:/待确认的方法草案/}).getAttribute('href'),'/drafts?focus=method-one');
  assert.equal(await agenda.getByText('超期投稿').count(),0);
  assert.equal(await page.getByRole('button',{name:'添加待办'}).count(),0);
  await recent.getByRole('link',{name:/实验方法/}).click();
  await page.waitForURL(origin+'/library?read=source-one');
  await page.getByText('此处是实验方法的原文。',{exact:true}).waitFor();
  const objectionTab=page.getByRole('button',{name:'资料质疑',exact:true});
  const reason='材料中第 2 步的条件是否适用于所有样本？';
  const response='已核对原文，第 2 步仅适用于登记样本。';
  await objectionTab.click();
  await page.getByLabel('质疑说明',{exact:true}).fill(reason);
  await page.getByRole('button',{name:'提交质疑'}).click();
  await page.getByRole('alert').filter({hasText:'请重试提交'}).waitFor();
  await page.getByRole('button',{name:'提交质疑'}).click();
  await page.getByText(reason,{exact:true}).waitFor();
  owner=true;
  await page.goto(origin+'/');
  const reviewLink=agenda.getByRole('link',{name:/材料中第 2 步/});
  await reviewLink.waitFor();
  if(process.env.KP_UI_ARTIFACTS){
    await mkdir(process.env.KP_UI_ARTIFACTS,{recursive:true});
    await page.screenshot({path:resolve(process.env.KP_UI_ARTIFACTS,'material-inbox.png')});
  }
  await reviewLink.click();
  await page.waitForURL(origin+'/library?read=source-one&objection=concern-one');
  await page.getByRole('button',{name:'核对版本 1 原文'}).click();
  await page.getByText('此处是实验方法的原文。',{exact:true}).waitFor();
  await objectionTab.click();
  await page.getByLabel('处理说明',{exact:true}).fill(response);
  if(process.env.KP_UI_ARTIFACTS)await page.screenshot({path:resolve(process.env.KP_UI_ARTIFACTS,'source-objection.png')});
  await page.getByRole('button',{name:'回复并完成核对'}).click();
  await page.getByText(response,{exact:true}).waitFor();
  await page.goto(origin+'/');
  await agenda.getByText(draft.title,{exact:true}).waitFor();
  assert.equal(await agenda.getByText(reason).count(),0);
  owner=false;
  await page.goto(origin+'/library?read=source-one');
  await objectionTab.click();
  await page.getByText(response,{exact:true}).waitFor();
  await page.goto(origin+'/library');
  const nav=page.getByRole('navigation',{name:'工作区',exact:true});
  for(const name of ['首页','知识检索','资料库'])await nav.getByRole('link',{name,exact:true}).waitFor();
  const ledger=nav.getByRole('button',{name:'记录台账',exact:true});
  const submissions=nav.getByRole('link',{name:'投稿进度',exact:true});
  assert.equal(await ledger.getAttribute('aria-expanded'),'false');
  const sidebar=page.getByRole('complementary',{name:'主导航'});
  const toggleNav=page.getByRole('button',{name:'展开或收起导航'});
  async function checkAccountLinks(container) {
    assert.equal(await container.getByRole('combobox',{name:'切换课题组'}).count(),0);
    assert.equal(await container.getByRole('link',{name:'课题组与成员'}).count(),0);
    for(const [name,path] of [['QQ 机器人','/qq-settings'],['我的用量','/me/usage']]){
      const link=container.getByRole('link',{name,exact:true});
      await link.waitFor();
      assert.equal(await link.getAttribute('href'),path);
    }
    const manage=container.getByRole('button',{name:'平台管理',exact:true});
    assert.equal(await container.getByRole('link',{name:'平台管理',exact:true}).count(),0);
    if(role==='admin')await manage.waitFor();
    else {
      assert.equal(await manage.count(),0);
      assert.equal(await container.getByRole('link',{name:'管理概览',exact:true}).count(),0);
    }
    const themeButton=container.getByRole('button',{name:/切换为[深浅]色主题/});
    const logout=container.getByRole('button',{name:'退出登录',exact:true});
    await themeButton.waitFor();
    assert.equal(await page.getByRole('button',{name:/切换为[深浅]色主题/}).count(),1);
    assert.ok(await themeButton.locator('svg').isVisible());
    const [themeBox,logoutBox,avatarBox]=await Promise.all([
      themeButton.boundingBox(),logout.boundingBox(),container.locator('.user-avatar').boundingBox(),
    ]);
    assert.ok(themeBox && logoutBox && avatarBox);
    assert.ok(themeBox.width<=themeBox.height+4 && logoutBox.width<=logoutBox.height+4);
    assert.equal(await logout.innerText(),'');
    if ((await container.boundingBox()).width > 100) {
      assert.ok(Math.abs(themeBox.y - logoutBox.y) < 1 && themeBox.x < logoutBox.x, '展开侧栏的主题与退出按钮并排显示');
    }
    assert.ok(logoutBox.y + logoutBox.height <= avatarBox.y + 1);
    assert.equal(await container.getByRole('button',{name:/账号与设置|测试账号/}).count(),0);
  }
  await checkAccountLinks(sidebar);
  await sidebar.getByRole('button',{name:'切换为深色主题'}).press('Enter');
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  await page.reload();
  await sidebar.getByRole('button',{name:'切换为浅色主题'}).press('Space');
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  assert.equal(page.url(),origin+'/library');
  assert.ok(await sidebar.getByText('测试账号',{exact:true}).isVisible());
  const settingsBox = await sidebar.getByRole('navigation',{name:'账号与设置'}).boundingBox();
  const primaryBox = await nav.boundingBox();
  assert.ok(settingsBox.y - (primaryBox.y + primaryBox.height) < 24);
  await toggleNav.click();
  await checkAccountLinks(sidebar);
  await sidebar.getByRole('link',{name:'QQ 机器人'}).press('Enter');
  await page.waitForURL('**/qq-settings');
  await page.getByRole('heading',{name:'QQ 机器人',exact:true}).waitFor();
  assert.equal(await sidebar.getByRole('link',{name:'QQ 机器人'}).getAttribute('aria-current'),'page');
  await toggleNav.click();
  await sidebar.getByRole('link',{name:'资料库',exact:true}).click();
  await page.getByRole('button',{name:'导入资料',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'上传文档'});
  await dialog.locator('input[type=file]').setInputFiles({name:'新方法.txt',mimeType:'text/plain',buffer:Buffer.from('实验方法记录')});
  const consent=dialog.getByRole('checkbox');
  if(!await consent.isChecked())await consent.check();
  await dialog.getByRole('button',{name:'加入上传队列'}).click();
  await page.waitForFunction(()=>!document.querySelector('#doc-upload'));
  assert.equal(sent,undefined);
  ready=true;
  await page.locator('#knowledge-source-source-one').getByRole('link',{name:'提问',exact:true}).click();
  await page.waitForURL(url=>url.pathname==='/workbench' && url.searchParams.get('q')?.includes(selected.title) && !url.searchParams.has('source'));
  assert.match(await page.locator('#knowledge-question').inputValue(),/实验方法/);
  assert.equal(sent,undefined);
  assert.equal(await page.getByText('选资料',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'上传资料',exact:true}).count(),0);
  const side=page.getByRole('complementary',{name:'会话与资料'});
  const current=side.getByRole('button',{name:'当前会话',exact:true});
  assert.equal(await current.getAttribute('aria-current'),'page');
  const separator=page.getByRole('separator');
  const ratio=Number(await separator.getAttribute('aria-valuenow'));
  await separator.press('ArrowLeft');
  assert.equal(Number(await separator.getAttribute('aria-valuenow')),ratio-2);
  await page.locator('#knowledge-question').fill(question);
  await page.getByRole('checkbox',{name:'我已阅读并理解',exact:true}).click();
  await page.getByRole('button',{name:'开始分析',exact:true}).click();
  const result=page.getByRole('article',{name:'回答',exact:true});
  await result.waitFor();
  assert.equal(sent.question,question);assert.equal(sent.consentConfirmed,true);
  assert.equal(Object.hasOwn(sent,'documentScope'),false);
  await result.getByText(/这份制度说明了实验条件和操作方法/).waitFor();
  await side.getByRole('button',{name:new RegExp(question.slice(0,4))}).waitFor();
  if(process.env.KP_UI_ARTIFACTS)await page.screenshot({path:resolve(process.env.KP_UI_ARTIFACTS,'retrieval-conversation.png')});
  await result.getByRole('link',{name:'来源 1：实验方法',exact:true}).click();
  await side.getByRole('button',{name:'全文',exact:true}).click();
  assert.equal(await side.locator('.source-full-text mark:not(.query-match)').innerText(),excerpt);
  await side.getByRole('button',{name:'原件',exact:true}).click();
  assert.equal(await side.locator('.source-original mark').innerText(),excerpt);
  if(process.env.KP_UI_ARTIFACTS)await page.screenshot({path:resolve(process.env.KP_UI_ARTIFACTS,'retrieval-file.png')});
  await side.getByRole('button',{name:/^← 返回/}).click();
  await current.waitFor();
  const bounds=await separator.boundingBox();
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+32);
  await page.mouse.down();
  await page.mouse.move(bounds.x-70,bounds.y+32,{steps:4});
  await page.mouse.up();
  const resized=await separator.getAttribute('aria-valuenow');
  assert.ok(Number(resized)<ratio-2);
  await page.reload();
  assert.equal(await separator.getAttribute('aria-valuenow'),resized);
  await page.goto(origin+'/ledger?filter=active#records');
  await page.waitForURL(origin+'/submissions?filter=active#records');
  await page.getByRole('heading',{name:'投稿台账',exact:true}).waitFor();
  assert.equal(await ledger.getAttribute('aria-expanded'),'true');
  assert.equal(await submissions.getAttribute('aria-current'),'page');
  assert.equal(await page.getByRole('heading',{name:'记录台账',exact:true}).count(),0);
  const ledgerHistoryLength=await page.evaluate(()=>history.length);
  await ledger.press('Enter');
  await submissions.waitFor({state:'hidden'});
  assert.equal(page.url(),origin+'/submissions?filter=active#records');
  assert.equal(await page.evaluate(()=>history.length),ledgerHistoryLength);
  await page.reload();
  assert.equal(await ledger.getAttribute('aria-expanded'),'false');
  await ledger.press('Space');
  for(const [name,path] of [['投稿进度','/submissions'],['期刊分区','/journals'],['人员','/people'],['Excel 导入','/imports']]){
    assert.equal(await nav.getByRole('link',{name,exact:true}).getAttribute('href'),path);
  }
  for(const name of ['专利','学位论文'])assert.ok(await nav.getByRole('link',{name,exact:true}).isVisible());
  assert.equal(await nav.getByRole('link',{name:'投稿模板',exact:true}).count(),0);
  await nav.getByRole('link',{name:'期刊分区',exact:true}).click();
  await page.getByRole('heading',{name:'期刊分区库',exact:true}).waitFor();
  await page.goto(origin+'/submissions?templates=1&templateId=retired&filter=active#records');
  await page.waitForURL(origin+'/submissions?filter=active#records');
  await page.getByRole('heading',{name:'投稿台账',exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:/投稿模板|Excel 模板/}).count(),0);
  assert.equal(await page.getByRole('dialog').count(),0);
  await page.goBack();
  await page.waitForURL(origin+'/journals');
  await page.getByRole('button',{name:'全局搜索',exact:true}).click();
  await page.getByRole('dialog',{name:'全局搜索'}).getByText('打开全局搜索',{exact:true}).click();
  await page.waitForURL(origin+'/find');
  await page.goto(origin+'/wiki');
  await page.waitForURL('**/library');
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/');
  await agenda.getByRole('link',{name:/待确认的方法草案/}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(origin+'/workbench?new=1');
  await page.locator('#knowledge-question').waitFor();
  const width=await page.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]);
  assert.ok(width[0]<=width[1],String(width));
  await toggleNav.click();
  const drawer=page.getByRole('dialog',{name:'导航'});
  await checkAccountLinks(drawer);
  const beforeThemeSwitch=page.url();
  await drawer.getByRole('button',{name:'切换为深色主题'}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  assert.ok(await drawer.getByRole('button',{name:'切换为浅色主题'}).isVisible());
  assert.equal(page.url(),beforeThemeSwitch);
  const mobileLedger=drawer.getByRole('button',{name:'记录台账',exact:true});
  await mobileLedger.click();
  assert.equal(await mobileLedger.getAttribute('aria-expanded'),'false');
  await mobileLedger.click();
  assert.equal(page.url(),beforeThemeSwitch);
  await drawer.getByRole('link',{name:'Excel 导入',exact:true}).click();
  await page.getByRole('heading',{name:'Excel 导入',exact:true}).waitFor();
  await drawer.waitFor({state:'hidden'});
  await toggleNav.click();
  assert.equal(await drawer.getByRole('link',{name:'Excel 导入',exact:true}).getAttribute('aria-current'),'page');
  await drawer.getByRole('link',{name:'QQ 机器人'}).click();
  await page.waitForURL('**/qq-settings');
  await drawer.waitFor({state:'hidden'});
  role='mentor';
  await page.setViewportSize({width:1440,height:950});
  await page.reload();
  await checkAccountLinks(sidebar);
  await sidebar.getByText('导师',{exact:true}).waitFor();
  role='admin';
  await page.setViewportSize({width:1440,height:950});
  const manage=sidebar.getByRole('button',{name:'平台管理',exact:true});
  const users=sidebar.getByRole('link',{name:'平台账号',exact:true});
  await page.goto(origin+'/admin/users');
  assert.equal(await manage.getAttribute('aria-expanded'),'true');
  assert.equal(await users.getAttribute('aria-current'),'page');
  assert.equal(await ledger.getAttribute('aria-expanded'),'true');
  for(const [name,path] of [['专利','/patents'],['学位论文','/theses']]){
    assert.equal(await nav.getByRole('link',{name,exact:true}).getAttribute('href'),path);
  }
  await page.goto(origin+'/qq-settings?tab=account');
  await checkAccountLinks(sidebar);
  assert.equal(await manage.getAttribute('aria-expanded'),'false');
  const originalHistoryLength=await page.evaluate(()=>history.length);
  await manage.press('Enter');
  assert.equal(await manage.getAttribute('aria-expanded'),'true');
  // Both expanded navigation groups and the account controls share one scroll position.
  await page.setViewportSize({width:1440,height:440});
  const scrollersWithin = container => container.evaluate(el => [el,...el.querySelectorAll('*')]
    .filter(node => ['scroll','auto'].includes(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)
    .map(node => node.className));
  assert.deepEqual(await scrollersWithin(sidebar),['sidebar']);
  await sidebar.evaluate(el=>el.scrollTo(0,0));
  await page.mouse.move(80,150);
  await page.mouse.wheel(0,1200);
  await page.waitForFunction(()=>document.querySelector('.sidebar').scrollTop>0);
  const footerLogout=sidebar.getByRole('button',{name:'退出登录'});
  const systemConfig=sidebar.getByRole('link',{name:'系统配置',exact:true});
  await systemConfig.focus();
  await page.keyboard.press('Tab');
  const themeButton=sidebar.getByRole('button',{name:'切换为浅色主题',exact:true});
  assert.ok(await themeButton.evaluate(el=>el===document.activeElement));
  await page.getByRole('tooltip',{name:'切换为浅色主题'}).waitFor();
  await page.keyboard.press('Tab');
  await page.getByRole('tooltip',{name:'退出登录'}).waitFor();
  const footerBox=await footerLogout.boundingBox();
  assert.ok(footerBox.y >= 0 && footerBox.y + footerBox.height <= 440);
  assert.ok(await footerLogout.evaluate(el=>el.matches(':focus-visible')));
  if(process.env.KP_UI_ARTIFACTS)await page.screenshot({animations:'disabled',path:resolve(process.env.KP_UI_ARTIFACTS,'navigation-short.png')});
  await page.setViewportSize({width:1440,height:950});
  assert.equal(page.url(),origin+'/qq-settings?tab=account');
  assert.equal(await page.evaluate(()=>history.length),originalHistoryLength);
  assert.equal(await sidebar.getByRole('link',{name:'管理概览',exact:true}).getAttribute('href'),'/admin');
  assert.ok(await systemConfig.isVisible());
  await sidebar.evaluate(el=>el.scrollTo(0,0));
  if(process.env.KP_UI_ARTIFACTS)await page.screenshot({animations:'disabled',path:resolve(process.env.KP_UI_ARTIFACTS,'navigation-desktop.png')});
  await users.click();
  await page.waitForURL(origin+'/admin/users');
  await page.getByRole('heading',{name:'用户与权限',exact:true}).waitFor();
  assert.equal(await users.getAttribute('aria-current'),'page');
  assert.equal(await sidebar.getByRole('button',{name:'管理端',exact:true}).count(),0);
  await manage.click();
  assert.equal(await manage.getAttribute('aria-expanded'),'false');
  await users.waitFor({state:'hidden'});
  assert.equal(page.url(),origin+'/admin/users');
  await page.reload();
  assert.equal(await manage.getAttribute('aria-expanded'),'false');
  await manage.press('Space');
  assert.equal(await users.getAttribute('aria-current'),'page');
  await page.goBack();
  await page.waitForURL(origin+'/qq-settings?tab=account');
  assert.equal(await manage.getAttribute('aria-expanded'),'true');
  await page.setViewportSize({width:390,height:844});
  await toggleNav.click();
  await checkAccountLinks(drawer);
  assert.equal(await drawer.getByRole('link',{name:'QQ 机器人'}).getAttribute('aria-current'),'page');
  const mobileManage=drawer.getByRole('button',{name:'平台管理',exact:true});
  await mobileManage.click();
  assert.equal(await mobileManage.getAttribute('aria-expanded'),'false');
  assert.equal(page.url(),origin+'/qq-settings?tab=account');
  await mobileManage.click();
  await drawer.getByRole('link',{name:'平台账号',exact:true}).click();
  await page.waitForURL(origin+'/admin/users');
  await drawer.waitFor({state:'hidden'});
  await toggleNav.click();
  assert.equal(await mobileManage.getAttribute('aria-expanded'),'true');
  await page.setViewportSize({width:360,height:640});
  assert.deepEqual(await scrollersWithin(drawer),['dialog-body']);
  const drawerBody=drawer.locator('.dialog-body');
  await drawerBody.evaluate(el=>el.scrollTop=el.scrollHeight);
  assert.ok(await drawerBody.evaluate(el=>el.scrollTop>0));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const mobileTheme=drawer.getByRole('button',{name:'切换为浅色主题'});
  await mobileTheme.hover();
  await page.getByRole('tooltip',{name:'切换为浅色主题'}).waitFor();
  await drawer.getByRole('link',{name:'系统配置'}).focus();
  await page.keyboard.press('Tab');
  await mobileTheme.press('Enter');
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  await page.keyboard.press('Tab');
  const logout=drawer.getByRole('button',{name:'退出登录'});
  assert.ok(await logout.evaluate(el=>el===document.activeElement));
  await page.getByRole('tooltip',{name:'退出登录'}).waitFor();
  if(process.env.KP_UI_ARTIFACTS)await page.screenshot({animations:'disabled',path:resolve(process.env.KP_UI_ARTIFACTS,'navigation-360.png')});
  let rejectLogout;
  await page.route('**/api/v1/auth/logout',async route=>{
    await new Promise(resolve=>{rejectLogout=resolve;});
    await route.fulfill({status:503,json:{error:{code:'upstream_unavailable',title:'服务暂不可用',message:'请重试退出',retryable:true}}});
  },{times:1});
  const pendingLogout=page.waitForRequest(r=>r.url().endsWith('/api/v1/auth/logout'));
  await logout.press('Enter');
  await pendingLogout;
  const busy=drawer.getByRole('button',{name:'正在退出…'});
  assert.ok(await busy.isDisabled());
  assert.equal(await busy.getAttribute('aria-busy'),'true');
  rejectLogout();
  await drawer.getByRole('alert').filter({hasText:'请重试退出'}).waitFor();
  assert.ok(await logout.isEnabled());
  await logout.press('Space');
  await page.waitForURL(url=>url.pathname==='/login');
  assert.ok(loggedOut);
  assert.deepEqual(errors,[]);
  console.log('Passed the review inbox, source objections, library import, default research with explicit consent, whole-library scope, conversation history, persistent splitter, highlighted citations, original preview and permission-aware desktop and mobile navigation.');
}finally{
  await browser?.close();
  await new Promise(done=>app.httpServer.close(done));
}
