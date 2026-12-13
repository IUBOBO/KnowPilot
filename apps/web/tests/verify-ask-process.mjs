import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preview } from 'vite';
import { readingPositionPdf } from './fixtures/synthetic-pdf.mjs';

const here = fileURLToPath(new URL('../', import.meta.url));
const runner = process.env.KP_UI_PLAYWRIGHT;
assert(runner, 'Set KP_UI_PLAYWRIGHT to the Playwright index.mjs');
const { chromium } = await import(pathToFileURL(resolve(runner)).href);
const origin = 'http://127.0.0.1:4396';
const api = 'http://127.0.0.1:4397';
const outputs = resolve(process.env.KP_UI_ARTIFACTS ?? 'tmp/v2-06/screenshots');
const fixture = new EventEmitter();
const routing = { version: 1, step: { order: 0, phase: 'intent', atMs: 0, state: 'done', durationMs: 2 }, counts: {} };
const lookup = { order: 1, phase: 'retrieval', source: 'documents', atMs: 2, state: 'done',
  durationMs: 110, candidates: 0, newEvidence: 0, actualMode: 'keyword',
  lookup: { requestedMode: 'hybrid', scope: 'document', material: 'paper', limit: 4 } };
const runningLookup = { order: lookup.order, phase: lookup.phase, source: lookup.source, atMs: lookup.atMs, state: 'running' };
const results = { candidates: 0, pooled: 0, documents: 0, modelVisible: 0, citations: 0 };
const closedProcess = { version: 1, steps: [routing.step, lookup], counts: results };
const terminal = (runId, question, process) => ({
  type: 'verified_final',
  response: {
    runId, question, ...(process === undefined ? {} : { process }),
    answer: { answer: '这次没有取得可引用资料。', citations: [], evidenceGaps: [], limits: [], confidenceNotes: [],
      conflicts: [], warnings: [], verification: { status: 'not_checked', claims: [], counts: {} },
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }, rounds: 1, durationMs: 800 },
    delivery: { status: 'verified', stopReason: 'completed', evidenceCount: 0, contextChars: 0,
      verifiedClaimIds: [], unverifiedClaimIds: [] },
  },
});

