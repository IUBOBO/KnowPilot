import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { cases } from './fixtures/pdf-preview-cases.mjs';
import { mainPdf } from './fixtures/synthetic-pdf.mjs';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const output = resolve(process.env.KP_UI_ARTIFACTS ?? 'tmp/reader-layout');
await mkdir(output, { recursive: true });
const vite = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
await vite.listen();
const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
const browser = await chromium.launch({ headless: true, executablePath: process.env.KP_UI_BROWSER });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(12000);
const row = cases.find(item => item.id === 'wrap');
const calls = [], errors = [];
page.on('pageerror', error => errors.push(error.message));
let mode = 'ready', release = () => {}, gate = Promise.resolve();
const source = () => page.getByRole('button', { name: '引用 wrap', exact: true });
const pane = () => page.getByRole('complementary', { name: '证据阅读器' });
const full = () => page.getByRole('dialog', { name: '证据阅读器' });
const image = (scope, number) => scope.getByRole('img', { name: `PDF 第 ${number} 页`, exact: true });
const shot = name => page.screenshot({ path: resolve(output, name + '.png'), fullPage: true });
const expectedWidth = width => Math.min(width * .92, 1280);
try {
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    calls.push(path);
    if (path.endsWith('/file')) {
      const pending = mode;
      if (pending === 'loading') await gate;
      return route.fulfill(pending === 'error'
        ? { status: 500, body: 'synthetic service failure' }
        : { status: 200, contentType: 'application/pdf', body: mainPdf }).catch(() => {});
    }
    if (mode === 'denied') return route.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'unavailable' } } });
    return route.fulfill({ json: {
      document: { id: row.doc, title: '合成原件布局', fileName: 'fixture.pdf', material: 'paper' },
      chunk: { id: row.id, ordinal: 0, page: row.page, text: row.text, sectionPath: [] }, siblings: [], sourceVersion: '4',
    } });
  });
  for (const width of [1366, 1920]) {
    mode = 'ready';
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + '/tests/fixtures/pdf-preview.html');
    const answer = page.getByRole('article', { name: '合成长回答' });
    const original = await answer.innerText();
    const sizes = await answer.evaluate(element => {
      const style = getComputedStyle(element);
      return { available: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), paragraph: element.querySelector('.answer-body').getBoundingClientRect().width };
    });
    await shot('answer-closed-' + width);
    assert(sizes.paragraph >= sizes.available - 2, `answer must use available width: ${JSON.stringify(sizes)}`);
    const closed = await answer.boundingBox();
    await source().click();
    await pane().getByRole('button', { name: '打开 PDF 预览' }).waitFor();
    const side = await answer.boundingBox();
    assert(side.width < closed.width && side.width > 500);
    mode = 'loading'; gate = new Promise(resolve => { release = resolve; });
    await pane().getByRole('button', { name: '打开 PDF 预览' }).click();
    await pane().getByText('正在读取 PDF 原件…').waitFor();
    await pane().getByRole('button', { name: '全屏阅读' }).click();
    const loading = await full().boundingBox();
    assert(Math.abs(loading.width - expectedWidth(width)) < 3);
    await shot('reader-loading-' + width);
    mode = 'ready'; release();
    await image(full(), 2).waitFor();
    assert(Math.abs((await full().boundingBox()).width - loading.width) < 2);
    await full().getByRole('button', { name: '下一页', exact: true }).click();
    await image(full(), 3).waitFor();
    await full().getByRole('button', { name: '放大', exact: true }).click();
    await full().getByLabel('PDF 缩放比例').filter({ hasText: '125%' }).waitFor();
    await image(full(), 3).waitFor();
    await shot('reader-expanded-' + width);
    await full().getByRole('button', { name: '返回侧栏' }).click();
    await image(pane(), 3).waitFor();
    assert.equal(await pane().getByLabel('PDF 缩放比例').textContent(), '125%');
    await shot('reader-side-' + width);
    await pane().getByRole('button', { name: '关闭阅读器' }).click();
    assert.equal(await answer.innerText(), original);
    assert.equal(await source().evaluate(element => element === document.activeElement), true);
    assert(Math.abs((await answer.boundingBox()).width - closed.width) < 2);
    for (const state of ['error', 'denied']) {
      mode = state;
      await source().click();
      if (state === 'error') {
        await pane().getByRole('button', { name: '打开 PDF 预览' }).click();
        await pane().getByRole('status').filter({ hasText: /不可读取|服务异常/ }).waitFor();
      } else await pane().getByText(/此证据不可读取/).waitFor();
      await pane().getByRole('button', { name: '全屏阅读' }).click();
      assert(Math.abs((await full().boundingBox()).width - expectedWidth(width)) < 3);
      await shot('reader-' + state + '-' + width);
      await page.keyboard.press('Escape');
      await full().waitFor({ state: 'detached' });
    }
  }
  for (const width of [360, 768]) {
    mode = 'ready';
    await page.setViewportSize({ width, height: 800 });
    await page.goto(origin + '/tests/fixtures/pdf-preview.html');
    await source().click();
    await full().getByRole('button', { name: '打开 PDF 预览' }).click();
    await image(full(), 2).waitFor();
    assert((await full().boundingBox()).width >= width - 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await shot('reader-mobile-' + width);
    await page.keyboard.press('Escape');
    assert.equal(await source().evaluate(element => element === document.activeElement), true);
  }
  assert.equal(calls.filter(path => /\/ask(?:\/|$)/.test(path)).length, 0);
  assert.deepEqual(errors, []);
  console.log('PASS 1366/1920 answer widths; loading/ready/error/denied reading widths; PDF page/zoom; 360/768; focus, content retention and zero model requests.');
} finally {
  release();
  await browser.close();
  await vite.close();
}
