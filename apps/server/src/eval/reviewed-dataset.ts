import { createHash } from 'node:crypto';

interface Reference {
  documentId: string;
  contentHash: string;
  page: number | null;
  text: string;
}

export interface ReviewedCase {
  id: string;
  question: string;
  status: string;
  evidence: Reference[];
  review: { answer: number; evidence: number; needsContext?: boolean };
}

/** Only the approved cases actually scored by the replay belong to its dataset identity. */
export function selectReviewedCases(cases: ReviewedCase[]): ReviewedCase[] {
  const approved = cases.filter(c => c.status === 'approved_evidence');
  if (!approved.length || new Set(approved.map(c => c.id)).size !== approved.length) {
    throw Error('无已审核原文用例或题号重复。');
  }
  return approved;
}

/** The caller has validated evidence before scoring. Order and duplicate references don't affect scoring. */
export function reviewedDatasetFingerprint(cases: ReviewedCase[]): string {
  const rows = cases.map(c => {
    const refs = [...new Set(c.evidence.map(e =>
      JSON.stringify([e.documentId, e.contentHash, e.page, e.text])))].sort();
    return JSON.stringify([c.id, c.question, refs]);
  }).sort();
  return createHash('sha256')
    .update(JSON.stringify(['knowpilot-reviewed-dataset-v1', rows]))
    .digest('hex');
}

export function assertComparableBaseline(
  baseline: { snapshot?: unknown; datasetFingerprint?: unknown },
  snapshot: string,
  datasetFingerprint: string,
): void {
  if (baseline.snapshot !== snapshot) throw Error('比较报告的快照不一致');
  if (typeof baseline.datasetFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(baseline.datasetFingerprint)) {
    throw Error('旧基线缺少有效的题集指纹，无法验证可比性。请用原已审核题集重新生成基线。');
  }
  if (baseline.datasetFingerprint !== datasetFingerprint) {
    throw Error('比较报告的已审核题集不同：题号、题目或参考证据已变化，不能直接比较。');
  }
}
