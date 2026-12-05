import { SearchChoice } from './SearchChoice.tsx';
import { useEffect, useState } from 'react';
import type { ListPeopleResponse, Person } from '@knowpilot/shared';
import { apiGet, isAbort } from '../api.ts';

/** 先显示常用人员，输入姓名或学号后从服务端检索全部主档。 */
export function PersonPicker({
  name, people, initialId, initialName, onSelect, label = '关联人员（可留空）',
}: {
  name: string;
  label?: string;
  people: readonly Person[];
  initialId: string;
  initialName: string | null;
  onSelect?: (person: Person | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly Person[]>(people);
  const [selectedId, setSelectedId] = useState(initialId);
  const [selected, setSelected] = useState<Person | null>(people.find((p) => p.id === initialId) ?? null);
  const [searchError, setSearchError] = useState(false);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (query.trim() === '') {
      setResults(people);
      setSearchError(false); setPending(false);
      return;
    }
    const ac = new AbortController();
    setPending(true); setSearchError(false); setResults([]);
    const timer = window.setTimeout(() => {
      void apiGet<ListPeopleResponse>(`/api/v1/people?q=${encodeURIComponent(query.trim())}&limit=200`, ac.signal)
        .then((res) => { if (!ac.signal.aborted) { setResults(res.items); setSearchError(false); setPending(false); } })
        .catch((err) => { if (!ac.signal.aborted && !isAbort(err)) { setResults([]); setSearchError(true); setPending(false); } });
    }, 250);
    return () => { window.clearTimeout(timer); ac.abort(); };
  }, [query, people, attempt]);

  const describe = (person: Person) => {
    if (person.studentNoVisible && person.studentNo) return person.name + '（' + person.studentNo + '）';
    const group = person.groupId;
    const others = results.filter(p => p.id !== person.id && p.name === person.name);
    if (group && others.every(p => p.groupId !== group)) return person.name + '（' + group + '）';
    // Legacy record IDs may share a prefix. Keep that short form only when it distinguishes the choices.
    const prefix = person.id.slice(0,8);
    const recordId = others.some(p => p.id.startsWith(prefix)) ? person.id : prefix;
    return person.name + '（' + (group ? group + ' · ' : '') + '档案 ' + recordId + '）';
  };
  const shown = selected ?? results.find(p=>p.id===selectedId);
  return (
    <div className="person-picker" style={{ flex: '1 1 220px' }}>
      <SearchChoice label={label} placeholder="输入姓名或学号查找" name={name}
        query={query} onQuery={setQuery} value={selectedId}
        selectedLabel={selectedId ? (shown ? describe(shown) : initialName ?? '已关联人员') : ''}
        options={[{value:'',label:'不关联'},...results.map(p=>({value:p.id,label:describe(p)}))]}
        onSelect={id=>{ const person=results.find(p=>p.id===id) ?? null; setSelectedId(id); setSelected(person); onSelect?.(person); }}>
      {pending && <small role="status">正在搜索人员…</small>}
      {query && !pending && !results.length && !searchError && <small role="status">没有匹配的人员</small>}
      {searchError && <p className="dim" role="status">人员搜索暂不可用。<button type="button" className="link-btn"
        onMouseDown={e=>e.preventDefault()} onClick={()=>setAttempt(n=>n+1)}>重试搜索</button></p>}
      </SearchChoice>
    </div>
  );
}
