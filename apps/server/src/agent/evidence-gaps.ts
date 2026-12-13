import type { RagRunState } from '../retrieval/run-state.ts';
import { evidenceRangeKey } from '../retrieval/context-assembler.ts';
import { evidenceTextOf, type EvidencePool } from './evidence.ts';
import { subgoalEvidenceRelevant } from './coverage.ts';
import type { InvestigationPlan } from './planner.ts';

export const NO_NEW_EVIDENCE = '连续两次补读未取得新证据，已停止补读。';

export interface GapRead {
  reason: string;
  goalId?: string;
  tool: string;
  args: Record<string, unknown>;
}

export function evidenceGoals(plan: InvestigationPlan, pool: EvidencePool) {
  const entries = pool.all();
  return plan.subgoals.map(goal => {
    const focus = goal.focus.replace(/^(?:请)?(?:比较|对比|总结|通读|compare\s+|summari[sz]e\s+)\s*/iu, '').trim() || goal.focus;
    const evidenceCount = entries.filter(e =>
      (goal.kind === 'either' || (goal.kind === 'record') === (e.kind === 'record')) &&
      subgoalEvidenceRelevant(focus, evidenceTextOf(e))).length;
    return { ...goal, focus, evidenceCount };
  });
}

/** Use the registered unread range before widening a search. Tool execution revalidates scope. */
export function nextGapRead(state: RagRunState, plan: InvestigationPlan, pool: EvidencePool): GapRead | undefined {
  const retrieve = state.profile === 'rag-v2' ? 'retrieve_evidence' : 'retrieve';
  if (state.pendingSearch) return { reason: '尚有已授权资料未检索', tool: retrieve, args: { ...state.pendingSearch } };
  if (plan.route !== 'multi_source' && !['document_summary', 'exhaustive', 'comparison'].includes(state.intent)) return;
  const entries = pool.all();
  for (const r of state.snapshot().requirements ?? []) {
    if (r.scope === 'document' && !state.allowFullDocument) continue;
    const unread = r.ranges.find(range => !state.budget.covers(evidenceRangeKey(r.source, r.parseId, range.nodeId), range));
    if (!unread) continue;
    const anchor = entries.find(e => e.kind === 'knowledge' && e.source.sourceId === r.source.sourceId);
    if (anchor) {
      const whole = r.scope === 'document';
      return { reason: '未读资料范围 ' + unread.nodeId, tool: whole ? 'read_document' : 'read_section',
        args: { evidence_id: anchor.id, ...(whole || r.parseId === 'fields' ? {} : { section_id: unread.nodeId }) } };
    }
  }
  const missing = evidenceGoals(plan, pool).filter(goal => goal.required && goal.kind !== 'record' && !goal.evidenceCount);
  const last = missing.findIndex(goal => goal.id === state.lastGap);
  const target = missing[(last + 1) % (missing.length || 1)];
  if (target) return { reason: target.question, goalId: target.id, tool: retrieve,
    args: { query: target.focus.slice(0, 2000), ...(target.id === state.lastGap ? { mode: 'keyword' } : {}) } };
  if (state.intent === 'comparison' && new Set(entries.flatMap(e => e.kind === 'knowledge' ? [e.source.sourceId] : e.kind === 'document' ? [e.documentId] : [])).size < 2) {
    return { reason: '尚未读取至少两份比较资料', tool: retrieve, args: { query: plan.question.slice(0, 2000) } };
  }
}
