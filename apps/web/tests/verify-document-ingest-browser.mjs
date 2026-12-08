import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { PDFDocument } from '@napi-rs/canvas';
import JSZip from 'jszip';
import { preview } from 'vite';
import { createLabModels } from '../../server/src/agent/models.ts';
import { createApp } from '../../server/src/app.ts';
import { createSession, SESSION_COOKIE } from '../../server/src/auth/session.ts';
import { loadConfig } from '../../server/src/config.ts';
import { openDb } from '../../server/src/db/index.ts';
import { acquireDirectIngestLease } from '../../server/src/documents/ingest-jobs.ts';
import { startDocumentIngestWorker } from '../../server/src/documents/ingest-worker.ts';

const runner = process.env.KP_UI_PLAYWRIGHT;
assert(runner, 'Set KP_UI_PLAYWRIGHT to an isolated playwright/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(runner)).href);
const output = resolve(process.env.KP_UI_ARTIFACTS ?? 'tmp/document-ingest-browser');
await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(tmpdir(), 'knowpilot-document-ingest-browser-'));
const config = {
  ...loadConfig(), repoRoot: temp, uploadDir: join(temp, 'uploads'), dataRoot: join(temp, 'data'),
  embedModelDir: join(temp, 'no-model'), codeRoots: [], deepseekApiKey: undefined, modelBaseUrl: undefined,
  ocrEnabled: false, rerankEnabled: false, rewriteEnabled: false, cookieSecure: false,
};
const { db, migration } = openDb(':memory:');
const now = new Date();
db.prepare(`INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at)
  VALUES ('uploader', 'uploader', '测试成员', 'member', 'fixture', ?, ?)`).run(now.toISOString(), now.toISOString());
const { token } = await createSession(db, {
  userId: 'uploader', now, idleDays: 1, maxDays: 1, ip: null, userAgent: null,
});
const models = createLabModels();
models.streamSimple = () => { throw new Error('Unexpected external model call'); };
models.completeSimple = async () => { throw new Error('Unexpected external model call'); };
const app = await createApp({ db, config, models, schemaVersion: migration.toVersion, startedAt: Date.now() });
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
const stopWorker = startDocumentIngestWorker(db, config);
const webRoot = fileURLToPath(new URL('../', import.meta.url));

