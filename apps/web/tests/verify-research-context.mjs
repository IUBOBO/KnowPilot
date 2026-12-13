import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';
import {permissionsOf} from '@knowpilot/shared';

const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const web=await preview({configFile:false,root:resolve('apps/web'),preview:{host:'127.0.0.1',port:0}});
const origin=web.resolvedUrls.local[0];
const date=new Date().toISOString();
const question='今年学位归档要交哪些电子附件？';
const excerpt='附件清单：学位论文、授权书。';
const docTitle='毕业工作通知';
const task={id:'watch-a',question,turnId:'turn-a',status:'waiting',read:false,createdAt:date};
const base={version:2,mode:'evidence_only',text:'尚未找到适用年份的附件清单。',citations:[],diagnostics:['bm25_unavailable','unknown_internal_diagnostic']};
let browser,exists=true,historyDays=null,resolveCalls=0;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});
  const page=await browser.newPage({viewport:{width:1440,height:920}});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),path=decodeURIComponent(url.pathname),method=route.request().method();
    requests.push({path,method});
    let result={items:[],jobs:[],sources:[],documents:[]};
    if(path==='/api/v1/auth/me')result={user:{id:'member',displayName:'成员',role:'member'},permissions:permissionsOf('member')};
    if(path==='/api/v2/workspaces')result={workspaces:[{id:'lab',name:'本实验室',role:'member',status:'active',revision:1}]};
    if(path==='/api/v2/chat/preferences'){
      if(method==='PATCH')historyDays=route.request().postDataJSON().historyDays;
      result={historyDays};
    }
    if(path==='/api/v2/chat/history')result={items:[{kind:'quick',id:'quick:turn-a',originalId:'turn-a',threadId:'thread-a',question,createdAt:date,status:'completed'}],hasMore:false};
    if(path==='/api/v2/chat/history'&&url.searchParams.get('view')==='groups')
      result={items:[{kind:'quick',id:'thread:thread-a',latestId:'quick:turn-a',title:question,latestAt:date,count:1}],hasMore:false};
    if(path==='/api/v2/chat/history/quick:turn-a')result={kind:'quick',threadId:'thread-a',turnId:'turn-a',question,status:'completed',answer:base};
    if(path==='/api/v2/chat/history/analysis:deep-turn')result={kind:'analysis',question,status:'completed',threadId:'deep-thread',response:null,text:'历史回答'};
    if(path==='/api/v2/chat/resolve'){resolveCalls++;result={version:2,threadId:'thread-a',turnId:'turn-a',answer:base};}
    if(path==='/api/v2/question-watches')result={items:exists?[task]:[]};
    if(path==='/api/v2/question-watches/watch-a'){
      if(route.request().postDataJSON().action==='read')task.read=true;
      else exists=false;
      result={ok:true};
    }
    if(path==='/api/v1/me/overview')result={reviewQueue:exists&&task.status==='answered'&&!task.read?
      [{kind:'watch',id:task.id,turnId:task.turnId,historyKind:task.historyKind,title:question,createdAt:date}]:[],library:{total:1,recent:[]}};
    if(path==='/api/v2/sources/notice')result={source:{id:'notice',kind:'document',title:docTitle,body:excerpt,metadata:{},revision:1,currentRevision:1}};
    if(path.endsWith('/versions'))result={versions:[{revision:1}]};
    return route.fulfill({json:result});
  });
  await page.goto(new URL('workbench?mode=deep&memory=1',origin).href);
  const followups=page.getByRole('region',{name:'我的跟进',exact:true});
  await followups.getByRole('link',{name:question}).waitFor();
  assert.equal(await page.getByRole('combobox',{name:'科研主题'}).count(),0);
  assert.equal(new URL(page.url()).searchParams.get('mode'),'followups');
  assert.equal(requests.some(r=>r.path.includes('/research-topics')),false);
  await followups.getByRole('link',{name:question}).click();
  const input=page.locator('#knowledge-question');
  await page.getByRole('heading',{name:question,exact:true}).waitFor();
  await page.getByRole('region',{name:'本轮跟进'}).getByRole('button',{name:'取消跟进'}).click();
  await page.getByRole('button',{name:'取消跟进'}).waitFor({state:'hidden'});
  assert.equal(exists,false);
  assert.equal(await page.getByText('unknown_internal_diagnostic',{exact:false}).count(),0);
  assert.equal(await page.getByText('关键词索引暂不可用',{exact:false}).count(),0);
  await page.getByRole('button',{name:'新建会话'}).click();
  await input.fill('我上周问过哪些投稿问题');
  await input.press('Enter');
  await page.getByRole('region',{name:'历史会话'}).waitFor();
  await page.getByText(/默认查询范围/).click();
  const preference=page.getByLabel('我的历史查询范围');
  await preference.selectOption('7');
  await page.getByText('默认查询范围 · 最近 7 天').waitFor();
  assert.equal(historyDays,7);
  assert.equal(resolveCalls,0);

  exists=true;Object.assign(task,{status:'answered',sourceId:'notice',sourceTitle:docTitle,excerpt,answer:'学位论文、授权书',revision:1,locator:{page:3},answeredAt:date});
  await page.goto(new URL('/',origin).href);
  await page.getByRole('link',{name:new RegExp('你的问题有了新依据')}).click();
  const inline=page.getByRole('region',{name:'本轮跟进'});
  await inline.getByText(task.answer,{exact:true}).waitFor();
  await inline.getByRole('button',{name:/毕业工作通知/}).click();
  await page.locator('.source-full-text mark').filter({hasText:excerpt}).waitFor();
  assert.equal(task.read,true);
  await page.getByRole('button',{name:'返回当前会话'}).click();
  Object.assign(task,{turnId:'deep-turn',historyKind:'analysis',read:false});
  await page.goto(new URL('/',origin).href);
  await page.getByRole('link',{name:/你的问题有了新依据/}).click();
  const watchUrl=new URL(page.url());
  assert.equal(watchUrl.searchParams.get('mode'),'history');
  assert.equal(watchUrl.searchParams.get('history'),'analysis:deep-turn');
  assert.equal(watchUrl.searchParams.get('watch'),'watch-a');
  const side=page.getByRole('complementary',{name:'会话与资料'});
  await side.getByRole('heading',{name:question,exact:true}).waitFor();
  await side.getByRole('region',{name:'本轮跟进'}).getByText(task.answer,{exact:true}).waitFor();
  await side.getByRole('button',{name:/毕业工作通知/}).click();
  await side.locator('.source-full-text mark').filter({hasText:excerpt}).waitFor();
  assert.equal(task.read,true);
  assert.equal(requests.some(r=>r.path==='/api/v1/ask/stream'),false);
  await page.setViewportSize({width:360,height:830});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  assert.deepEqual(errors,[]);
  console.log('PASS: legacy memory URL stays on the current workbench, compact composer, private watch cancellation, history intent and preference, legacy and research home reminders, verified source preview and mobile width.');
}finally{await browser?.close();await web.close();}
