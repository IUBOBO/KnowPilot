import { useEffect, useState } from 'react';
import type { ListJournalsResponse } from '@knowpilot/shared';
import { apiGet, isAbort } from '../api.ts';
import { SearchChoice, type Choice } from './SearchChoice.tsx';

/** A submission can name a new journal or select a canonical name from the catalogue. */
export function JournalNameField({label, placeholder, initialName = '', recent}: {
  label: string; placeholder: string; initialName?: string; recent: readonly string[];
}) {
  const [value, setValue] = useState(initialName);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Choice[]>([]);
  const [state, setState] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle');

  useEffect(() => {
    const term = query.trim();
    if (!term) return;
    const ac = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiGet<ListJournalsResponse>('/api/v1/journals?q=' + encodeURIComponent(term) + '&limit=20', ac.signal);
        if (ac.signal.aborted) return;
        setMatches(res.items.map(journal => ({
          value: journal.name,
          label: journal.abbr ? journal.name + '（' + journal.abbr + '）' : journal.name,
        })));
        setState('done');
      } catch (err) {
        if (!ac.signal.aborted && !isAbort(err)) setState('failed');
      }
    }, 200);
    return () => { window.clearTimeout(timer); ac.abort(); };
  }, [query]);

  function edit(text: string) {
    setValue(text);
    setQuery(text);
    setMatches([]);
    setState(text.trim() ? 'pending' : 'idle');
  }

  return <div className="person-picker" style={{flex:'1 1 220px'}}>
    <SearchChoice name="journalName" freeText label={label} placeholder={placeholder}
      value={value} selectedLabel={value} query={query} onQuery={edit}
      options={query.trim() ? matches : recent.slice(0,20).map(name=>({value:name,label:name}))}
      onSelect={name=>{ setValue(name); setQuery(''); setState('idle'); }}>
      {state === 'pending' && <small role="status">正在搜索期刊…</small>}
      {state === 'done' && !matches.length && <small role="status">未找到匹配期刊，可按输入刊名登记。</small>}
      {state === 'failed' && <small role="status">期刊检索暂不可用，仍可按输入刊名登记。</small>}
    </SearchChoice>
  </div>;
}
