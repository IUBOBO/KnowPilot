import { useEffect,useRef,useState } from 'react';
import {useSearchParams} from 'react-router-dom';
import {useAuth} from '../auth.tsx';
import { apiGet,apiPost,apiPostForm,isAbort,toApiError } from '../api.ts';
import type { ResearchProgressEntry,ResearchProgressOption,ResearchProgressView } from '@knowpilot/shared';
import './progress.css';

const taskStates={open:'待开始',in_progress:'进行中',blocked:'阻塞',reported:'学生已报告完成',accepted:'导师已验收',cancelled:'已取消'};
const base='/api/v1/research-progress';
const materialState={queued:'等待解析',processing:'正在解析',ready:'可读取',failed:'解析失败'};
type Consent={model:string;destination:string;sourceVersion:string;revision:number;available:boolean;sources:string[]};
export default function MyProgressPage(){
  const [params]=useSearchParams();const {user}=useAuth();
  const series=params.get('series'),requested=params.get('sequence'),owner=params.get('owner')??user?.id;
  const [options,setOptions]=useState<ResearchProgressOption[]>();
  const [index,setIndex]=useState(0),[seq,setSeq]=useState<number>();
  const [error,setError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{const a=new AbortController();apiGet<ResearchProgressOption[]>(base,a.signal).then(list=>{if(a.signal.aborted)return;const at=series?list.findIndex(o=>o.id===series&&o.ownerId===owner):0;
    setOptions(list);setIndex(at);setSeq(undefined);
    if(series&&at<0){setError('指定系列不存在或无法查看。');return;}
    if(requested!==null){const n=Number(requested),o=list[at];if(!/^\d{1,6}$/.test(requested)||!o||((!o.cycle||n>o.cycle.sequence)&&!o.history.includes(n))){setIndex(-1);setError('此周期没有可查看的进展。');return;}setSeq(n);}setError('');}).catch(e=>{if(!isAbort(e))setError(toApiError(e).message);});return()=>a.abort();},[retry,series,requested,owner]);
  const choice=options?.[index],current=choice?.cycle?.sequence,selected=seq??current??choice?.history[0];
  return <section className="research-progress"><h1>周期科研进展</h1>{error&&<p role="alert">{error} <button onClick={()=>{setError('');setRetry(retry+1);}}>重试</button></p>}
    {!options&&!error&&<p>正在读取组会周期…</p>}{options?.length===0&&<p>暂无可查看的组会系列。</p>}
    {choice&&<><label>系列与成员 <select value={index} onChange={e=>{setIndex(Number(e.target.value));setSeq(undefined);}}>{options!.map((o,i)=><option key={o.id+o.ownerId} value={i}>{o.title} · {o.ownerName}</option>)}</select></label>{' '}
    <label>组会周期 <select value={selected??''} onChange={e=>setSeq(Number(e.target.value))}>{[...new Set([...(current!==undefined?[current]:[]),...(selected!==undefined?[selected]:[]),...choice.history])].map(n=><option key={n} value={n}>第 {n+1} 周期{n===current?'（当前）':''}</option>)}</select></label>
    {selected===undefined?<p>尚未进入首个组会周期。</p>:<Progress key={choice.id+choice.ownerId+':'+selected} owner={choice.ownerId} series={choice.id} seq={selected}/>}</>}</section>;
}
function Progress({series,owner,seq}:{series:string;owner:string;seq:number}){
  const url=base+'/'+encodeURIComponent(series)+'/cycles/'+seq+'/'+encodeURIComponent(owner);
  const [data,setData]=useState<ResearchProgressView>(),[reload,setReload]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [draft,setDraft]=useState<ResearchProgressEntry>(),[text,setText]=useState(''),[links,setLinks]=useState(''),[tasks,setTasks]=useState<string[]>([]),[files,setFiles]=useState<File[]>([]);
  const [action,setAction]=useState<{id:string;revision:number;consent?:Consent}>(),[busy,setBusy]=useState(false);
  const lock=useRef(false),input=useRef<HTMLInputElement>(null);
  const pending=data?.updates.some(x=>x.materials.some(f=>f.status==='queued'||f.status==='processing'));
  useEffect(()=>{const a=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const fetch=async()=>{try{const d=await apiGet<ResearchProgressView>(url,a.signal);if(!a.signal.aborted){setData(d);setError('');}}
      catch(e){if(!isAbort(e)){setData(undefined);setError(toApiError(e).message);}}};
    void fetch();if(pending)timer=setInterval(()=>void fetch(),2000);return()=>{a.abort();clearInterval(timer);};},[url,reload,pending]);
  useEffect(()=>{if(!data)return;
    const target=document.getElementById(window.location.hash.slice(1));
    if(target&&target.id.startsWith('progress-')){target.closest('details')?.setAttribute('open','');target.scrollIntoView();}
  },[data]);
  function edit(x?:ResearchProgressEntry){setDraft(x);setText(x?.text??'');setLinks(x?.links.join('\n')??'');setTasks(x?.taskIds??[]);setFiles([]);if(input.current)input.current.value='';}
  async function perform(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');try{await fn();setReload(n=>n+1);}catch(e){setError(toApiError(e).message);}finally{lock.current=false;setBusy(false);}}
  return <div>{error&&<p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>重新读取</button></p>}{notice&&<p role="status">{notice}</p>}
    {!data&&!error&&<p>正在加载进展…</p>}
    {data?.canWrite&&<form onSubmit={e=>{e.preventDefault();void perform(async()=>{const f=new FormData();f.set('update',JSON.stringify({id:draft?.id,revision:draft?.revision??0,text,links:links.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),taskIds:tasks}));files.forEach(x=>f.append('file',x));await apiPostForm(url,f);edit();setNotice('进展已保存。');});}}>
      <h2>{draft?'编辑进展':'新增进展'}</h2><fieldset className="progress-inputs" disabled={busy} aria-label="进展内容"><label>进展描述 <textarea value={text} maxLength={30000} onChange={e=>setText(e.target.value)} /></label>
      <label>相关链接（每行一个）<textarea value={links} onChange={e=>setLinks(e.target.value)}/></label>
      <label>补充材料（可选）<input ref={input} type="file" multiple accept=".pdf,.docx,.md,.txt" onChange={e=>setFiles(Array.from(e.target.files??[]))}/></label>
      {data.taskOptions.length>0&&<fieldset><legend>关联任务（可选）</legend>{data.taskOptions.map(t=><label key={t.id}><input type="checkbox" checked={tasks.includes(t.id)} onChange={e=>setTasks(e.target.checked?[...tasks,t.id]:tasks.filter(i=>i!==t.id))}/>{t.title} · {taskStates[t.state]}</label>)}</fieldset>}
      <button disabled={busy} type="submit">{draft?'保存修改':'提交进展'}</button>{draft&&<button type="button" onClick={()=>edit()}>取消编辑</button>}</fieldset></form>}
    {data&&<><h2>第 {seq+1} 周期更新</h2>{data.cycle&&<p><time dateTime={data.cycle.startsAt}>{new Date(data.cycle.startsAt).toLocaleString()}</time> 至 <time dateTime={data.cycle.endsAt}>{new Date(data.cycle.endsAt).toLocaleString()}</time></p>}{!data.updates.some(x=>x.state==='visible')&&<p>尚未更新。周期内可自愿提交进展。</p>}
      {data.updates.map(x=><article key={x.id} id={'progress-'+x.id+'-'+x.revision}><h3>{x.state==='withdrawn'?'已撤回':'科研进展'}</h3><p>最近更新 <time dateTime={x.updatedAt}>{new Date(x.updatedAt).toLocaleString()}</time> · 版本 {x.revision}</p>
      {x.state==='visible'&&<><p style={{whiteSpace:'pre-wrap'}}>{x.text}</p>{x.links.map(l=><p key={l}><a href={l} rel="noreferrer" target="_blank">{l}</a>（学生提供，访问状态未核验）</p>)}
      {x.linkedTasks.length>0&&<p>关联任务 · {x.linkedTasks.map(t=>t.title+'（'+taskStates[t.state]+'）').join('、')}</p>}
      {x.versions.length>1&&<details><summary>更新历史（{x.versions.length}）</summary>{x.versions.map(v=><p key={v.revision} id={v.revision===x.revision?undefined:'progress-'+x.id+'-'+v.revision}>第 {v.revision} 版 · {new Date(v.createdAt).toLocaleString()}</p>)}</details>}
      {x.materials.map(f=><p key={f.id}><a href={url+'/'+x.id+'/materials/'+f.id}>{f.name}</a> · {f.bytes.toLocaleString()} 字节 · {materialState[f.status]} {f.error}</p>)}
      {x.analysis&&<><h4>进展分析</h4>{(JSON.parse(x.analysis.summary) as {kind:string;source:string;title:string;excerpt:string}[]).map((a,i)=><p key={i}>{a.kind==='summary'?'摘要':a.kind==='related'?'相关性待核对':'疑似冲突待核对'} · {a.title}「{a.excerpt}」</p>)}</>}
      {data.canWrite&&<button disabled={busy} onClick={()=>edit(x)}>编辑</button>}{data.canWithdraw&&<><button disabled={busy} onClick={()=>void perform(async()=>{const consent=await apiGet<Consent>(base+'/analysis/'+x.id);setAction({id:x.id,revision:x.revision,consent});})}>分析材料</button> <button disabled={busy} onClick={()=>setAction({id:x.id,revision:x.revision})}>撤回进展</button></>}</>}</article>)}</>}
      {action&&<section role="dialog" aria-label={action.consent?'授权材料分析':'确认撤回'}><h3>{action.consent?'授权材料分析':'确认撤回这次进展？'}</h3>
      {action.consent?<p>{action.consent.available?'将向 '+action.consent.destination+' 的 '+action.consent.model+' 发送以下内容的限量摘录：'+[...new Set(action.consent.sources)].join('、'):'未配置可用模型，已提交的进展可继续查看。'}</p>:<p>导师将无法查看这次更新及关联原件。</p>}
      <button disabled={busy} onClick={()=>setAction(undefined)}>取消</button>
      <button disabled={busy||action.consent?.available===false} onClick={()=>void perform(async()=>{if(action.consent)await apiPost(base+'/analysis/'+action.id,{...action.consent,consent:true});else await apiPost(url+'/'+action.id+'/withdraw',{revision:action.revision});setNotice(action.consent?'分析已保存。':'进展已撤回。');setAction(undefined);})}>{action.consent?'授权并分析':'确认撤回'}</button></section>}</div>;
}
