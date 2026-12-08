import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { build, preview } from 'vite';
import { createApp } from '../../server/src/app.ts';
import { createSession, SESSION_COOKIE } from '../../server/src/auth/session.ts';
import { openDb } from '../../server/src/db/index.ts';
import { ingestDocument } from '../../server/src/documents/ingest.ts';
import { uploadDocument } from '../../server/src/documents/upload.ts';
import { createKnowledgeDrafts } from '../../server/src/knowledge/drafts.ts';
import { insertEntries } from '../../server/src/knowledge/repo.ts';
import { fixtureDeps } from '../../../scripts/fixtures/growth/fixture.mjs';

const root = await mkdtemp(join(tmpdir(),'kp-knowledge-single-'));
const shots = process.env.KP_KNOWLEDGE_SHOTS ?? join(root,'screenshots');
await mkdir(shots,{recursive:true});
const {db,migration} = openDb(':memory:');
const deps = fixtureDeps(db,root);
const manualText = '现场常温观测开始前，先用标样检查光谱仪。';
deps.models.streamSimple = (model, context) => {
  assert(JSON.stringify(context.messages).includes(manualText));
  const stream = createAssistantMessageEventStream();
  const message = {
    role:'assistant',api:model.api,provider:model.provider,model:model.id,
    timestamp:Date.now(),stopReason:'toolUse',
    usage:{input:10,output:10,cacheRead:0,cacheWrite:0,totalTokens:20,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},
    content:[{type:'toolCall',id:'know-compact-fixture',name:'submit_entries',arguments:{entries:[
      {kind:'fact',content:manualText,evidence:manualText,claim:'experience'},
    ]}}],
  };
  queueMicrotask(()=>stream.push({type:'done',reason:'toolUse',message}));
  return stream;
};
const user = {id:'review-author',username:'review-author',displayName:'演示成员',role:'member',groupId:null};
const timestamp = new Date().toISOString();
db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture',?,?)")
  .run(user.id,user.username,user.displayName,user.role,timestamp,timestamp);
const byline = '该文采用四个重复样区进行野外对照。';
const heading = '合成论文：河谷耕地的时序光谱稳定性研究';
const fundingExcerpt = '基金项目：校级开放平台基金（TEST202601），省级观测基金（TEST202602）';
const paraphrase = '这项观测研究受校级开放平台基金（TEST202601）资助。';
const beforeFunding = '同页摘要用来核对原文顺序。';
const afterFunding = '收稿日期：合成资料日期。';
const pageText = heading+'\n'+beforeFunding+'\n'+fundingExcerpt+afterFunding;
const {documentId} = await uploadDocument(db,deps.config,{
  file:new File([byline],'示例期刊稿件.txt',{type:'text/plain'}), material:'paper',
  uploadedBy:user.id,consentConfirmedBy:user.id,
});
await ingestDocument(db,deps.config,documentId);
const first = db.prepare('SELECT c.id,d.index_version FROM doc_chunks c JOIN documents d ON c.doc_id=d.id WHERE d.id=?')
  .get(documentId);
db.prepare('UPDATE doc_chunks SET page=1 WHERE id=?').run(first.id);
db.prepare('INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES(?,?,1,?,?,1,20,?)')
  .run('opening-page-heading',documentId,pageText,heading,JSON.stringify([heading]));
