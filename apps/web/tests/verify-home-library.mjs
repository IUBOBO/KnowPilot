import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';
import { sourceListResponse } from './fixtures/knowledge-source-page.mjs';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const web = await preview({configFile:false, root:resolve('apps/web'), preview:{host:'127.0.0.1', port:0}});
let browser;
try {
  browser = await chromium.launch({headless:true, executablePath:process.env.KP_UI_CHROME});
  const page = await browser.newPage({viewport:{width:1280,height:900}, reducedMotion:'reduce'});
  page.setDefaultTimeout(7000);
  const url = web.resolvedUrls.local[0] + 'overview';
  const errors = [], uploads = [];
  page.on('pageerror', error => errors.push(error.message));
  let canUpload = true, fail = false, library = {collection:'sources',total:0,recent:[]};
  const jobs = [];
  const item = {id:'shared-wiki', title:'组内共享的实验笔记', status:'ready', target:'source', failureReason:null};
  const source = {...item, kind:'wiki', state:'published', visibility:'workspace', grounded:true, canEdit:false,
    workspaceId:'lab', updatedAt:'2026-01-01', revision:'1', indexState:'ready'};
  await page.route('**/health', route => route.fulfill({json:{service:'fixture',version:'1',schemaVersion:1}}));
  await page.route('**/api/**', async route => {
    const req = route.request(), u = new URL(req.url());
    const send = json => route.fulfill({json});
    switch (u.pathname) {
      case '/api/v1/auth/me':
        return send({user:{id:'peer',username:'peer',displayName:'组员',role:'member'}, permissions:['knowledge.read', ...(canUpload ? ['material.upload'] : [])]});
      case '/api/v2/workspaces':
        return send({legacyWorkspaceId:'lab',workspaces:[{id:'lab',name:'测试组',role:'member',status:'active',revision:1}]});
      case '/api/v1/me/overview':
        assert.equal(u.searchParams.get('view'), 'home');
        if (fail) return route.fulfill({status:503,json:{error:{code:'upstream_unavailable',title:'暂时无法读取',message:'请稍后重试。',retryable:true,requestId:'fixture'}}});
        return send({library, askRecords:[], pending:{overdueSubmissions:0,proposedKnowledge:0,unfinishedUploads:0}});
      case '/api/v2/sources': return send(sourceListResponse([source], u.searchParams));
      case '/api/v2/sources/shared-wiki': return send({source:{...source,revision:1,currentRevision:1,body:'实验笔记的完整正文。',metadata:{}}});
      case '/api/v2/sources/shared-wiki/versions': return send({versions:[{revision:1}]});
      case '/api/v2/sources/shared-wiki/dependencies': return send({sources:[]});
      case '/api/v2/directories': return send({directories:[]});
      case '/api/v1/document-ingest-jobs': return send({items:jobs});
      case '/api/v1/documents':
        if (req.method() !== 'POST') return send({items:[],total:0});
        uploads.push(req.postDataBuffer().toString());
        jobs.push({documentId:'new-file',jobId:'new-job',fileName:'笔记.txt',status:'QUEUED',updatedAt:'2026-01-02',ingest:null,error:null});
        library = {collection:'sources',total:0,recent:[{...item,id:'new-file',title:'笔记.txt',status:'processing',target:'document'}]};
        return send({job:jobs[0],duplicated:false});
      default: return send({items:[], jobs:[], feedback:null});
    }
  });

  const card = page.locator('.home-knowledge');
  await page.goto(url);
  await card.getByText('知识库还没有资料', {exact:true}).waitFor();
  assert.doesNotMatch(await card.innerText(), /分块|可检索块|向量|最近上传|0 份/);
  const button = card.getByRole('button', {name:'导入第一份资料'});
  const chooseFile = async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
    await chooser.setFiles({name:'笔记.txt',mimeType:'text/plain',buffer:Buffer.from('合成资料')});
  };
  const dialog = page.getByRole('dialog', {name:'上传文档'});
  await chooseFile();
  await dialog.getByText('笔记.txt', {exact:true}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'加入上传队列'}).isEnabled(), false);
  await dialog.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(uploads.length,0);
  await chooseFile();
  await dialog.getByRole('checkbox').check();
  assert.equal(uploads.length,0);
  await dialog.getByRole('button',{name:'加入上传队列'}).click();
  await card.getByText('处理中', {exact:true}).waitFor();
  assert.equal(await card.getByRole('link',{name:'查看全部'}).getAttribute('href'),'/library?view=tools');
  assert.equal(uploads.length,1);
  assert.match(uploads[0], /name="consentConfirmed"\s+true/);
  assert.equal(await card.getByRole('link',{name:'笔记.txt'}).getAttribute('href'),'/library?view=tools&focus=new-file');

  jobs.length = 0;
  library = {collection:'sources',total:8,recent:[item,{...item,id:'pending',title:'准备中的资料',status:'processing'},
    {...item,id:'failed',title:'无法读取的资料',status:'failed',failureReason:'文件内容不完整。'}]};
  await page.reload();
  await card.getByText('已收录 8 份资料').waitFor();
  assert.equal(await card.locator('li').count(),3);
  await card.getByText('可提问',{exact:true}).waitFor();
  await card.locator('summary').click();
  await card.getByText('文件内容不完整。').waitFor();
  for (const width of [1280,360]) {
    await page.setViewportSize({width,height:900});
    assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth));
    if (process.env.KP_UI_ARTIFACTS) {
      await mkdir(process.env.KP_UI_ARTIFACTS,{recursive:true});
      await card.screenshot({path:resolve(process.env.KP_UI_ARTIFACTS,'home-library-'+width+'.png')});
    }
  }
  await card.getByRole('link',{name:item.title}).click();
  await page.getByText('实验笔记的完整正文。',{exact:true}).waitFor();
  await page.goto(url);
  await card.getByRole('link',{name:'查看全部'}).click();
  await page.locator('article.knowledge-row').getByText(item.title, {exact:true}).waitFor();

  canUpload = false;
  await page.goto(url);
  await card.getByText('已收录 8 份资料').waitFor();
  assert.equal(await card.getByRole('button',{name:'导入资料'}).count(),0);
  library = null;
  await page.reload();
  await card.getByText('当前账号没有查看知识库的权限。').waitFor();
  assert.equal(await card.locator('a,input,button').count(),0);
  fail = true;
  await page.reload();
  await page.getByText('暂时无法读取',{exact:true}).waitFor();
  assert.equal(await page.getByText('知识库还没有资料',{exact:true}).count(),0);
  fail = false; library = {collection:'sources',total:0,recent:[]};
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await card.getByText('知识库还没有资料',{exact:true}).waitFor();
  assert.equal(await card.getByRole('button').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS empty, native picker/cancel/confirm, upload refresh, visible total and three recent items, failed reason, reading, view all, permissions, retry, desktop and mobile');
} finally {
  await browser?.close();
  await web.close();
}
