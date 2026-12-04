/** Serialization fixture only. Do not import from production or treat this as a Durable store. */
import { FUNDING, PI_FIXTURE_VERSION } from './fixtures.ts';

export const RESEARCH_STATE_FIXTURE = {
  fixtureVersion: PI_FIXTURE_VERSION,
  schemaVersion: 1,
  ownerId: 'user-a', researchThread: 'T1',
  goal: '核对 D1 的两项资助关系',
  documentScope: ['D1'], userConstraints: ['仅当前主题与授权资料'],
  currentObjects: [{ kind: 'paper', id: 'D1', sourceVersion: '1' }],
  claims: [{
    id: 'C1', text: 'D1 列有 SYNTH202601。', status: 'candidate', semanticVerdict: 'supported',
    sources: [{ documentId: 'D1', sourceVersion: '1', page: 1, quote: FUNDING }],
  }],
  queryHistory: [{ query: 'SYNTH202601', scope: ['D1'], corpusVersion: '1', resultIds: ['D1:0'], status: 'completed' }],
  unresolvedQuestions: ['SYNTH202602 的关系待核对', '经费数额没有原文'],
  nextActions: [{ action: '回读 D1 第 1 页的第二项资助', documentId: 'D1', sourceVersion: '1' }],
  budgetLedgerRef: 'logical-task-1',
  history: Array.from({ length: 12 }, (_, i) => ({ question: `合成问题 ${i + 1}`, answer: `合成讨论 ${i + 1}` })),
} as const;
