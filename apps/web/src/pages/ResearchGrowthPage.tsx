import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {ACHIEVEMENT_TYPES,HISTORY_TASK_STATES,type ResearchTaskState,type HistoryAnnotation,type HistoryQuestion,type HistoryEvent,type ResearchHistory,type TaskSubject} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort,toApiError} from '../api.ts';
import './research-growth.css';

const base='/api/v1/research-history';
function Evidence({source}:{source:HistoryEvent}){
  return <details><summary>{source.title} · {source.at.slice(0,10)}</summary>
    <p>{source.detail}</p><small>来源 {source.id}</small>{source.href&&<p>{source.href.startsWith('/api/')||/^https?:/.test(source.href)?<a href={source.href} rel="noreferrer" target="_blank">查看关联成果</a>:<Link to={source.href}>打开原始记录</Link>}</p>}</details>;
}
export default function ResearchGrowthPage(){
  const [params,setParams]=useSearchParams(),[choices,setChoices]=useState<TaskSubject[]>(),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{const ac=new AbortController();apiGet<TaskSubject[]>(base,ac.signal).then(v=>{if(!ac.signal.aborted){setChoices(v);setError('');}}).catch(e=>{if(!isAbort(e)){setChoices(undefined);setError(toApiError(e).message);}});return ()=>ac.abort();},[retry]);
  const group=params.get('group'),owner=params.get('owner');
  const selected=(group||owner)?choices?.find(x=>x.groupId===group&&x.owner===owner):choices?.[0];
  return <section className="research-growth"><div className="page-head"><h1>个人成长档案</h1></div>
    {error&&<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
    {!choices&&!error&&<p role="status">正在读取成员…</p>}
    {choices?.length===0&&<p>暂无可访问的成员档案。</p>}
    {!!choices?.length&&<label>课题组与成员 <select value={selected?choices.indexOf(selected):''} onChange={e=>{const s=choices[Number(e.target.value)];if(s)setParams({group:s.groupId,owner:s.owner});}}>
      {!selected&&<option value="">请选择有权查看的成员</option>}{choices.map((s,i)=><option key={s.groupId+':'+s.owner} value={i}>{s.groupName} · {s.name}</option>)}</select></label>}
    {selected&&<ResearchHistoryPanel key={selected.groupId+':'+selected.owner} subject={selected}/>}</section>;
}
export function ResearchHistoryPanel({subject}:{subject:TaskSubject}){
  const url=base+'/'+encodeURIComponent(subject.groupId)+'/'+encodeURIComponent(subject.owner);
  const [view,setView]=useState<ResearchHistory>(),[error,setError]=useState(''),[note,setNote]=useState(''),[reload,setReload]=useState(0);
  const [from,setFrom]=useState(''),[through,setThrough]=useState(''),[range,setRange]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{const ac=new AbortController();
    setView(undefined);
    apiGet<ResearchHistory>(url+range,ac.signal).then(data=>{if(!ac.signal.aborted){setView(data);setError('');}})
      .catch(e=>{if(!isAbort(e)){setView(undefined);setError(toApiError(e).message);}});
    return ()=>ac.abort();},[url,range,reload]);
  async function save(input:HistoryAnnotation){
    if(lock.current)return;lock.current=true;setBusy(true);setNote('');setError('');
    try{await apiPost(url,input);setNote('本人标注已保存。');setReload(n=>n+1);}
    catch(e){const fail=toApiError(e);setError(fail.message);if(['permission_denied','unauthenticated','not_found'].includes(fail.body.error.code))setView(undefined);}
    finally{lock.current=false;setBusy(false);}
  }
  const sources=new Map(view?.sources.map(s=>[s.id,s]));
  const evidence=(id:string)=>{const s=sources.get(id);return s?<Evidence source={s} key={id}/>:null;};
  return <><form className="growth-filters" onSubmit={e=>{e.preventDefault();if(from&&through&&from>through){setError('结束日期早于开始日期。');return;}
    const q=new URLSearchParams();if(from)q.set('from',new Date(from+'T00:00:00Z').toISOString());
    if(through)q.set('to',new Date(Date.parse(through+'T00:00:00Z')+86400000).toISOString());
    setError('');setRange(q.size?'?'+q.toString():'');}}>
    <label>开始日期（UTC）<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
    <label>结束日期（含当日）<input type="date" value={through} onChange={e=>setThrough(e.target.value)}/></label>
    <button>应用日期范围</button></form>
    {error&&<p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>重新读取档案</button></p>}
    {note&&<p role="status">{note}</p>}{!view&&!error&&<p role="status">正在核对记录及事件…</p>}
    {view&&<><p>统计采用截止前的已存版本及事件，读取时重新核对权限与撤回状态。历史范围仅供阅读。</p>
    <section className="card"><h2>客观指标</h2><div className="growth-metrics">{view.metrics.map(m=><details key={m.label}><summary>{m.label} <strong>{m.denominator?(m.denominator.length?m.numerator.length+' / '+m.denominator.length:'暂无'):m.numerator.length+' '+m.unit}</strong></summary>
      <p>{m.definition}</p>{m.numerator.length>0?<div><h4>计入来源</h4>{m.numerator.map(evidence)}</div>:<p>未计入来源。</p>}
      {m.denominator&&<details><summary>分母来源（{m.denominator.length}）</summary>{m.denominator.map(evidence)}</details>}</details>)}</div></section>
    <section className="card"><h2>月度趋势</h2><p>列出发生事件的 UTC 月份。任务取当月可见窗口截止时的最后状态，成果按当月引用去重。</p>
      {view.trend.length===0?<p>暂无可复算的月份。</p>:view.trend.map(m=><details key={m.month}><summary>{m.month} · 进展 {m.progress.length} 条 · 导师反馈 {m.feedback.length} 条 · 成果链接 {m.artifacts.length} 个</summary>
        {[['周期进展',m.progress],['导师反馈',m.feedback],['成果链接',m.artifacts],['持续问题',m.questions.持续],['已解决问题',m.questions.已解决],...Object.entries(m.states).map(([k,ids])=>[HISTORY_TASK_STATES[k as ResearchTaskState],ids])] .map(([label,refs])=><details key={label as string}><summary>{label}（{(refs as string[]).length}）</summary>{(refs as string[]).map(evidence)}</details>)}</details>)}</section>
    <section className="card"><h2>问题追踪</h2>{view.questions.length===0?<p>本范围内没有可见的问题记录。</p>:view.questions.map(q=><Question key={q.key+':'+q.revision} q={q} choices={view.questions} evidence={evidence(q.source)} edit={view.canEdit&&!busy} save={save}/>)}</section>
    <section className="card"><h2>主动关联的成果</h2>{!view.achievements.length&&<p>暂无成员主动提供的成果链接或材料。</p>}{view.achievements.map(a=><div key={a.url} className="growth-row">
      <a href={a.url} rel="noreferrer" target="_blank">{a.name??a.url}</a><p>本人分类 · {a.type}</p>
      {view.canEdit&&<label>成果类别 <select disabled={busy} value={a.type} onChange={e=>void save({kind:'achievement',url:a.key,revision:a.revision,category:e.target.value as typeof a.type})}>{ACHIEVEMENT_TYPES.map(t=><option key={t}>{t}</option>)}</select></label>}
      <details><summary>来自 {a.sources.length} 条进展</summary>{a.sources.map(evidence)}</details></div>)}</section>
    <section className="card"><h2>科研时间线</h2>{view.timeline.length?view.timeline.map(evidence):<p>该时段暂无可见事件。</p>}</section></>}
  </>;
}
function Question({q,choices,evidence,edit,save}:{q:HistoryQuestion;choices:HistoryQuestion[];evidence:React.ReactNode;edit:boolean;save:(input:HistoryAnnotation)=>Promise<void>}){
  const [track,setTrack]=useState(q.track??q.key),[status,setStatus]=useState(q.status??'持续');
  return <div className="growth-row"><h3>{q.text}</h3><p>{q.status?'本人标记 · '+q.status:'尚未标记处理状态'}</p>{evidence}
    {edit&&<div className="growth-filters"><label>关联问题 <select value={track} onChange={e=>setTrack(e.target.value)}><option value={q.key}>作为独立问题追踪</option>
    {choices.filter(x=>x.key!==q.key&&x.track===x.key).map(x=><option key={x.key} value={x.key}>{x.text}</option>)}</select></label>
    <label>问题状态 <select value={status} onChange={e=>setStatus(e.target.value as '持续'|'已解决')}><option>持续</option><option>已解决</option></select></label>
    <button onClick={()=>void save({kind:'question',key:q.key,revision:q.revision,status,track})}>保存问题标注</button>
    {q.track&&<button onClick={()=>void save({kind:'question',key:q.key,revision:q.revision,status:null})}>撤销标注</button>}</div>}</div>;
}
