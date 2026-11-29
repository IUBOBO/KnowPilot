import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import type {AdvicePreview,AdviceResult,TaskSubject,ListDocumentsResponse} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort,toApiError} from '../api.ts';
import {useAuth} from '../auth.tsx';
const base='/api/v1/research-advice';
export default function ResearchAdvicePage(){
  const [params,setParams]=useSearchParams(),[subjects,setSubjects]=useState<TaskSubject[]>(),[error,setError]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{const ac=new AbortController();apiGet<TaskSubject[]>(base,ac.signal).then(setSubjects).catch(e=>{if(!isAbort(e))setError(toApiError(e).message);});return ()=>ac.abort();},[reload]);
  const s=params.get('owner')?subjects?.find(s=>s.groupId===params.get('group')&&s.owner===params.get('owner')):subjects?.[0];
  return <main><h1>科研优化建议</h1>{error&&<p role="alert">{error} <button onClick={()=>{setError('');setReload(n=>n+1);}}>重试</button></p>}
    {!subjects&&!error&&<p>正在加载可访问成员…</p>}{subjects&&<label>课题组与成员 <select value={s?subjects.indexOf(s):''} onChange={e=>{const x=subjects[Number(e.target.value)];if(x)setParams({group:x.groupId,owner:x.owner});}}>
      {!s&&<option value="">暂无可访问成员</option>}{subjects.map((x,i)=><option key={x.groupId+x.owner} value={i}>{x.groupName} · {x.name}</option>)}</select></label>}
    {s&&<Advice key={s.groupId+s.owner} s={s}/>}</main>;
}
function Advice({s}:{s:TaskSubject}){
  const {user}=useAuth(),mine=user?.id===s.owner&&s.active,url=base+'/'+encodeURIComponent(s.groupId)+'/'+encodeURIComponent(s.owner);
  const [data,setData]=useState<AdviceResult[]>(),[docs,setDocs]=useState<ListDocumentsResponse['items']>([]),[ids,setIds]=useState<string[]>([]);
  useEffect(()=>{if(data&&location.hash.startsWith('#advice-'))document.getElementById(location.hash.slice(1))?.scrollIntoView();},[data]);
  const [q,setQ]=useState(''),[cut,setCut]=useState(''),[p,setP]=useState<AdvicePreview>(),[consent,setConsent]=useState(false);
  const [err,setErr]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0),lock=useRef(false);
  useEffect(()=>{const ac=new AbortController();
    apiGet<AdviceResult[]>(url,ac.signal).then(setData).catch(e=>{if(!isAbort(e)){setData(undefined);setErr(toApiError(e).message);}});
    if(mine)apiGet<ListDocumentsResponse>('/api/v1/documents?limit=500',ac.signal).then(r=>setDocs(r.items.filter(x=>x.status==='ready'))).catch(e=>{if(!isAbort(e))setErr(toApiError(e).message);});
    return ()=>ac.abort();},[url,mine,reload]);
  function invalidate(){setP(undefined);setConsent(false);}
  async function work(fn:()=>Promise<void>){
    if(lock.current)return;lock.current=true;setBusy(true);setErr('');
    try{await fn();}catch(e){const fail=toApiError(e);setErr(fail.message);invalidate();if(['not_found','permission_denied','unauthenticated'].includes(fail.body.error.code))setData(undefined);}
    finally{lock.current=false;setBusy(false);}
  }
  return <>{err&&<p role="alert">{err} <button onClick={()=>{setErr('');setReload(n=>n+1);}}>重新读取</button></p>}
    {mine&&<section className="card"><h2>分析范围</h2><fieldset disabled={busy}>
      <label>研究问题<textarea maxLength={300} value={q} onChange={e=>{setQ(e.target.value);invalidate();}}/></label>
      <label>历史截止时间（本地时间，留空为预览时刻）<input type="datetime-local" value={cut} onChange={e=>{setCut(e.target.value);invalidate();}}/></label>
      <details><summary>可选当前知识库资料（已选 {ids.length}/8）</summary>{docs.map(d=><label key={d.id}><input type="checkbox" checked={ids.includes(d.id)} disabled={!ids.includes(d.id)&&ids.length>=8}
        onChange={e=>{setIds(e.target.checked?[...ids,d.id]:ids.filter(id=>id!==d.id));invalidate();}}/>{d.title}</label>)}</details>
      <p>截止时间适用于个人科研历史。所选文献使用预览时可见的索引版本。</p>
      <button disabled={!q.trim()} onClick={()=>void work(async()=>{invalidate();setP(await apiPost(url+'/preview',{question:q,cutoff:(cut?new Date(cut):new Date()).toISOString(),documents:ids}));})}>预览发送范围</button></fieldset>
      {p&&<><h3>本次将发送的摘录</h3><p>问题 · {p.input.question} ｜ 截止 {p.input.cutoff}</p>
        {p.sources.map(s=><details key={s.id}><summary>{s.id} · {s.title}</summary><blockquote>{s.text}</blockquote></details>)}
        {!p.sources.some(s=>s.kind==='history')&&<p>没有可用的个人历史。</p>}{!p.sources.some(s=>s.kind==='literature')&&<p>本次没有可引用的文献摘录。</p>}
        {p.overBudget?<p role="alert">本次材料超过发送预算，请减少所选资料或选用较早的历史截止时间后重新预览。</p>:!p.available?<p>模型未配置，可以查看本地材料。</p>:<label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>我有权将上述科研材料发送到 {p.destination} 的 {p.model}，同意仅本次分析。</label>}
        <button disabled={p.overBudget||!consent||busy||!p.sources.some(s=>s.kind==='history')} onClick={()=>void work(async()=>{setData(await apiPost(url+'/generate',{...p.input,digest:p.digest,model:p.model,destination:p.destination,consent}));invalidate();})}>生成建议</button></>}
    </section>}
    {busy&&<p role="status">正在处理…</p>}{!data&&!err&&<p>正在读取建议…</p>}{data?.length===0&&<p>暂无可见建议。</p>}
    {data?.map(a=><section className="card" key={a.id} id={'advice-'+a.id}><h2>{a.question}</h2><p>{a.state} · {a.shared?'已共享给授权导师':'私人建议'} · 截止 {a.cutoff}</p>
      {a.items.map((i,index)=><article key={index}><p>AI 生成 · 待核对</p><h3>{i.kind} · {i.proposal}</h3><p>{i.basis} · 验证方法 · {i.verify}</p>
      {i.citations.map((c,n)=>{const src=a.sources.find(s=>s.id===c.id)!;return <details key={n}><summary>{src.kind==='history'?'历史依据':'相关文献'} · {src.title}</summary><p>来源原文摘录</p><blockquote>{c.excerpt}</blockquote><small>来源标识 · {src.originalId}</small>
        <p>摘录已匹配；结论是否得到支持需人工核对。</p>{src.href&&<a href={src.href}>查看来源</a>}</details>;})}</article>)}
      {mine&&<fieldset disabled={busy}><legend>本人标记</legend>{a.items.length>0&&['已采纳','已忽略','待核对'].filter(x=>x!==a.state).map(state=><button key={state} onClick={()=>void work(async()=>setData(await apiPost(url+'/'+a.id+'/decision',{state})))}>{state==='已采纳'?'采纳建议':state==='已忽略'?'忽略建议':'恢复待核对'}</button>)}
      <button onClick={()=>void work(async()=>setData(await apiPost(url+'/'+a.id+'/decision',{shared:!a.shared})))}>{a.shared?'停止共享':'共享给授权导师'}</button></fieldset>}</section>)}</>;
}
