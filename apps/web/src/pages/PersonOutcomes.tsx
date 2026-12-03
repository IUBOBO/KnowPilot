import { useEffect,useState } from 'react';
import { Link } from 'react-router-dom';
import type { Person, PersonOutcome } from '@knowpilot/shared';
import { apiGet, isAbort, toApiError } from '../api.ts';
import { Modal } from '../components/Modal.tsx';
const kinds = {submission:'论文投稿',patent:'专利',thesis:'大论文'};
const routes = {submission:'/submissions',patent:'/patents',thesis:'/theses'};
export function PersonOutcomes({person,close}: {person:Person; close:()=>void}) {
  const [items,setItems] = useState<PersonOutcome[] | null>(null);
  const [error,setError] = useState(''), [attempt,retry] = useState(0);
  const [kind,setKind] = useState(''), [year,setYear] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    setError('');
    void apiGet<{items:PersonOutcome[]}>('/api/v1/people/'+encodeURIComponent(person.id)+'/outcomes',ac.signal)
      .then(r => { if (!ac.signal.aborted) setItems(r.items); })
      .catch(e => { if (!isAbort(e) && !ac.signal.aborted) setError(toApiError(e).message); });
    return () => ac.abort();
  },[person.id,attempt]);
  const visible = (items ?? []).filter(r => (!kind || kind === r.kind) && (!year || year === (r.year ?? '未记载')));
  const linked = visible.filter(r=>r.confirmed), candidates=visible.filter(r=>!r.confirmed);
  function list(rows:PersonOutcome[]) { return <ul>{rows.map(r=><li key={r.kind+r.id} style={{overflowWrap:'anywhere',marginBottom:12}}>
    <Link to={routes[r.kind]+'?'+new URLSearchParams({focus:r.id,q:r.title}).toString()}>{r.title}</Link>
    <div className="dim">{kinds[r.kind]} · {r.role} · {r.year ?? '年份未记载'}{r.kind === 'thesis' ? '（登记）' : ''} · {r.status}</div>
  </li>)}</ul>; }
  return <Modal open title={person.name+' · 成果档案'} onClose={close} wide
    footer={<button type="button" className="btn-outline" onClick={close}>关闭</button>}>
    {error ? <p role="alert">{error} <button onClick={()=>retry(attempt+1)}>重试</button></p> : items === null ? <p role="status">正在读取成果…</p> : <>
      <div className="form-row"><label className="field"><span>成果类型</span><select value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="">全部类型</option>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field"><span>年份</span><select value={year} onChange={e=>setYear(e.target.value)}>
        <option value="">全部年份</option>{Array.from(new Set(items.map(r=>r.year ?? '未记载'))).map(y=><option key={y}>{y}</option>)}</select></label>
      </div><h3>已关联成果（{linked.length}）</h3>{linked.length ? list(linked) : <p className="dim">当前范围内没有已关联成果。</p>}
      {candidates.length > 0 && <details><summary>仅姓名匹配，待核对（{candidates.length}）</summary>
        <p className="dim">这些记录尚未绑定人员，不计入成果总数。</p>{list(candidates)}</details>}
    </>}
  </Modal>;
}
