import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { build, preview } from 'vite';
import { createApp } from '../../server/src/app.ts';
import { createSession, SESSION_COOKIE } from '../../server/src/auth/session.ts';
import { openDb } from '../../server/src/db/index.ts';
import { ingestDocument } from '../../server/src/documents/ingest.ts';
import { uploadDocument } from '../../server/src/documents/upload.ts';
import { createKnowledgeDrafts } from '../../server/src/knowledge/drafts.ts';
import { fixtureDeps } from '../../../scripts/fixtures/growth/fixture.mjs';

const root = await mkdtemp(join(tmpdir(),'kp-knowledge-single-'));
const shots = process.env.KP_KNOWLEDGE_SHOTS ?? join(root,'screenshots');
await mkdir(shots,{recursive:true});
const {db,migration} = openDb(':memory:');
const deps = fixtureDeps(db,root);
const user = {id:'review-author',username:'review-author',displayName:'演示成员',role:'member',groupId:null};
const timestamp = new Date().toISOString();
db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture',?,?)")
  .run(user.id,user.username,user.displayName,user.role,timestamp,timestamp);
const byline = '该文采用四个重复样区进行野外对照。';
const heading = '合成论文：河谷耕地的时序光谱稳定性研究';
const fundingExcerpt = '本项目获校级开放平台基金资助。';
const paraphrase = '校级开放平台基金为这项观测研究提供资助。';
const {documentId} = await uploadDocument(db,deps.config,{
  file:new File([byline],'示例期刊稿件.txt',{type:'text/plain'}), material:'paper',
  uploadedBy:user.id,consentConfirmedBy:user.id,
});
await ingestDocument(db,deps.config,documentId);
const first = db.prepare('SELECT c.id,d.index_version FROM doc_chunks c JOIN documents d ON c.doc_id=d.id WHERE d.id=?')
  .get(documentId);
db.prepare('UPDATE doc_chunks SET page=1 WHERE id=?').run(first.id);
db.prepare('INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES(?,?,1,?,?,1,20,?)')
  .run('opening-page-heading',documentId,heading+'\n同页摘要用来核对原文顺序。\n'+fundingExcerpt,heading,JSON.stringify([heading]));