const pdf = new PDFDocument({ title: 'Synthetic PDF fixture' });
const pdfPage = pdf.beginPage(500, 300);
pdfPage.font = '16px Arial';
pdfPage.fillText('Document upload PDF fixture with searchable text.', 40, 70);
pdf.endPage();
const docx = new JSZip();
docx.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
docx.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
docx.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>合成 DOCX 正文可正常解析。</w:t></w:r></w:p></w:body></w:document>');
const files = [
  { name: '01-纯文本.txt', mimeType: 'text/plain', buffer: Buffer.from('batchuploadbrowserprobe 可检索的合成内容。') },
  { name: '02-实验笔记.md', mimeType: 'text/markdown', buffer: Buffer.from('# 合成笔记\n\n批量上传中的 Markdown 测试内容。') },
  { name: '03-合成论文.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf.close()) },
  { name: '04-合成文档.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await docx.generateAsync({ type: 'nodebuffer' }) },
  { name: '05-损坏样本.pdf', mimeType: 'application/pdf', buffer: Buffer.from('This PDF file is intentionally broken.') },
];

let vite;
let browser;
let releaseUploads;
try {
  if (!server.listening) await once(server, 'listening');
  process.env.KP_API_PROXY_TARGET = 'http://127.0.0.1:' + server.address().port;
  vite = await preview({
    root: webRoot,
    preview: { host: '127.0.0.1', port: Number(process.env.KP_UI_WEB_PORT ?? 4464), strictPort: true },
  });
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await chromium.launch({
    headless: true, executablePath: process.env.KP_UI_BROWSER || undefined,
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 940 }, colorScheme: 'light', reducedMotion: 'reduce',
  });
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: origin, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await page.goto(origin + '/docs');
  await page.getByRole('button', { name: '+ 上传文档' }).click();
  const uploadDialog = page.getByRole('dialog', { name: '上传文档' });
  const picker = uploadDialog.getByLabel('选择文件或拖拽到这里');
  assert.equal(await picker.evaluate((input) => input.multiple), true);
  await picker.setInputFiles(files.slice(0, 3));
  const drag = await page.evaluateHandle((fileList) => {
    const transfer = new DataTransfer();
    for (const { name, mimeType, data } of fileList) {
      transfer.items.add(new File([Uint8Array.from(data)], name, { type: mimeType }));
    }
    return transfer;
  }, files.slice(3).map(({ name, mimeType, buffer }) => ({ name, mimeType, data: Array.from(buffer) })));
  await uploadDialog.getByText('选择文件或拖拽到这里').dispatchEvent('drop', { dataTransfer: drag });
  await drag.dispose();
  await uploadDialog.getByText('已选择 5 份文档').waitFor();
  assert.equal(await uploadDialog.getByRole('button', { name: '加入上传队列' }).isDisabled(), true);
  await uploadDialog.getByRole('checkbox').check();
  await page.screenshot({ path: join(output, 'batch-selection.png') });

  const pending = new Promise((resolveUploads) => { releaseUploads = resolveUploads; });
  let inFlight = 0;
  let peak = 0;
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await pending;
    try {
      await route.fulfill({ response: await route.fetch() });
    } finally {
      inFlight -= 1;
    }
  });
  await uploadDialog.getByRole('button', { name: '加入上传队列' }).click();
  await page.getByRole('link', { name: '统一检索', exact: true }).click();
  await page.waitForURL('**/search');
  const taskButton = page.getByRole('button', { name: '后台任务' });
  await taskButton.click();
  const tasks = page.getByRole('dialog', { name: '文档后台任务' });
  await tasks.getByText('上传中', { exact: true }).last().waitFor();
  assert.equal(await tasks.getByText('上传中', { exact: true }).count(), 2);
  assert.equal(await tasks.getByText('等待上传', { exact: true }).count(), 3);
  await page.screenshot({ path: join(output, 'cross-page-queue.png') });

  releaseUploads();
  const row = (name) => tasks.getByRole('listitem').filter({ hasText: name });
  for (const { name } of files.slice(0, 4)) await row(name).getByText('已完成', { exact: true }).waitFor();
  const bad = row(files[4].name);
  await bad.getByText('解析失败', { exact: true }).waitFor();
  assert.equal(peak, 2);
  const retry = page.waitForResponse((response) => response.url().endsWith('/retry') && response.request().method() === 'POST');
  await bad.getByRole('button', { name: '重试解析' }).click();
  assert.equal((await retry).status(), 200);
  await bad.getByText('解析失败', { exact: true }).waitFor();
  await page.reload();
  await taskButton.click();
  for (const { name } of files.slice(0, 4)) await row(name).getByText('已完成', { exact: true }).waitFor();
  await bad.getByText('解析失败', { exact: true }).waitFor();
  await tasks.getByRole('button', { name: '关闭', exact: true }).click();

  await page.getByRole('link', { name: '知识库', exact: true }).click();
  await page.getByRole('button', { name: '+ 上传文档' }).click();
  await picker.setInputFiles({ name: '06-网络重试.txt', mimeType: 'text/plain', buffer: Buffer.from('单文件网络重试验证。') });
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.abort('connectionreset');
  }, { times: 1 });
  await uploadDialog.getByRole('button', { name: '加入上传队列' }).click();
  await taskButton.click();
  const uploadRetry = row('06-网络重试.txt');
  await uploadRetry.getByText('上传失败', { exact: true }).waitFor();
  await uploadRetry.getByRole('button', { name: '重试上传' }).click();
  await uploadRetry.getByText('已完成', { exact: true }).waitFor();
  await tasks.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '切换到暗色主题' }).click();
  await page.setViewportSize({ width: 360, height: 780 });
  await taskButton.click();
  await bad.getByText('解析失败', { exact: true }).waitFor();
  assert(await tasks.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
  }));
  await page.screenshot({ path: join(output, 'narrow-dark-results.png') });
  await tasks.getByRole('button', { name: '关闭', exact: true }).click();
  const sample = db.prepare('SELECT id FROM documents WHERE file_name = ?').get(files[0].name);
  assert(sample);
  assert.equal(await page.getByRole('button', { name: '删除', exact: true }).count(), 0);
  const apiPath = '/api/v1/documents/' + sample.id;
  assert.equal((await page.request.delete(origin + apiPath)).status(), 403);
  db.prepare("UPDATE users SET role='admin' WHERE id='uploader'").run();
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.reload();
  await page.getByRole('button', { name: '切换到亮色主题' }).click();
  const sampleRow = page.getByRole('row').filter({ hasText: files[0].name });
  const remove = sampleRow.getByRole('button', { name: '删除', exact: true });
  const confirmation = page.getByRole('dialog', { name: '删除知识库文档' });
  let deleteRequests = 0;
  page.on('request', request => { if (request.method() === 'DELETE') deleteRequests++; });
  await remove.click();
  await confirmation.getByText(files[0].name, { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'delete-confirm.png') });
  await confirmation.getByRole('button', { name: '取消' }).click();
  await remove.click();
  await page.keyboard.press('Escape');
  await confirmation.waitFor({ state: 'hidden' });
  assert.equal(deleteRequests, 0);
  await remove.click();
  await page.route('**' + apiPath, route => route.abort('connectionreset'), { times: 1 });
  await confirmation.getByRole('button', { name: '确认删除' }).click();
  await confirmation.getByRole('alert').waitFor();
  const lease = await acquireDirectIngestLease(db, sample.id);
  try {
    const accepted = page.waitForResponse(response => response.url().endsWith(apiPath) && response.request().method() === 'DELETE');
    await confirmation.getByRole('button', { name: '确认删除' }).click();
    assert.equal((await accepted).status(), 202);
    await page.getByText('正在等待《' + files[0].name + '》的解析安全停止。').waitFor();
  } finally { lease.release(); }
  await sampleRow.waitFor({ state: 'detached' });
  await page.getByText('已删除《' + files[0].name + '》。').waitFor();
  await page.locator('#recent-rail').getByText(files[0].name, { exact: true }).waitFor({ state: 'detached' });
  await page.screenshot({ path: join(output, 'delete-result.png') });
  assert.equal(deleteRequests, 2);
  console.log('PASS real browser: member denied, admin confirmation, cancel and Escape send zero requests, network retry, accepted pending deletion and list refresh');
  assert.deepEqual(pageErrors, []);
  console.log('PASS real browser: five files via picker and multi-file drop, four supported types, consent, upload concurrency 2, route navigation, per-file upload and ingest retry, reload recovery, 360px dark status panel');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  releaseUploads?.();
  await browser?.close();
  if (vite !== undefined) await new Promise((done) => vite.httpServer.close(done));
  server.closeAllConnections?.();
  await new Promise((done) => server.close(done));
  await stopWorker();
  db.close();
}
