import type { KnowledgeSourceSummary, ListKnowledgeSourcesResponse } from '@knowpilot/shared';
import { apiGet } from '../../api.ts';

export async function listKnowledgeSources(signal: AbortSignal, state?: 'published') {
  const sources = new Map<string, KnowledgeSourceSummary>();
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams({ limit: '500' });
    if (offset) params.set('offset', String(offset));
    if (state) params.set('state', state);
    const page = await apiGet<ListKnowledgeSourcesResponse>('/api/v2/sources?' + params, signal);
    signal.throwIfAborted();
    for (const source of page.sources) sources.set(source.id, source);
    offset += page.sources.length;
    if (offset >= (page.total ?? offset)) return [...sources.values()];
    if (!page.sources.length) throw new Error('资料列表已变化，请重新加载。');
  }
}
