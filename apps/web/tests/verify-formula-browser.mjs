import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const runner = process.env.KP_UI_PLAYWRIGHT;
assert(runner, 'Set KP_UI_PLAYWRIGHT to the installed Playwright index.mjs path');
const { chromium } = await import(pathToFileURL(resolve(runner)).href);
const output = resolve(process.env.KP_UI_ARTIFACTS ?? resolve(root, '../../tmp/formula-check'));
await mkdir(output, { recursive: true });
const server = await createServer({ root, server: { host: '127.0.0.1', port: 4391, strictPort: true } });

const origin = 'http://127.0.0.1:4391';
const date = '2026-11-25T00:00:00Z';
const user = { id: 'formula-user', username: 'formula-user', displayName: '合成用户', role: 'admin', groupId: null };
const question = '这些合成公式怎样表示？';
const block = String.raw`补充公式 $e^{i\pi}+1=0$，由合成资料支持。[E1]`;
const body = [
  '## 合成公式',
  String.raw`普通段落 \(y=\frac{\sqrt{x_1}}{x_2^2}\)，见公式 \eqref{eq:energy}。[E1]`,
  String.raw`\begin{equation}`,
  String.raw`E=\frac{mv^2}{2}\tag{11}\label{eq:energy}`,
  String.raw`\end{equation}`,
  '',
  String.raw`$$\tag{12}$$`,
  '',
  String.raw`\[\int_0^1 x^2\,dx=\frac13\] [E1]`,
  '',
  String.raw`[ \sqrt{16}=4 ]`,
  '',
  String.raw`\begin{align}`,
  String.raw`a &= b+c\tag{13}\label{eq:a}\\`,
  String.raw`d &= e-f\tag{14}\label{eq:d}`,
  String.raw`\end{align}`,
  String.raw`复核两行编号 \ref{eq:a} 和 \eqref{eq:d}，未知 \eqref{eq:unknown} 保留。`,
  '',
  String.raw`$$\begin{aligned} s &= \sum_{i=1}^n i \\ &= n(n+1)/2 \end{aligned}$$`,
  '',
  String.raw`\begin{cases}x^2&x\ge0\\-x&x<0\end{cases}`,
  '',
  String.raw`\begin{pmatrix}1 & 0 \\ 0 & 1\end{pmatrix}`,
  '',
  String.raw`- 列表 $a_2+b^3$，保留 **原有加粗**。`,
  '',
  '| 名称 | 公式 |',
  '| --- | --- |',
  '| 绝对值 | $|x|$ [E1] |',
  '| $23 | 美元（$） |',
  '| $45 | 美元 [E1] |',
  '| 管道 | `a\\|b` |',
  '',
  '面积 m^2，权重 x_i^2，精度 10^−12。CO<sub>2</sub>，Fe<sup>3+</sup>。',
  '文件 v_2.csv、变量 sample_id、代码 `x_i^2` 以及 HTML <sup title="原文">3</sup> 保持原样。',
  '',
  '指标 | 值',
  ':--- | ---:',
  '方差 | σ_{i}^2 [E1]',
  '',
  '```math',
  'a_{ij}^{2} = b_{ij}',
  '```',
  '',
  String.raw`无效公式 $\badcommand{x}$ 之后的文本。外链命令 $\href{https://example.invalid/}{x}$ 原样显示。`,
  '',
  '```tex',
  String.raw`\begin{equation}not_a_math_preview\end{equation}`,
  '```',
  '',
  '$$' + 'x_1+x_2+'.repeat(80) + 'x_3$$',
].join('\n');
const citation = {
  id: 'E1', sourceType: 'document', documentId: 'formula-doc', documentTitle: '合成公式来源',
  material: 'paper', page: 2, sectionPath: ['合成材料'], chunkId: 'formula-chunk', score: 1,
  sourceVersion: '1', excerpt: block, quote: block, originalChars: block.length,
};
const response = {
  runId: 'formula-run', question, delivery: { status: 'verified', stopReason: 'completed', evidenceCount: 1, contextChars: 40,
    verifiedClaimIds: [], unverifiedClaimIds: [] },
  answer: { answer: body, citations: [citation], warnings: [], evidenceGaps: [], limits: [], confidenceNotes: [], conflicts: [],
    verification: { status: 'not_checked', counts: { supported: 0, contradicted: 0, insufficient: 0, review_required: 0 }, claims: [] },
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    rounds: 1, durationMs: 20, blocks: { version: 1, items: [{ kind: 'markdown', text: block, evidenceIds: ['E1'] }] } },
};
const note = { id: 'formula-note', title: '合成公式笔记', revision: 1, createdAt: date, updatedAt: date, tags: [],
  body: String.raw`笔记行内 $x_1^2$。` + '\n\n' + String.raw`\[y=\sqrt{x}\tag{11}\]` +
    '\n\n$$' + 'x+y+'.repeat(72) + 'z$$', runs: [] };

