import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {mainPdf} from './fixtures/synthetic-pdf.mjs';

const {chromium} = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const output = resolve(process.env.KP_UI_ARTIFACTS ?? 'tmp/ask-split/originals');
await mkdir(output, {recursive:true});
const vite = await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0}});
await vite.listen();
const url = 'http://127.0.0.1:'+vite.httpServer.address().port+'/tests/fixtures/evidence-reader.html?inline';
const browser = await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER});
const page = await browser.newPage({viewport:{width:1360,height:900}});
const errors=[],results=[], calls=[];
let fileName='synthetic.pdf', missing=false, denied=false;
const body='只有历史版本 2 保留的正文。';
const ref={kind:'document',workspaceId:'lab',sourceId:'synthetic',revision:'2',contentHash:'1'.repeat(64),locator:{chunkId:'c1',page:2,sectionPath:[]}};
const md = ['# 标题', '', '含唯一引用。', '', '|列名|', '|---|','|原文数据|','','- 第一项','','~~~ts','const a = 1;','~~~','','<img src="/unexpected" onerror="window.injected=true">'].join('\n');
page.on('pageerror',e=>errors.push(e.message));
page.setDefaultTimeout(12000);
await page.route('**/api/**', async route => {
  const request=route.request(), url=new URL(request.url());
  calls.push(url.pathname+url.search);
  const source={id:'synthetic',kind:'document',revision:2,currentRevision:3,title:fileName,body,metadata:{fileName}};
  if (url.pathname.endsWith('/file')) return route.fulfill({contentType:'application/pdf',body:mainPdf});
  if (url.pathname.includes('/chunks/')) return route.fulfill({json:{document:{id:'fixture-doc',material:'paper',title:fileName,fileName},chunk:{id:'fresh',text:'唯一摘录',page:2,sectionPath:[]},siblings:[],sourceVersion:'2'}});
  if (url.pathname.endsWith('/read')) return route.fulfill({json:{version:2,source:ref,title:fileName,body,metadata:{fileName}}});
  if (url.pathname.endsWith('/sources')) return route.fulfill({json:{sources:[]}});
  if (url.pathname.endsWith('/versions')) return route.fulfill({json:{versions:[{revision:2}]}});
  if (url.pathname.endsWith('/dependencies')) return route.fulfill({json:{sources:[]}});
  if (url.pathname.endsWith('/synthetic')) return route.fulfill(denied?{status:403,json:{}}:{json:{source}});
  if (/\/(?:preview|original)$/u.test(url.pathname)) {
    assert.equal(url.searchParams.get('revision'),'2');
    if (missing) return route.fulfill({status:404,body:''});
    if (url.pathname.endsWith('/preview') && process.env.KP_CONVERTED_SAMPLES) {
      const name=fileName.split('.').at(-1)+'.pdf';
      return route.fulfill({body:await readFile(resolve(process.env.KP_CONVERTED_SAMPLES,name)),contentType:'application/pdf'});
    }
    return route.fulfill(fileName.endsWith('.md')?{body:md,contentType:'application/octet-stream'}:{body:mainPdf,contentType:'application/pdf'});
  }
  throw new Error('Unknown fixture path '+url.pathname);
});
try {
  for(const ext of ['pdf','doc','docx','ppt','pptx']){
    fileName='synthetic.'+ext;
    await page.goto(url);
    const scope=page.getByRole('complementary',{name:'源文档'});
    await page.getByRole('button',{name:'阅读版本 2'}).click();
    await scope.getByRole('img',{name:'PDF 第 2 页',exact:true}).waitFor();
    assert(calls.includes('/api/v2/sources/synthetic/'+(ext==='pdf'?'original':'preview')+'?revision=2'));
    await scope.getByRole('button',{name:'上一页',exact:true}).click();
    await scope.getByRole('img',{name:'PDF 第 1 页',exact:true}).waitFor();
    await page.setViewportSize({width:360,height:800});
    await scope.getByRole('img',{name:'PDF 第 1 页',exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.setViewportSize({width:1360,height:900});
    if (ext==='pptx') await scope.screenshot({path:resolve(output,'slides.png')});
    const converted=ext!=='pdf' && !!process.env.KP_CONVERTED_SAMPLES;
    results.push(ext+' revision, page jump, narrow resize'+(converted?' (local Office conversion)':''));
    calls.length=0;
  }
  fileName='synthetic.md';
  await page.goto(url);
  await page.getByRole('button',{name:'阅读版本 2'}).click();
  await page.getByRole('heading',{name:'标题',exact:true}).waitFor();
  assert.equal(await page.locator('mark').innerText(),'唯一引用');
  assert.equal(await page.locator('table td').innerText(),'原文数据');
  assert.equal(await page.locator('pre code').innerText(),'const a = 1;');
  assert.equal(await page.locator('img[src="/unexpected"]').count(),0);
  await page.getByRole('complementary',{name:'源文档'}).screenshot({path:resolve(output,'markdown.png')});
  await page.getByRole('button',{name:'查看源文本'}).click();
  assert.equal(await page.locator('.source-full-text').textContent(),md);
  results.push('Markdown original bytes, headings, table, code, quotation, safe HTML, raw view');
  missing=true;
  await page.goto(url);
  await page.getByRole('button',{name:'阅读版本 2'}).click();
  await page.getByText(body,{exact:true}).waitFor();
  await page.getByText(/此版本的原件已不可用/u).waitFor();
  results.push('missing original falls back to the authorized cited version');
  fileName='legacy.pptx';
  await page.goto(url);
  await page.getByRole('button',{name:'阅读旧引用'}).click();
  await page.getByRole('img',{name:'PDF 第 2 页',exact:true}).waitFor();
  assert(calls.includes('/api/v1/documents/fixture-doc/file?indexVersion=2&preview=pdf'));
  results.push('legacy Office citation keeps document file ACL and index version');
  denied=true;
  await page.goto(url);
  await page.getByRole('button',{name:'阅读版本 2'}).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText(body,{exact:true}).count(),0);
  results.push('revoked source does not display archived text');
  assert.deepEqual(errors,[]);
  await writeFile(resolve(output,'result.json'),JSON.stringify(results,null,2));
  console.log('PASS',results);
} finally { await browser.close(); await vite.close(); }
