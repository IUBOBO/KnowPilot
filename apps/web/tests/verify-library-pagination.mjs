import assert from 'node:assert/strict';
import {sourceListResponse} from './fixtures/knowledge-source-page.mjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const web = await preview({configFile:false,root:resolve('apps/web'),build:{outDir:resolve(process.env.KP_LIBRARY_DIST ?? 'apps/web/dist')},preview:{host:'127.0.0.1',port:0}});
const base = web.resolvedUrls.local[0].replace(/\/$/, '');
const sources = Array.from({length:1203}, (_, i) => ({
  id:'source-'+i, workspaceId:'lab', kind:['document','wiki','faq'][i%3], title:'合成资料 '+i, revision:'1',
  state:'published', visibility:i%2?'private':'workspace', directoryId:i%3?'folder':null, pendingRevision:null,
  indexState:'ready', grounded:true, canEdit:true, updatedAt:'2026-01-01T00:00:00Z',
}));
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});
  const page = await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let dataset=sources, failed=false, delayedRead;
  let traffic=[],directoryReads=0;
  const known = {
    '/api/v2/workspaces': {legacyWorkspaceId:'lab',workspaces:[{id:'lab',name:'合成课题组',role:'admin',status:'active',revision:1}]},
    '/api/v1/auth/me': {user:{id:'tester',displayName:'合成验收',role:'admin'},permissions:['material.upload']},
    '/api/v2/directories': {directories:[{id:'folder',parentId:null,name:'合成目录',visibility:'workspace'}]},
  };
  await page.route('**/api/**', async route => {
    const url=new URL(route.request().url());
    if(url.pathname==='/api/v2/directories')directoryReads++;
    if(url.pathname==='/api/v2/sources'){
      if(delayedRead){
        const read=delayedRead;delayedRead=undefined;
        read.started.resolve();
        await read.release.promise;
        try {await route.fulfill({json:sourceListResponse([sources[0]],url.searchParams)});}
        catch(error){if(!route.request().failure())throw error;}
        finally {read.finished.resolve();}
        return;
      }
      if(failed)return route.fulfill({status:503,json:{error:{code:'upstream_unavailable',message:'合成读取错误',title:'读取失败'}}});
      const payload=sourceListResponse(dataset,url.searchParams);
      traffic.push({query:Object.fromEntries(url.searchParams),items:payload.sources.length,bytes:Buffer.byteLength(JSON.stringify(payload))});
      return route.fulfill({json:payload});
    }
    return route.fulfill({json:known[url.pathname]??{items:[],jobs:[],feedback:null}});
  });

  // Measure from the first list request until the browser has laid out the initial page.
  await page.addInitScript(() => {
    const observer=new MutationObserver(() => {
      const rows=document.querySelectorAll('article.knowledge-row');
      if(!rows.length)return;
      rows[rows.length-1].getBoundingClientRect();
      const end=performance.now();
      const requests=performance.getEntriesByType('resource').filter(r=>r.name.includes('/api/v2/sources?'));
      if(requests.length)window.listTiming={ms:end-requests[0].startTime,layoutMs:end-requests.at(-1).responseEnd,rows:rows.length};
      observer.disconnect();
    });
    observer.observe(document,{childList:true,subtree:true});
  });
  const timings=[];
  for(let i=0;i<6;i++){
    traffic=[];
    await page.goto(base+'/library');
    await page.waitForFunction(()=>!!window.listTiming);
    const timing=await page.evaluate(()=>window.listTiming);
    if(i)timings.push({...timing,requests:traffic.length,summaries:traffic.reduce((n,r)=>n+r.items,0),bytes:traffic.reduce((n,r)=>n+r.bytes,0)});
  }
  console.log(JSON.stringify({browser:await browser.version(),sources:sources.length,timings,medianMs:timings.map(t=>t.ms).sort((a,b)=>a-b)[2]}));
  if(!process.env.KP_LIBRARY_BASELINE){
    assert(timings.every(t=>t.rows===40&&t.requests===1&&t.summaries===40));
    let expectedDirReads=directoryReads;
    const next=page.getByRole('button',{name:'下一页',exact:true});
    await next.focus();
    await next.press('Enter');
    await page.waitForFunction(()=>document.activeElement?.closest('article')?.id==='knowledge-source-source-40');
    assert.equal(directoryReads,expectedDirReads);
    assert.deepEqual(traffic.at(-1).query,{page:'2',limit:'40'});
    await page.goto(base+'/library?focus=source-1202');
    await page.locator('#knowledge-source-source-1202.focus-flash').waitFor();
    assert.equal(await page.locator('article.knowledge-row').count(),3);
    assert(await next.isDisabled());
    assert.match(await page.locator('.library-result-count').innerText(),/1201–1203/);

    assert.equal(traffic.at(-1).query.focus,'source-1202');
    expectedDirReads=directoryReads;
    await page.getByRole('button',{name:/^Wiki401$/}).click();
    await page.locator('.library-result-count').filter({hasText:/401 项资料.*1–40/}).waitFor();
    await page.getByLabel('可见范围').selectOption('private');
    await page.getByLabel('搜索知识标题').fill('1201');
    await page.locator('article.knowledge-row').filter({hasText:'合成资料 1201'}).waitFor();
    assert.equal(await page.locator('article.knowledge-row').count(),1);
    assert.equal(traffic.at(-1).query.q,'1201');
    assert.equal(traffic.at(-1).query.visibility,'private');
    assert.equal(traffic.at(-1).query.kind,'wiki');
    assert.match(await page.locator('.library-kind-tabs').innerText(),/全部\s*1/);
    assert.equal(directoryReads,expectedDirReads);
    await page.getByRole('button',{name:'未分类',exact:true}).click();
    await page.getByRole('heading',{name:'没有匹配的资料'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'导入第一份资料'}).count(),0);
    assert.equal(traffic.at(-1).query.directory,'root');
    await page.reload();
    await page.getByRole('heading',{name:'没有匹配的资料'}).waitFor();
    assert.equal(await page.getByLabel('搜索知识标题').inputValue(),'1201');
    assert.equal(await page.getByLabel('可见范围').inputValue(),'private');
    assert.equal(await page.getByRole('button',{name:'未分类',exact:true}).getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'清除筛选'}).click();
    await page.getByText('共 1203 项资料，显示第 1–40 项',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).search,'');
    await page.setViewportSize({width:360,height:850});
    await page.goto(base+'/library?kind=document&q=合成资料');
    await page.locator('#knowledge-source-source-0').waitFor();
    assert(await page.getByRole('button',{name:'展开目录',exact:true}).isVisible());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    const beforePicker=traffic.length;
    await page.getByRole('button',{name:'新建知识',exact:true}).click();
    await page.getByRole('menuitem',{name:'从资料生成 Wiki 提案'}).click();
    const generation=page.getByRole('dialog',{name:'从资料生成 Wiki 提案'});
    await generation.getByRole('searchbox').fill('1202');
    await generation.getByRole('checkbox',{name:/合成资料 1202/}).waitFor();
    assert.equal(traffic.slice(beforePicker).filter(read=>read.query.state==='published').length,3);
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:1280,height:900});

    await page.goto(base+'/library?page=9999');
    await page.locator('#knowledge-source-source-1202').waitFor();
    dataset=sources.slice(0,41);
    await page.getByRole('button',{name:'刷新知识库'}).click();
    await page.waitForFunction(()=>document.querySelectorAll('.knowledge-row').length===1);
    assert.match(await page.locator('.library-result-count').innerText(),/41–41/);
    failed=true;
    await page.getByRole('button',{name:'刷新知识库'}).click();
    await page.getByRole('alert').filter({hasText:'合成读取错误'}).waitFor();
    assert.equal(await page.locator('.kp-empty, article.knowledge-row').count(),0);
    dataset=[];failed=false;
    await page.getByRole('button',{name:'刷新知识库'}).click();
    await page.getByRole('heading',{name:'这里还没有资料'}).waitFor();
    const oldRead={started:Promise.withResolvers(),release:Promise.withResolvers(),finished:Promise.withResolvers()};
    delayedRead=oldRead;
    await page.getByRole('button',{name:'刷新知识库'}).click();
    await oldRead.started.promise;
    dataset=sources.slice(40,41);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.locator('#knowledge-source-source-40').waitFor();
    oldRead.release.resolve();
    await oldRead.finished.promise;
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.knowledge-row').getAttribute('id'),'knowledge-source-source-40');
    assert.deepEqual(errors,[]);
    console.log('PASS bounded transfer, keyboard paging, focus deep links, bookmarkable filters, counts, mobile layout, on-demand generation scope, end-page shrink, retry and stale-response isolation');
  }
} finally {
  await browser?.close();
  await web.close();
}
