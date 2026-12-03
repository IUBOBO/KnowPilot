import assert from 'node:assert/strict';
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
