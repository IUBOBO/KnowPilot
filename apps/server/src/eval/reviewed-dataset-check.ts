import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertComparableBaseline, reviewedDatasetFingerprint, selectReviewedCases, type ReviewedCase,
} from './reviewed-dataset.ts';

const first = { documentId: 'synthetic-a', contentHash: 'v1', page: 1, text: '合成文档中的第一条参考证据。' };
const second = { documentId: 'synthetic-b', contentHash: 'v2', page: null, text: '独立验证用的第二条参考证据。' };
const a: ReviewedCase = {
  id: 'a', question: '如何校准仪器？', status: 'approved_evidence',
  review: { answer: 0, evidence: 0 }, evidence: [first, second],
};
const b: ReviewedCase = { ...a, id: 'b', question: '仪器性能如何验证？' };
const fingerprint = (cases: ReviewedCase[]) => reviewedDatasetFingerprint(selectReviewedCases(cases));
const original = fingerprint([a, b]);
const baseline = { snapshot: 'synthetic-snapshot', datasetFingerprint: original };
const compare = (cases: ReviewedCase[]) =>
  assertComparableBaseline(baseline, baseline.snapshot, fingerprint(cases));

assert.doesNotThrow(() => compare([b, { ...a, evidence: [second, first, first] }]));
assert.doesNotThrow(() => compare([a, b, { ...a, id: 'draft', status: 'pending' }]));
for (const changed of [
  [a],
  [a, { ...b, id: 'replacement' }],
  [a, { ...b, question: '换了问法还能比较吗？' }],
  [a, { ...b, evidence: [{ ...first, text: '换了参考证据的原文。' }, second] }],
  [a, { ...b, evidence: [{ ...first, page: 3 }, second] }],
  [a, { ...b, evidence: [{ ...first, contentHash: 'v3' }, second] }],
  [a, { ...b, evidence: [{ ...first, documentId: 'c' }, second] }],
]) assert.throws(() => compare(changed), /已审核题集不同/);
assert.throws(() => compare([a, a]), /题号重复/);
assert.throws(() => assertComparableBaseline(baseline, 'another-snapshot', original), /快照不一致/);
assert.throws(() => assertComparableBaseline({ snapshot: baseline.snapshot }, baseline.snapshot, original), /旧基线缺少/);
console.log('PASS reviewed dataset guard: stable ordering, coverage, changed question/reference, legacy and corpus mismatch');

// The CLI must reject incomparable inputs before opening a database or loading a model.
const root = mkdtempSync(join(tmpdir(), 'knowpilot-reviewed-guard-'));
const casesPath = join(root, 'cases.json');
const baselinePath = join(root, 'baseline.json');
const reportPath = join(root, 'report.json');
try {
  const snapshot = 'a'.repeat(64);
  const comparable = { snapshot, datasetFingerprint: original };
  const run = (cases: ReviewedCase[], previous: object, expected: RegExp) => {
    writeFileSync(casesPath, JSON.stringify({ kind: 'knowpilot-human-reviewed-rag-cases', snapshot, cases }));
    writeFileSync(baselinePath, JSON.stringify(previous));
    const result = spawnSync(process.execPath, [
      '--import', 'tsx', fileURLToPath(new URL('./reviewed-retrieval.ts', import.meta.url)),
      '--cases', casesPath, '--baseline', baselinePath, '--report', reportPath,
    ], { encoding: 'utf8', env: { ...process.env, DB_PATH: join(root, 'missing', 'db.sqlite') } });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, expected);
    assert.equal(existsSync(reportPath), false, 'rejected comparisons must not publish a report');
  };
  run([a, { ...b, question: '另一个待评测问题？' }], comparable, /已审核题集不同/);
  run([a, b], { snapshot }, /旧基线缺少/);
  run([a, b], { ...comparable, snapshot: 'b'.repeat(64) }, /快照不一致/);
  run([{ ...a, status: 'pending' }], comparable, /无已审核原文用例/);
  run([a, a], comparable, /题号重复/);
  // Comparable input passes the guard and reaches the deliberately absent read-only DB.
  run([b, { ...a, evidence: [second, first, first] }], comparable, /unable to open database file/);
  console.log('PASS reviewed dataset CLI: 6 boundary cases without database access or model calls');
} finally {
  for (const path of [casesPath, baselinePath, reportPath]) rmSync(path, { force: true });
  rmdirSync(root);
}
