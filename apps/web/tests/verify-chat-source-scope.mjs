import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const web = await preview({ configFile: false, root: resolve('apps/web'),
  build: { outDir: resolve(process.env.KP_SCOPE_DIST ?? 'apps/web/dist') },
  preview: { host: '127.0.0.1', port: 0 } });
const sources = Array.from({ length: 511 }, (_, i) => ({
  id: 'source-' + i, title: '合成资料 ' + i, kind: 'document', state: 'published',
  grounded: true, updatedAt: '2026-01-01T00:00:00Z', revision: '1',
}));
const answer = { version: 2, mode: 'evidence_only', text: '合成答复', diagnostics: [],
  citations: [{ source: { sourceId: 'source-510', kind: 'document', revision: '1', locator: {page:1}, workspaceId:'lab', contentHash:'a'.repeat(64) }, title: '合成资料 510', excerpt: '摘录' }] };
const writes = [], offsets = [], errors = [];
let failSecondPage = true, previewGate, browser, page;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.KP_UI_CHROME });
  page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const send = json => route.fulfill({json});
    if (req.method() !== 'GET') writes.push({path, body: req.postDataJSON()});
    if (path === '/api/v1/auth/me') return send({user: {id:'tester',displayName:'验收',role:'member'}, permissions:['chat.use']});
    if (path === '/api/v2/workspaces') return send({workspaces:[{id:'lab',name:'实验室',role:'member'}],legacyWorkspaceId:'lab'});
    if (path === '/api/v2/sources') {
      const offset = Number(url.searchParams.get('offset') ?? 0);
      offsets.push(offset);
      if (offset && failSecondPage) return route.fulfill({status:503,json:{error:{code:'upstream_unavailable',title:'暂不可用',message:'分页暂不可用'}}});
      return send({sources:sources.slice(offset, offset + Number(url.searchParams.get('limit'))), total:sources.length});
    }
    if (path === '/api/v2/chat/resolve') return send({answer,threadId:'thread',turnId:'turn'});
    if (path === '/api/v2/generation/preview') {
      if (previewGate) await previewGate.promise;
      return send({consentId:'fixture',destination:'合成目标',modelId:'合成模型',sources:[],
        maxRequests:2,maxTokens:24000,notice:'仅测试预览'});
    }
    return send({items:[],jobs:[],feedback:null});
  });

  function openPinned(ids) {
    const url = new URL('workbench',web.resolvedUrls.local[0]);
    for (const id of ids) url.searchParams.append('source', id);
    url.searchParams.set('q', '合成问题');
    return page.goto(url.href);
  }
  const start = page.getByRole('button',{name:'开始分析',exact:true});
  const settings = page.locator('details.chat-scope-menu > summary');
  const query = page.getByRole('searchbox',{name:'筛选资料标题'});
  await openPinned(['source-510','source-510','removed']);
  await settings.click();
  const retry = page.getByRole('button',{name:'重新加载资料'});
  await retry.waitFor();
  assert.ok(await start.isDisabled());
  failSecondPage = false;
  await retry.click();
  await page.getByRole('button',{name:'移除不可用资料'}).click();
  await query.fill('合成资料 510');
  assert.ok(await page.getByRole('checkbox',{name:/合成资料 510/}).isChecked());
  assert.deepEqual(offsets,[0,500,0,500]);
  await settings.click();
  await start.click();
  const dialog = page.getByRole('dialog',{name:'确认模型回答范围'});
  await dialog.getByText('合成模型',{exact:true}).waitFor();
  assert.deepEqual(writes.map(x=>[x.path,x.body.sourceIds]),[
    ['/api/v2/chat/resolve',['source-510']],['/api/v2/generation/preview',['source-510']]]);
  await dialog.getByRole('button',{name:'重新选源'}).click();
  await dialog.getByRole('textbox',{name:'研究问题'}).fill('已核对的问题');
  previewGate = Promise.withResolvers();
  await dialog.getByRole('button',{name:'查看授权范围'}).click();
  await dialog.getByRole('status').waitFor();
  assert.equal(await dialog.getByRole('textbox',{name:'研究问题'}).isVisible(),false);
  assert.equal(await dialog.getByRole('checkbox').count(),0);
  previewGate.resolve();
  await dialog.getByText('合成模型',{exact:true}).waitFor();
  assert.equal(writes.at(-1).body.question,'已核对的问题');

  const ids = sources.slice(0,101).map(s=>s.id);
  await openPinned(ids);
  await settings.click();
  await page.getByText('请减少到 100 份以内再提问。').waitFor();
  assert.ok(await start.isDisabled());
  await query.fill('合成资料 100');
  await page.getByRole('checkbox',{name:/合成资料 100/}).uncheck();
  await query.fill('合成资料 510');
  assert.ok(await page.getByRole('checkbox',{name:/合成资料 510/}).isDisabled());
  await settings.click();
  await start.click();
  await dialog.getByText('合成模型',{exact:true}).waitFor();
  assert.deepEqual(writes.at(-1).body.sourceIds,ids.slice(0,100));
  await dialog.getByRole('button',{name:'重新选源'}).click();
  await dialog.getByRole('searchbox').fill('合成资料 510');
  assert.ok(await dialog.getByRole('checkbox',{name:/合成资料 510/}).isDisabled());

  await openPinned(['source-510']);
  await settings.click();
  await page.getByRole('radio',{name:'全部可访问的正式资料'}).check();
  await settings.click();
  await start.click();
  await dialog.getByText('合成模型',{exact:true}).waitFor();
  const lastResolve = writes.filter(w=>w.path.endsWith('/resolve')).at(-1);
  assert.equal('sourceIds' in lastResolve.body,false);
  assert.equal(writes.some(w=>w.path.endsWith('/confirm')),false);
  assert.deepEqual(errors,[]);
  console.log('PASS 511 sources, retry, duplicate and unavailable deep links, full scope, 100-item resolve and preview limits, pending preview, zero confirmations.');
} catch (error) {
  console.error({writes: writes.map(x=>x.path), errors, visible: await page?.locator('body').innerText({timeout:1500}).catch(()=>undefined)});
  throw error;
} finally {
  previewGate?.resolve();
  await browser?.close();
  await web.close();
}
