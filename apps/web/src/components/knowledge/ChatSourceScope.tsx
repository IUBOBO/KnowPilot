import { useMemo, useState } from 'react';
import type { KnowledgeSourceSummary } from '@knowpilot/shared';

// ResolveChatSchema and ModelKnowledgePreviewSchema both limit explicit source IDs to 100.
export const MAX_CHAT_SOURCES = 100;
const PAGE_SIZE = 40;

export function ChatSourceScope({ sources, scope, onChange, loading, error, onRetry, missing }: {
  sources: KnowledgeSourceSummary[];
  scope: string[] | null;
  onChange: (ids: string[] | null) => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  missing: Set<string>;
}) {
  const custom = scope !== null;
  return <>
    <label className="kp-check"><input type="radio" name="chat-source-mode" checked={!custom}
      onChange={() => onChange(null)} />全部可访问的正式资料</label>
    <label className="kp-check"><input type="radio" name="chat-source-mode" checked={custom}
      onChange={() => onChange(sources.length <= MAX_CHAT_SOURCES ? sources.map(s => s.id) : [])} />
      自选资料（最多 {MAX_CHAT_SOURCES} 份）</label>
    {loading && <p role="status">正在读取资料列表…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={onRetry}>重新加载资料</button></p>}
    {custom && <SourcePicker sources={sources} scope={scope} onChange={onChange} ready={!loading&&!error} missing={missing}/>}
  </>;
}

export function SourcePicker({sources, scope, onChange, ready = true, missing}: {
  sources: KnowledgeSourceSummary[];
  scope: string[];
  onChange: (ids: string[]) => void;
  ready?: boolean;
  missing: Set<string>;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const selected = new Set(scope);
  const term = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => sources.filter(s => s.title.toLocaleLowerCase().includes(term)), [sources, term]);
  return <>
      <label className="kp-field">筛选资料标题<input type="search" value={query} onChange={e => {
        setQuery(e.target.value); setLimit(PAGE_SIZE);
      }} /></label>
      <fieldset className="source-picker"><legend>已选 {selected.size} / {MAX_CHAT_SOURCES} 份</legend>
        {selected.size > 0 && <button type="button" onClick={() => onChange([])}>清空选择</button>}
        {missing.size > 0 && <p role="status">有 {missing.size} 份所选资料已不可用。
          <button type="button" onClick={() => onChange(scope.filter(id => !missing.has(id)))}>移除不可用资料</button></p>}
        {selected.size > MAX_CHAT_SOURCES && <p role="status">请减少到 {MAX_CHAT_SOURCES} 份以内再提问。</p>}
        {ready && !matches.length && <p>{term ? '没有匹配的资料。' : '暂无可选的正式资料。'}</p>}
        {matches.slice(0, limit).map(s => <label key={s.id}>
          <input type="checkbox" checked={selected.has(s.id)}
            disabled={!selected.has(s.id) && selected.size >= MAX_CHAT_SOURCES}
            onChange={e => onChange(e.target.checked ? [...scope, s.id] : scope.filter(id => id !== s.id))} />
          <span>{s.title}<small>{s.kind === 'faq' ? 'FAQ' : s.kind === 'wiki' ? 'Wiki' : s.kind === 'record' ? '业务记录' : '文档'}</small></span>
        </label>)}
        {matches.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}>显示更多资料</button>}
      </fieldset>
  </>;
}