const group = await createKnowledgeDrafts(deps,user,{
  source:{kind:'document',id:documentId,chunkId:first.id,version:String(first.index_version)},consentConfirmed:true,
},undefined,async()=>({runId:'offline',drafts:[
  {kind:'fact',content:byline,evidence:byline,claim:'literature'},
  {kind:'fact',content:paraphrase,evidence:byline,claim:'literature'},
]}));
db.prepare("UPDATE knowledge_entries SET note=json_remove(note,'$.draftSource.documentContext') WHERE group_id=?").run(group.groupId);
const {token} = createSession(db,{userId:user.id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:null});
const api = serve({hostname:'127.0.0.1',port:0,fetch:createApp({...deps,schemaVersion:migration.toVersion,startedAt:Date.now()}).fetch});
if (!api.listening) await once(api,'listening');
let browser;
let web;
try {
  const webRoot = fileURLToPath(new URL('../',import.meta.url));
  const outDir = process.env.KP_KNOWLEDGE_DIST ?? join(root,'build');
  if (!process.env.KP_KNOWLEDGE_DIST) await build({root:webRoot,build:{outDir},logLevel:'error'});
  const target = 'http://127.0.0.1:'+api.address().port;
  web = await preview({root:webRoot,build:{outDir},preview:{host:'127.0.0.1',port:0,proxy:{'/api':target,'/health':target}}});
  const baseURL = 'http://127.0.0.1:'+web.httpServer.address().port;
  const {chromium} = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
  browser = await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER});
  const ctx = await browser.newContext({baseURL,viewport:{width:1280,height:960}});
  await ctx.addCookies([{name:SESSION_COOKIE,value:token,url:baseURL}]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/knowledge');
  const selected = page.locator('.kb-entry').filter({has:page.locator('p.kb-entry-body').filter({hasText:byline})});
  const sibling = page.locator('.kb-entry').filter({has:page.locator('p.kb-entry-body').filter({hasText:paraphrase})});
  await selected.locator('.kb-draft-source').getByText(heading,{exact:false}).waitFor();
  await selected.getByText('第 1 页',{exact:false}).waitFor();
  await selected.getByRole('link',{name:'查看原文上下文'}).click();
  await page.getByText('同页摘要用来核对原文顺序。',{exact:false}).waitFor();
  await page.goBack();
  await selected.getByRole('button',{name:'确认此条',exact:true}).click();
  await page.getByRole('button',{name:'返回草稿',exact:true}).click();
  await selected.getByText('待确认',{exact:true}).waitFor();

  for (const width of [1280,360]) {
    await page.setViewportSize({width,height:900});
    await selected.scrollIntoViewIfNeeded();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:join(shots,'草稿与原文上下文-'+width+'.png')});
  }
  await selected.getByRole('button',{name:'确认此条',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'确认此条知识入库？'});
  await dialog.getByText(byline,{exact:true}).waitFor();
  await page.screenshot({path:join(shots,'确认此条-360.png')});
  await dialog.getByRole('button',{name:'确认入库',exact:true}).click();
  await selected.getByText('已生效',{exact:true}).waitFor();
  await sibling.getByText('待确认',{exact:true}).waitFor();
  await selected.getByRole('link',{name:/查看已入库知识点/}).click();
  await page.getByText(heading,{exact:false}).first().waitFor();
  const stored = db.prepare('SELECT status FROM knowledge_entries WHERE group_id=? ORDER BY status').all(group.groupId);
  assert.deepEqual(stored.map(row=>row.status),['active','proposed']);
  await page.goBack();
  await page.setViewportSize({width:1280,height:960});
  const warning = sibling.getByLabel('待补充依据',{exact:true});
  await warning.getByText('待补充依据 · 暂不能入库',{exact:true}).waitFor();
  assert(await sibling.getByRole('button',{name:'确认此条',exact:true}).isDisabled());
  for (const toast of await page.getByRole('button',{name:'关闭这条提示',exact:true}).all()) await toast.click();
  await sibling.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(shots,'待补充依据-1280.png'),animations:'disabled'});
  await sibling.getByRole('button',{name:'补充依据',exact:true}).click();
  const evidence = sibling.getByRole('textbox',{name:'原文摘录'});
  const reviewed = sibling.getByRole('checkbox',{name:/我已核对原文及上下文/});
  assert.equal(await evidence.inputValue(),byline);
  await evidence.fill('这一段是用于验证错误提示的伪造证据。');
  await reviewed.check();
  await sibling.getByRole('button',{name:'保存并标记已核对',exact:true}).click();
  await sibling.getByText('这段摘录无法逐字匹配原资料的引用段落或同页正文。请打开原文，复制相关句子再试。',{exact:false}).first().waitFor();
  await evidence.fill(fundingExcerpt);
  assert.equal(await reviewed.isChecked(),false);
  await reviewed.check();
  await page.setViewportSize({width:360,height:900});
  await evidence.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(shots,'核对原文摘录-360.png'),animations:'disabled'});
  await sibling.getByRole('button',{name:'保存并标记已核对',exact:true}).click();
  await sibling.getByText('已人工核对原文',{exact:false}).first().waitFor();
  assert.equal(await warning.count(),0);
  assert.equal(await sibling.getByRole('button',{name:'确认此条',exact:true}).isDisabled(),false);
  const confirmRoute = '**/api/v1/knowledge/groups/**/confirm/*';
  await page.route(confirmRoute,route=>route.fulfill({
    status:503,json:{error:{code:'internal',title:'服务暂不可用',message:'合成测试：入库暂时不可用。',retryable:true,requestId:'fixture'}},
  }));
  await sibling.getByRole('button',{name:'确认此条',exact:true}).click();
  await dialog.getByRole('button',{name:'确认入库',exact:true}).click();
  await sibling.getByRole('alert').filter({hasText:'合成测试：入库暂时不可用。'}).waitFor();
  await page.screenshot({path:join(shots,'入库失败行内提示-360.png'),animations:'disabled'});
  await page.unroute(confirmRoute);
  await sibling.getByRole('button',{name:'确认此条',exact:true}).click();
  const [retry] = await Promise.all([
    page.waitForResponse(response=>response.request().method()==='POST' && /\/confirm\//u.test(response.url())),
    dialog.getByRole('button',{name:'确认入库',exact:true}).click(),
  ]);
  const retryResult = (await retry.json()).results[0];
  assert(['active','conflicted'].includes(retryResult.outcome),retryResult.message);
  assert.deepEqual(errors,[]);
  console.log('PASS 原文上下文、逐条入库、宽窄屏待补证提示、原文不匹配反馈、人工核对和确认失败的行内回执。');
} finally {
  await browser?.close();
  if (web) await new Promise(done=>web.httpServer.close(done));
  await new Promise(done=>api.close(done));
  db.close();
}