let browser;
try {
  await server.listen();
  const executablePath = process.env.KP_UI_BROWSER;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport: { width: 1200, height: 980 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(({ user, question, response }) => {
    localStorage.setItem('knowpilot.theme.v1', 'light');
    sessionStorage.setItem('knowpilot.ask.tab.v1', JSON.stringify({ scope: user.id + ':' + user.role, turns: [{ question, response }] }));
  }, { user, question, response });
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/v1/auth/me': return route.fulfill({ json: { user, permissions: [] } });
      case '/api/v2/index-jobs': return route.fulfill({ json: { jobs: [] } });
      case '/api/v2/knowledge-jobs': return route.fulfill({ json: { activeCount: 0 } });
      case '/api/v1/research-notes': return route.fulfill({ json: { items: [note], nextOffset: null } });
      case '/api/v1/research-notes/formula-note': return route.fulfill({ json: note });
      default: return route.fulfill({ json: { items: [], hasMore: false } });
    }
  });

  await page.goto(origin + '/ask');
  const answer = page.getByRole('article', { name: '回答' });
  await answer.getByRole('heading', { name: '合成公式' }).waitFor();
  await answer.locator('math').first().waitFor({ state: 'attached' });
  await answer.screenshot({ path: resolve(output, 'ask-light.png') });
  await page.setViewportSize({ width: 360, height: 820 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await answer.screenshot({ path: resolve(output, 'ask-dark-360.png') });

  const expectFixed = async () => {
    const formula = answer.getByRole('link', { name: '公式（11）' });
    await formula.waitFor({ timeout: 2500 });
    const id = (await formula.getAttribute('href')).slice(1);
    const target = page.locator('[id="' + id + '"]');
    await target.locator('.katex-html').waitFor({ timeout: 3000 });
    await target.locator('math mfrac').waitFor({ state: 'attached', timeout: 3000 });
    assert.match(await target.locator('.katex-html').textContent(), /11/u);
    const copied = await target.evaluate(async (element) => {
      const { selectedNoteText } = await import('/src/pages/notes/note-citations.ts');
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const source = selectedNoteText(selection);
      selection.removeAllRanges();
      return source;
    });
    assert.match(copied, /E=\\frac\{mv\^2\}\{2\}\\tag\{11\}\\label\{eq:energy\}/u);
    await formula.press('Enter');
    assert.equal(new URL(page.url()).hash, '#' + id);
    for (const title of ['公式13', '公式（14）']) await answer.getByRole('link', { name: title, exact: true }).waitFor();
    assert.match(await answer.textContent(), /\\eqref\{eq:unknown\}/u);

    const markup = await answer.locator('math annotation').allTextContents();
    for (const snippet of ['\\sqrt{x_1}', '\\sqrt{16}', '\\int_0^1', '\\begin{align', '\\begin{aligned}', '\\begin{cases}', '\\begin{pmatrix}']) {
      assert(markup.some((source) => source.includes(snippet)), snippet);
    }
    assert(markup.every((source) => !source.includes('not_a_math_preview')));
    await answer.getByRole('listitem').filter({ hasText: '保留' }).locator('math').waitFor({ state: 'attached' });
    await answer.getByRole('table').first().locator('math').waitFor({ state: 'attached' });
    const variance = answer.getByRole('row').filter({ hasText: '方差' });
    await variance.locator('math msubsup').waitFor({ state: 'attached' });
    assert.equal(await answer.locator('sub[data-answer-formula]').textContent(), '2');
    assert.equal(await answer.locator('sup[data-answer-formula]').textContent(), '3+');
    assert.equal(await answer.locator('sup[title]').count(), 0);
    await answer.locator('[data-answer-formula="x_i^2"] math msubsup').waitFor({ state: 'attached' });
    assert.match(await answer.locator('[data-answer-formula="10^−12"] annotation').textContent(), /\^\{-12\}/u);
    assert(markup.some((source) => source.includes('a_{ij}^{2} = b_{ij}')));
    assert.match(await answer.textContent(), /v_2\.csv、变量 sample_id/u);
    assert.equal(await answer.locator('code').filter({ hasText: /^x_i\^2$/u }).count(), 1);
    const currencyRow = answer.getByRole('row').filter({ hasText: '$23' });
    assert.deepEqual(await currencyRow.getByRole('cell').allTextContents(), ['$23', '美元（$）']);
    assert.equal(await currencyRow.locator('math').count(), 0);
    assert.equal(await answer.getByRole('row').filter({ hasText: '$45' }).locator('math').count(), 0);
    assert.equal(await answer.getByRole('cell', { name: 'a|b', exact: true }).count(), 1);
    const dynamic = answer.locator('section').filter({ has: page.getByRole('heading', { name: '补充说明' }) });
    await dynamic.locator('math').waitFor({ state: 'attached', timeout: 3000 });

    assert.match(await answer.textContent(), /\\badcommand\{x\}/u);
    assert.match(await answer.textContent(), /\\href\{https:\/\/example\.invalid\/\}\{x\}/u);
    assert.equal(await answer.locator('a[href*="example.invalid"]').count(), 0);
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => [...document.fonts].some((font) => font.family === 'KaTeX_Main' && font.status === 'loaded')));
    await answer.getByText('公式主体缺失，请核对原文。', { exact: true }).waitFor();
    const displays = answer.getByRole('region', { name: '回答公式', exact: true });
    assert(await displays.last().evaluate((element) => element.scrollWidth > element.clientWidth));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.equal(await answer.getByRole('link', { name: '来源 1：合成公式来源' }).first().getAttribute('href'), '/chunk/formula-chunk');
  };

  if (process.env.KP_FORMULA_BASELINE === '1') {
    await assert.rejects(expectFixed, /公式（11）/u);
    console.log('Baseline reproduces missing numbered formula rendering and missing equation links.');
  } else {
    await expectFixed();
  }

  await page.goto(origin + '/knowledge/notes?note=formula-note');
  const editor = page.getByRole('region', { name: '编辑笔记' });
  const field = editor.getByRole('textbox', { name: '正文' });
  await field.waitFor();
  assert.equal(await field.inputValue(), note.body);
  if (process.env.KP_FORMULA_BASELINE !== '1') {
    await editor.getByText('预览正文', { exact: true }).click();
    await editor.locator('math').last().waitFor({ state: 'attached' });
    assert.equal(await editor.locator('.katex-html').count(), 3);
    const longNoteFormula = editor.getByRole('region', { name: '回答公式' }).last();
    assert(await longNoteFormula.evaluate((element) =>
      getComputedStyle(element).overflowX === 'auto' && element.scrollWidth > element.clientWidth));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.equal(await field.inputValue(), note.body);
  }
  await editor.screenshot({ path: resolve(output, 'notes-360.png') });
  assert.deepEqual(errors, []);
  console.log(process.env.KP_FORMULA_BASELINE === '1' ? 'Baseline screenshots saved.'
    : 'PASS: answer, structured blocks, equation references, fallback, scrolling and research note source.');
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
