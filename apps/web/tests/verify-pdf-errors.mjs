import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { cases } from './fixtures/pdf-preview-cases.mjs';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const vite = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
await vite.listen();
const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
const browser = await chromium.launch({ headless: true, executablePath: process.env.KP_UI_BROWSER });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const row = cases.find(item => item.id === 'wrap');
let status = 500;
try {
  await page.route('**/api/v1/**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/file')) {
      if (status === 0) return route.abort('failed');
      return route.fulfill({ status, body: status === 200 ? 'invalid synthetic PDF' : 'unavailable', headers: { 'x-request-id': 'fixture-request-141' } });
    }
    return route.fulfill({ json: {
      document: { id: row.doc, title: '合成错误诊断', fileName: 'fixture.pdf', material: 'paper' },
      chunk: { id: row.id, ordinal: 0, page: row.page, text: row.text, sectionPath: [] }, siblings: [], sourceVersion: '4',
    } });
  });
  for (const [code, message] of [[500, '服务异常'], [401, '登录已失效'], [403, '不可读取'], [404, '不可读取'], [0, '检查网络'], [200, '文件可能损坏']]) {
    status = code;
    await page.goto(origin + '/tests/fixtures/pdf-preview.html');
    await page.getByRole('button', { name: '引用 wrap', exact: true }).click();
    const reader = page.getByRole('complementary', { name: '证据阅读器' });
    await reader.getByRole('button', { name: '打开 PDF 预览' }).click();
    await reader.getByRole('status').filter({ hasText: message }).waitFor();
    if (code === 500) {
      assert.match(await reader.innerText(), /fixture-request-141/);
      assert.doesNotMatch(await reader.innerText(), /账号无权/);
    }
  }
  console.log('PASS PDF 500/401/403/404/network/invalid-file diagnostics and safe request reference.');
} finally {
  await browser.close();
  await vite.close();
}