const historical = terminal('archived-run','上一次会话的 PDF',closedProcess).response;
const sourceRef = {kind:'document',sourceId:'old-paper',workspaceId:'fixture-lab',revision:'1',contentHash:'b'.repeat(64),locator:{chunkId:'old-chunk',page:2,sectionPath:[]}};
historical.answer.citations = [{id:'E1',sourceType:'knowledge',source:sourceRef,title:'旧版论文.pdf',sourceVersion:'1',excerpt:'Office uses a standard text layer.',quote:'Office uses a standard text layer.',originalChars:40,score:1}];
const saved = new Map();
let streamCount = 0;
const server = createServer(async (request, response) => {
  const { pathname,searchParams } = new URL(request.url, api);
  const body = [];
  for await (const part of request) body.push(part);
  if (pathname === '/api/v1/ask/stream') {
    streamCount++;
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    response.flushHeaders();
    fixture.emit('run', {
      question: JSON.parse(Buffer.concat(body)).question,
      send(event) { if(event.response)saved.set('analysis:'+event.response.runId,event.response);response.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n'); },
      finish() { response.end(); },
    });
    return;
  }
  const json = data => response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
  if(pathname==='/api/v2/workspaces')return json({version:2,legacyWorkspaceId:'fixture-lab',workspaces:[{id:'fixture-lab',name:'合成实验室',role:'member',status:'active',revision:1}]});
  const time='2026-12-07T12:00:00Z';
  if(pathname==='/api/v2/chat/history'){
    const groups=[{id:'legacy:archived-run',count:1,latestId:'legacy:archived-run',title:'历史 PDF 会话',latestAt:time}];
    const rows=[...saved].reverse().map(([id,r])=>({id,question:r.question,kind:'analysis',createdAt:time,status:'completed'}));
    return json({items:searchParams.get('view')==='groups'?groups:searchParams.has('group')?rows:[{id:'legacy:archived-run',originalId:'archived-run',kind:'legacy',question:'历史 PDF 会话',status:'completed',createdAt:time},...rows],hasMore:false});
  }
  if(pathname.startsWith('/api/v2/chat/history/')){
    const id=decodeURIComponent(pathname.split('/').at(-1));
    const item=saved.get(id)??historical;
    return json({kind:'legacy',question:item.question,response:item});
  }
  if(pathname==='/api/v2/sources/read')return json({version:2,source:sourceRef,title:'旧版论文.pdf',metadata:{fileName:'旧版论文.pdf'},body:'Office uses a standard text layer.'});
  if(pathname==='/api/v2/sources/old-paper'){
    assert.equal(searchParams.get('revision'),'1');return json({source:{id:'old-paper',kind:'document',revision:1,currentRevision:2,title:'旧版论文.pdf',metadata:{fileName:'旧版论文.pdf'},body:'Office uses a standard text layer.'}});
  }
  if(pathname==='/api/v2/sources/old-paper/original'){
    assert.equal(searchParams.get('revision'),'1');return response.writeHead(200,{'content-type':'application/pdf'}).end(readingPositionPdf);
  }
  if(pathname.endsWith('/versions'))return json({versions:[{revision:1},{revision:2}]});
  if(pathname.endsWith('/dependencies')||pathname==='/api/v2/sources')return json({sources:[]});
  const payload = pathname === '/api/v1/auth/me'
    ? { user: { id: 'fixture-process-user', username: 'test-process', displayName: '合成测试', role: 'member', groupId: null },
        permissions: ['knowledge.read', 'agent.ask'] }
    : { items: [], jobs: [], hasMore: false };
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
});

async function ask(page, question) {
  const received = once(fixture, 'run', { signal: AbortSignal.timeout(8000) });
  await page.locator('.ask-form textarea').fill(question);
  await page.getByRole('button', { name: /^(开始分析|继续分析)/u }).click();
  const [run] = await received;
  assert.equal(run.question, question);
  return run;
}

function status(run, observation) {
  run.send({ type: 'status', state: observation.step.state === 'running' ? 'start' : 'end',
    stepId: 'fixture-step-' + observation.step.order, message: 'fixture-only prompt text',
    atMs: observation.step.atMs, process: observation });
}
async function expand(summary) {
  await summary.waitFor();
  if (!await summary.evaluate(element=>element.parentElement.open)) await summary.click();
}

// Read the PDF coordinates at the visible top-left, including the outer pane that owns vertical scrolling.
function readingPosition(side) {
  const scroll = side.querySelector('.pdf-preview-scroll');
  const viewport = scroll.closest('.research-side-body');
  const canvas = scroll.querySelector('canvas');
  const rect = canvas.getBoundingClientRect();
  const box = scroll.getBoundingClientRect();
  return {
    page: canvas.getAttribute('aria-label'), zoom: side.querySelector('[aria-label="PDF 缩放比例"]').textContent,
    x: (box.left + scroll.clientLeft - rect.left) / rect.width,
    y: (Math.max(viewport.getBoundingClientRect().top + viewport.clientTop, box.top + scroll.clientTop) - rect.top) / rect.height,
    paneWidth: viewport.clientWidth, pdfWidth: rect.width, pdfHeight: rect.height,
    scrollLeft: scroll.scrollLeft, scrollTop: viewport.scrollTop,
  };
}

async function verifyReadingPosition(page, sidebar) {
  const separator = page.getByRole('separator', {name:'调整回答与侧栏宽度'});
  await sidebar.getByRole('button',{name:'下一页',exact:true}).click();
  for (let i = 0; i < 3; i++) await sidebar.getByRole('button',{name:'放大',exact:true}).click();
  const waitForRender = async (target = null) => {
    await sidebar.getByRole('img',{name:'PDF 第 3 页',exact:true}).waitFor();
    await page.waitForFunction(target => {
      const scroll = document.querySelector('.research-side .pdf-preview-scroll');
      const style = getComputedStyle(scroll);
      const width = scroll.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (target && (Math.abs(scroll.closest('.research-side-body').clientWidth - target.pane) > 2 || Math.abs(width - target.content) > 2)) return false;
      const canvas = scroll.querySelector('canvas');
      const expected = width * 1.75;
      return canvas && Math.abs(canvas.width - expected) < 4 && Math.abs(canvas.getBoundingClientRect().width - expected) < 4;
    }, target);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  await waitForRender();
  await sidebar.evaluate(side => {
    const scroll = side.querySelector('.pdf-preview-scroll');
    const viewport = scroll.closest('.research-side-body');
    const page = scroll.querySelector('canvas').getBoundingClientRect();
    scroll.scrollLeft = page.width * .22;
    viewport.scrollTop += page.top - viewport.getBoundingClientRect().top + page.height * .32;
  });
  const before = await sidebar.evaluate(readingPosition);
  await page.screenshot({path:resolve(outputs,'pdf-position-before-drag.png')});
  assert.ok(before.x > .15 && before.y > .18, `test must start inside the page in both axes: ${JSON.stringify(before)}`);
  const samples = [{step:'initial', ...before}];
  const drag = async (moves, steps) => {
    const box = await separator.boundingBox();
    const current = await sidebar.evaluate(readingPosition);
    const expectedDelta = -moves.at(-1);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    for (const delta of moves) await page.mouse.move(x + delta, y, {steps});
    await page.mouse.up();
    await waitForRender({pane:current.paneWidth + expectedDelta, content:current.pdfWidth / 1.75 + expectedDelta});
  };
  for (const [step,moves,steps] of [['widen',[-165],8],['narrow',[205],8],['quick reversals',[-130,20,-160,15,-90],1]]) {
    await drag(moves,steps);
    samples.push({step, ...await sidebar.evaluate(readingPosition)});
    if (step === 'widen') await page.screenshot({path:resolve(outputs,'pdf-position-after-widen.png')});
  }
  await writeFile(resolve(outputs, 'pdf-reading-position.json'), JSON.stringify(samples, null, 2));
  assert.ok(samples[1].paneWidth > before.paneWidth + 120 && samples[2].paneWidth < samples[1].paneWidth - 140);
  function assertSamePosition(start, end) {
    assert.equal(end.page, start.page);
    assert.equal(end.zoom, start.zoom);
    for (const [axis, size] of [['x', end.pdfWidth], ['y', end.pdfHeight]]) {
      const drift = Math.abs(end[axis] - start[axis]) * size;
      assert.ok(drift <= 3, `PDF anchor ${axis} moved by ${drift}px during ${end.step}`);
    }
  }
  for (const sample of samples.slice(1)) assertSamePosition(before, sample);

  // A fresh scroll must update the reading anchor for the next drag on the same page.
  await sidebar.evaluate(side => {
    const scroll = side.querySelector('.pdf-preview-scroll');
    scroll.scrollBy(-90, 0);
    scroll.closest('.research-side-body').scrollBy(0, -180);
  });
  const changed = {step:'manually scrolled', ...await sidebar.evaluate(readingPosition)};
  assert.ok(changed.x < before.x - .05 && changed.y < before.y - .09);
  await drag([100], 5);
  const afterScroll = {step:'resized after new scroll', ...await sidebar.evaluate(readingPosition)};
  samples.push(changed, afterScroll);
  await writeFile(resolve(outputs, 'pdf-reading-position.json'), JSON.stringify(samples, null, 2));
  assertSamePosition(changed, afterScroll);
  await sidebar.getByRole('button',{name:'上一页',exact:true}).click();
  await sidebar.getByRole('img',{name:'PDF 第 2 页',exact:true}).waitFor();
  assert.equal(await sidebar.getByLabel('PDF 缩放比例').innerText(),'175%');
}

let frontend;
let browser;
const errors = [];
try {
  await mkdir(outputs, { recursive: true });
  server.listen(4397, '127.0.0.1');
  await once(server, 'listening');
  frontend = await preview({ configFile: false, root: here, preview: {
    host: '127.0.0.1', port: 4396, strictPort: true, proxy: { '/api': { target: api } },
  } });
  browser = await chromium.launch({ headless: true,
    ...(process.env.KP_UI_BROWSER ? { executablePath: process.env.KP_UI_BROWSER } : {}) });
  const page = await browser.newPage({ viewport: { width: 1724, height: 900 },
    reducedMotion: process.env.KP_UI_REDUCED_MOTION === '0' ? 'no-preference' : 'reduce' });
  page.setDefaultTimeout(10000);
  await page.addInitScript(()=>localStorage.setItem('knowpilot.ask.consent.v3','1'));
  page.on('pageerror', (failure) => errors.push(failure.stack ?? failure.message));
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin === origin) await route.continue();
    else { errors.push('Unexpected external request'); await route.abort(); }
  });
  await page.goto(origin + '/workbench?mode=deep');
  await page.getByRole('heading', { name: '知识检索', exact: true }).waitFor();
  const first = await ask(page, '合成查询没有找到候选');
  status(first, routing);
  status(first, { version: 1, step: runningLookup, counts: {} });
  const summary = page.locator('summary').filter({ hasText: '查询过程' });
  await summary.waitFor();
  await summary.click();
  await page.getByText(/候选（逐次合计）未观察到/u).waitFor();
  status(first, { version: 1, step: lookup, counts: { candidates: 0, pooled: 0, documents: 0 } });
  await page.getByText(/候选（逐次合计）0/u).waitFor();
  const timer=summary.getByLabel('本次查询耗时');
  assert.equal(await page.getByLabel('本次查询耗时').count(),1);
  assert.match(await timer.innerText(),/检索 0\.11 秒/u);
  const input=page.locator('.ask-form textarea'),sidebar=page.getByRole('complementary',{name:'会话与资料'});
  first.send({type:'draft_delta',text:'回答的第一段仍在生成。'});
  await page.getByText('回答的第一段仍在生成。',{exact:true}).waitFor();
  await input.fill('下一轮追问，暂未发送。');
  await sidebar.getByRole('button',{name:'全部历史',exact:true}).click();
  await sidebar.getByRole('button',{name:/历史 PDF 会话/}).click();
  await sidebar.getByRole('button',{name:'[1] 旧版论文.pdf · 第 2 页',exact:true}).click();
  await sidebar.getByRole('img',{name:'PDF 第 2 页',exact:true}).waitFor();
  await verifyReadingPosition(page, sidebar);
  first.send({type:'draft_delta',text:'第二段已经接续。'});
  await page.getByText('回答的第一段仍在生成。第二段已经接续。',{exact:true}).waitFor();
  await page.screenshot({path:resolve(outputs,'live-history-pdf.png')});
  await sidebar.getByRole('button',{name:/返回历史记录/}).click();
  await sidebar.getByRole('heading',{name:historical.question}).waitFor();
  assert.equal(await input.inputValue(),'下一轮追问，暂未发送。');
  assert.equal(streamCount,1);
  await sidebar.getByRole('button',{name:'当前会话',exact:true}).click();
  first.send(terminal('fixture-process-final', first.question, closedProcess));
  first.finish();
  await page.getByRole('article', { name: '回答' }).waitFor();
  await summary.waitFor();
  assert.equal(await summary.evaluate((element) => element.parentElement.open), false);
  await summary.click();
  await page.getByText(/模型上下文 0.*终稿引用 0/u).waitFor();
  await page.getByText(/子查询（词已脱敏）.*请求 混合.*单文档.*上限 4/u).waitFor();
  assert.equal(await page.getByText(/已重排|补查 ·|fixture-only prompt text/u).count(), 0);
  await page.screenshot({ path: resolve(outputs, 'process.png') });
  const old = await ask(page, '旧版本历史答复');
  old.send(terminal('fixture-old', old.question));
  old.finish();
  await summary.click();await page.getByText(/此历史回答未保存执行事件/u).waitFor();
  await sidebar.getByRole('button', { name:new RegExp(first.question) }).click();
  await summary.filter({hasText:'0 份资料'}).waitFor();
  await expand(summary);
  await page.getByText(/终稿引用 0/u).waitFor();
  const skipped = await ask(page, '合成证据额度用尽');
  status(skipped, { version: 1, step: { ...runningLookup, state: 'skipped' }, counts: {} });
  await expand(summary);
  await page.getByText('证据额度用尽 · 未检索', { exact: true }).waitFor();
  await page.getByText(/候选（逐次合计）检索未执行/u).waitFor();
  assert.equal(await page.getByText(/候选 0|新增证据|子查询（词已脱敏）/u).count(), 0);
  skipped.send(terminal('fixture-skipped', skipped.question));
  skipped.finish();
  await page.getByRole('article', { name: '回答' }).waitFor();
  const cancelled = await ask(page, '合成取消进行中');
  status(cancelled, { version: 1, step: runningLookup, counts: {} });
  await summary.waitFor();
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await page.getByText('已停止本次查询。').waitFor();
  const stoppedTime=await timer.innerText();assert.match(stoppedTime,/(总用时|已用时) [\d.]+ 秒/u);
  await page.waitForTimeout(550);assert.equal(await timer.innerText(),stoppedTime);
  await expand(summary);
  await page.getByText('中断', { exact: true }).waitFor();
  const failed = await ask(page, '合成请求意外失败');
  status(failed, { version: 1, step: runningLookup, counts: {} });
  await summary.waitFor();
  failed.send({ type: 'failed', error: { error: {
    code: 'upstream_unavailable', title: '合成故障', message: '模拟请求失败。', retryable: true, requestId: 'fixture-process',
  } } });
  failed.finish();
  await page.getByText('合成故障').waitFor();
  const failedTime=await timer.innerText();assert.match(failedTime,/(总用时|已用时) [\d.]+ 秒/u);
  await page.waitForTimeout(550);assert.equal(await timer.innerText(),failedTime);
  await expand(summary);
  await page.getByText('失败', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await writeFile(resolve(outputs,'result.json'),JSON.stringify({status:'PASS',streamCount,stoppedTime,failedTime,
    checks:['生成中查历史PDF并拖宽返回，保留草稿和流式增量','唯一查询计时','未执行与零结果','既有历史读取','停止与失败冻结计时']},null,2));
  console.log('PASS: observed SSE, unavailable versus zero counts, collapsed final answer, legacy and saved history, cancellation and failure, no external requests');
} finally {
  await browser?.close();
  if (frontend !== undefined) await new Promise((done) => frontend.httpServer.close(done));
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