const group = await createKnowledgeDrafts(deps,user,{
  source:{kind:'document',id:documentId,chunkId:first.id,version:String(first.index_version)},consentConfirmed:true,
},undefined,async()=>({runId:'offline',drafts:[
  {kind:'fact',content:byline,evidence:byline,claim:'literature'},
  {kind:'fact',content:paraphrase,evidence:byline,claim:'literature'},
]}));
db.prepare("UPDATE knowledge_entries SET note=json_remove(note,'$.draftSource.documentContext') WHERE group_id=?").run(group.groupId);
const {token} = await createSession(db,{userId:user.id,now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:null});
const api = serve({hostname:'127.0.0.1',port:0,fetch:(await createApp({...deps,schemaVersion:migration.toVersion,startedAt:Date.now()})).fetch});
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
  const entryActions = await selected.locator('.kb-actions button').evaluateAll(buttons =>
    buttons.map(button => Math.round(button.getBoundingClientRect().height)));
  assert(entryActions.length >= 2 && new Set(entryActions).size === 1);
  const record = selected.locator('details.kb-entry-record');
  assert.equal(await selected.locator('details').count(),1);
  assert.equal(await selected.locator('.kb-entry-title').count(),0);
  assert.equal(await record.locator('.kb-entry-record-body').isVisible(),false);
  await record.locator('summary').click();
  await record.getByText('示例期刊稿件.txt',{exact:true}).waitFor();
  await record.getByText(/演示成员 提交于/).waitFor();
  await page.screenshot({path:join(shots,'来源与记录-1280.png'),animations:'disabled'});
  await record.locator('summary').click();
  const create = page.getByRole('dialog',{name:'记一条知识',exact:true});
  await page.getByRole('button',{name:'记一条知识',exact:true}).click();
  await create.getByLabel('要沉淀的内容').fill('合成资料用于验证手动草稿入口。');
  const generate = create.getByRole('button',{name:'生成草案',exact:true});
  assert(await generate.isDisabled());
  await create.getByRole('checkbox',{name:'我已阅读并理解'}).check();
  assert(!(await generate.isDisabled()));
  await create.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(await create.count(),0);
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
    await page.screenshot({path:join(shots,'草稿与原文上下文-'+width+'.png'),animations:'disabled'});
  }
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:join(shots,'草稿与原文上下文-360-dark.png'),animations:'disabled'});
  await page.emulateMedia({colorScheme:'light'});
  await selected.getByRole('button',{name:'确认此条',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'确认此条知识入库？'});
  await dialog.getByText(byline,{exact:true}).waitFor();
  await page.screenshot({path:join(shots,'确认此条-360.png')});
  await dialog.getByRole('button',{name:'确认入库',exact:true}).click();
  await selected.getByText('已生效',{exact:true}).waitFor();
  await sibling.getByText('待补充依据',{exact:true}).waitFor();
  await selected.getByRole('link',{name:/查看已入库知识点/}).click();
  await page.getByText(heading,{exact:false}).first().waitFor();
  const stored = db.prepare('SELECT status FROM knowledge_entries WHERE group_id=? ORDER BY status').all(group.groupId);
  assert.deepEqual(stored.map(row=>row.status),['active','proposed']);
  await page.goBack();
  await page.setViewportSize({width:1280,height:960});
  const warning = sibling.getByLabel('待补充依据',{exact:true});
  await warning.waitFor();
  assert.equal(await sibling.getByRole('button',{name:'确认此条',exact:true}).count(),0);
  for (const toast of await page.getByRole('button',{name:'关闭这条提示',exact:true}).all()) await toast.click();
  await sibling.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(shots,'待补充依据-1280.png'),animations:'disabled'});
  await sibling.getByRole('button',{name:'补充依据',exact:true}).click();
  const edit = page.getByRole('dialog',{name:'补充依据',exact:true});
  const evidence = edit.getByRole('textbox',{name:'原文摘录'});
  const reviewed = edit.getByRole('checkbox',{name:/我已核对原文及上下文/});
  const context = edit.getByRole('region',{name:'原文前后文'});
  await edit.getByRole('status').filter({hasText:'已定位摘录'}).waitFor();
  assert.equal(await evidence.inputValue(),fundingExcerpt);
  assert.equal(await context.locator('mark').textContent(),fundingExcerpt);
  assert((await context.textContent()).includes(beforeFunding));
  assert((await context.textContent()).includes(afterFunding));
  assert.equal(await reviewed.isChecked(),false);
  assert.equal(db.prepare("SELECT count(*) AS n FROM knowledge_entries WHERE content=? AND status='proposed'").get(paraphrase).n,1);
  await edit.screenshot({path:join(shots,'自动预填原文-1280.png'),animations:'disabled'});
  await evidence.fill('这一段是用于验证错误提示的伪造证据。');
  await reviewed.check();
  await edit.getByRole('button',{name:'保存并标记已核对',exact:true}).click();
  await edit.getByText('这段摘录无法逐字匹配原资料的引用段落或同页正文。请打开原文，复制相关句子再试。',{exact:false}).first().waitFor();
  await edit.getByRole('button',{name:'取消',exact:true}).click();
  const pageFixture = db.prepare("UPDATE doc_chunks SET text=? WHERE id='opening-page-heading'");
  pageFixture.run(pageText+'\n重复刊载。'+fundingExcerpt);
  await sibling.getByRole('button',{name:'补充依据',exact:true}).click();
  await edit.getByRole('status').filter({hasText:'未能定位到明确摘录'}).waitFor();
  assert.equal(await evidence.inputValue(),'');
  assert.equal(await reviewed.isDisabled(),true);
  await edit.getByRole('button',{name:'取消',exact:true}).click();
  pageFixture.run(pageText);
  await sibling.getByRole('button',{name:'补充依据',exact:true}).click();
  await edit.getByRole('status').filter({hasText:'已定位摘录'}).waitFor();
  assert.equal(await evidence.inputValue(),fundingExcerpt);
  assert.equal(await reviewed.isChecked(),false);
  await reviewed.check();
  await page.setViewportSize({width:360,height:900});
  await edit.screenshot({path:join(shots,'核对原文摘录-360.png'),animations:'disabled'});
  await edit.getByRole('button',{name:'保存并标记已核对',exact:true}).click();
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
  const comparisonLink = await selected.getByRole('link',{name:'查看已入库知识点'}).getAttribute('href');
  const chunkId = comparisonLink.split('/').at(-1);
  const siblingId = group.entries.find(entry=>entry.content===paraphrase).id;
  await page.route(confirmRoute,route=>route.fulfill({
    status:200,json:{results:[{entryId:siblingId,outcome:'skipped',
      message:'原文依据已核对。此条与已有正式知识表述相似，系统还无法判断两条是否属于同一事实。',
      comparison:{excerpt:byline,chunkId}}]},
  }));
  await sibling.getByRole('button',{name:'确认此条',exact:true}).click();
  await dialog.getByRole('button',{name:'确认入库',exact:true}).click();
  await sibling.getByRole('alert').filter({hasText:'原文依据已核对。'}).waitFor();
  await sibling.getByText('相似的正式知识',{exact:true}).waitFor();
  const comparison = sibling.getByRole('link',{name:'查看相似条目',exact:true});
  assert.equal(await comparison.getAttribute('href'),comparisonLink);
  await sibling.screenshot({path:join(shots,'相似条目提示-360.png'),animations:'disabled'});
  await comparison.click();
  await page.waitForURL('**'+comparisonLink);
  await page.goBack();
  await page.unroute(confirmRoute);
  await sibling.getByRole('button',{name:'确认此条',exact:true}).click();
  const [retry] = await Promise.all([
    page.waitForResponse(response=>response.request().method()==='POST' && /\/confirm\//u.test(response.url())),
    dialog.getByRole('button',{name:'确认入库',exact:true}).click(),
  ]);
  const retryResult = (await retry.json()).results[0];
  assert(['active','conflicted'].includes(retryResult.outcome),retryResult.message);
  await dialog.waitFor({state:'hidden'});

  const bulkId = 'compact-layout-bulk';
  const bulkContent = ['每周五记录低温培养箱的实际温度以备交接。','会议纪要放在工作区对应项目的资料目录。'];
  await insertEntries(db,bulkContent.map((content,index)=>({
    id:bulkId+'-'+index, kind:'fact',content,sourceType:'manual',sourceId:null,sessionId:null,
    observedAt:new Date().toISOString(),groupId:bulkId,createdBy:user.id,
  })));
  await page.goto('/knowledge');
  await page.evaluate(()=>localStorage.removeItem('knowpilot.knowledge.consent.v1'));
  await page.reload();
  const groupDialog = page.getByRole('dialog',{name:'确认这批知识入库？'});
  const bulk = page.getByRole('button',{name:'确认整组（2 条）',exact:true});
  await bulk.click();
  await groupDialog.getByText(/提交本批 2 条草稿/).waitFor();
  await groupDialog.getByRole('button',{name:'返回草稿',exact:true}).click();
  await bulk.click();
  const [batchReply] = await Promise.all([
    page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/'+bulkId+'/confirm')),
    groupDialog.getByRole('button',{name:'确认入库',exact:true}).click(),
  ]);
  assert.deepEqual((await batchReply.json()).results.map(item=>item.outcome),['active','active']);
  await groupDialog.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'记一条知识',exact:true}).click();
  await create.getByLabel('要沉淀的内容').fill(manualText);
  assert(await generate.isDisabled());
  await create.getByRole('checkbox',{name:'我已阅读并理解'}).check();
  const [created] = await Promise.all([
    page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/api/v1/knowledge/drafts')),
    generate.click(),
  ]);
  assert.equal(created.status(),201,await created.text());
  await create.waitFor({state:'hidden'});
  await page.locator('.kb-entry-proposed').getByText(manualText,{exact:true}).waitFor();

  // Reuse the isolated fixture for the document table's normal and generated rows.
  db.prepare("UPDATE users SET role='admin' WHERE id=?").run(user.id);
  await page.setViewportSize({width:1280,height:960});
  await page.goto('/docs');
  const docs = page.locator('.document-table');
  const original = docs.getByRole('row').filter({hasText:'示例期刊稿件.txt'});
  await original.getByRole('button',{name:'删除',exact:true}).waitFor();
  assert(await docs.evaluate(el=>el.getBoundingClientRect().width <= el.parentElement.clientWidth + 1),
    '桌面文档表必须完整显示操作列');
  for (const metric of await original.locator('.document-metric').all()) {
    assert.equal(await metric.evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
  }
  const generated = docs.getByRole('row').filter({has:page.getByRole('link',{name:'知识撤回',exact:true})}).first();
  await generated.waitFor();
  await generated.getByText('沉淀知识点',{exact:true}).waitFor();
  assert.equal(await generated.getByText('知识沉淀',{exact:true}).count(),0);
  assert(await generated.evaluate(row=>{
    const {y,height} = row.querySelector('.document-material').getBoundingClientRect();
    const status = row.querySelector('.pill').getBoundingClientRect();
    return Math.abs(y+height/2-status.y-status.height/2) <= 2;
  }),'材料名称与状态须在同一水平线上');
  for (const row of [original, generated]) {
    const controls = await row.locator('.document-row-actions > *').evaluateAll(items =>
      items.map(item => ({width:Math.round(item.getBoundingClientRect().width),
        height:Math.round(item.getBoundingClientRect().height), wrap:getComputedStyle(item).whiteSpace})));
    assert.equal(controls.length,2);
    assert.deepEqual(controls[0],controls[1]);
    assert.equal(controls[0].wrap,'nowrap');
  }
  await page.screenshot({path:join(shots,'文档列表-1280.png'),animations:'disabled'});
  await page.getByRole('button',{name:'+ 上传文档',exact:true}).click();
  const upload = page.getByRole('dialog',{name:'上传文档',exact:true});
  const material = upload.getByRole('combobox');
  if (await material.evaluate(el => CSS.supports('appearance','base-select') && getComputedStyle(el).appearance === 'base-select')) {
    await material.click();
    assert.equal(await material.evaluate(el => el.matches(':open')),true);
    await page.screenshot({path:join(shots,'材料短下拉-1280.png'),animations:'disabled'});
    await page.keyboard.press('Escape');
    assert.equal(await upload.isVisible(),true);
    assert.equal(await material.evaluate(el => el.matches(':open')),false);
  }
  await page.keyboard.press('Escape');
  await upload.waitFor({state:'hidden'});
  await page.setViewportSize({width:360,height:900});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({path:join(shots,'文档列表-360.png'),animations:'disabled'});
  assert.deepEqual(errors,[]);
  console.log('PASS 知识沉淀、单条/批量确认、补证与失败反馈、文档操作等宽等高、窄屏和短下拉。');
} finally {
  await browser?.close();
  if (web) await new Promise(done=>web.httpServer.close(done));
  await new Promise(done=>api.close(done));
  db.close();
}
