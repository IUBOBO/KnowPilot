import './research-tasks.css';
import {useAuth} from '../auth.tsx';
import { Link,useSearchParams } from 'react-router-dom';
import {useEffect,useRef,useState} from 'react';
import {RESEARCH_TASK_ACTIONS,type ResearchTaskAction,type ResearchTaskRow,type TaskSubject,type TasksView} from '@knowpilot/shared';
import {apiGet,apiPost,apiPostForm,isAbort,toApiError} from '../api.ts';

const base='/api/v1/research-tasks';
const states={open:'待开始',in_progress:'进行中',blocked:'阻塞',reported:'学生已报告完成',accepted:'导师已验收',cancelled:'已取消'};
export default function ResearchTasksPage(){
  const [params]=useSearchParams();const {user}=useAuth();const group=params.get('group'),owner=params.get('owner')??user?.id;
  const [subjects,setSubjects]=useState<TaskSubject[]>(),[selected,setSelected]=useState(0),[retry,setRetry]=useState(0),[error,setError]=useState('');
  useEffect(()=>{const a=new AbortController();apiGet<TaskSubject[]>(base,a.signal).then(list=>{if(a.signal.aborted)return;const at=group?list.findIndex(s=>s.groupId===group&&s.owner===owner):0;setSubjects(list);setSelected(at);setError(at<0?'指定课题组不可访问。':'');}).catch(e=>{if(!isAbort(e))setError(toApiError(e).message);});return()=>a.abort();},[retry,group,owner]);
  const s=subjects?.[selected];
  return <section className="research-tasks"><div className="page-head"><h1>科研待办</h1></div>{!subjects&&!error&&<p>正在读取成员…</p>}{error&&<p role="alert">{error}<button onClick={()=>{setError('');setRetry(n=>n+1);}}>重试</button></p>}
    {subjects?.length===0&&<p>暂无可访问的科研待办。</p>}{s&&<><label>课题组与负责人 <select value={selected} onChange={e=>setSelected(Number(e.target.value))}>{subjects!.map((x,i)=><option value={i} key={x.groupId+x.owner}>{x.groupName} · {x.name}</option>)}</select></label>
    <Board key={s.groupId+s.owner} subject={s}/></>}</section>;
}
function similar(a:string,b:string){
  const compact=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const grams=(s:string)=>new Set(Array.from(s).slice(1).map((c,i)=>s[i]+c));
  const left=grams(compact(a)),right=grams(compact(b));
  const common=[...left].filter(g=>right.has(g)).length;
  return common>=2&&common/Math.max(1,Math.min(left.size,right.size))>=0.5;
}
function Board({subject:s}:{subject:TaskSubject}){
  const url=base+'/'+encodeURIComponent(s.groupId)+'/'+encodeURIComponent(s.owner);
  const [view,setView]=useState<TasksView>(),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  const [source,setSource]=useState(''),[target,setTarget]=useState(''),[title,setTitle]=useState(''),[due,setDue]=useState('');
  const locked=useRef(false);
  useEffect(()=>{const a=new AbortController();apiGet<TasksView>(url,a.signal).then(setView).catch(e=>{if(!isAbort(e)){setView(undefined);setError(toApiError(e).message);}});return()=>a.abort();},[url,reload]);
  async function run(fn:()=>Promise<unknown>){if(locked.current)return false;locked.current=true;setBusy(true);setError('');setNotice('');
    try{await fn();setView(await apiGet<TasksView>(url));setNotice('待办已更新。');return true;}
    catch(e){const f=toApiError(e);setError(f.message);if(['not_found','permission_denied','unauthenticated'].includes(f.body.error.code))setView(undefined);return false;}
    finally{locked.current=false;setBusy(false);}
  }
  useEffect(()=>{if(!view)return;
    const target=document.getElementById(window.location.hash.slice(1));
    if(target&&target.id.startsWith('task-')){target.closest('details')?.setAttribute('open','');target.scrollIntoView();}
  },[view]);
  const c=view?.candidates.find(i=>JSON.stringify(i.source)===source);
  return <div>{error&&<p role="alert">{error} <button onClick={()=>{setError('');setReload(n=>n+1);}}>重新读取待办</button></p>}{notice&&<p role="status">{notice}</p>}{!view&&!error&&<p>正在加载待办…</p>}
    {view?.canWrite&&<form className="card" onSubmit={async e=>{e.preventDefault();if(!c)return;const ok=await run(()=>apiPost(url,{source:c.source,...(target?{taskId:target,revision:view.tasks.find(t=>t.id===target)?.revision}:{title,due})}));
      if(ok){setSource('');setTarget('');setTitle('');setDue('');}}}><h2>从组会来源建立或关联待办</h2>{!view.candidates.length?<p>暂无可采纳的已确认来源。</p>:<>
      <label>选择来源 <select value={source} onChange={e=>setSource(e.target.value)}><option value="">请选择</option>{view.candidates.map((x,i)=><option key={i} value={JSON.stringify(x.source)}>{x.label} · {x.text.slice(0,65)}{x.linkedTask?'（已关联）':''}</option>)}</select></label>
      {c&&<><blockquote>{c.text}</blockquote>{c.linkedTask?<p>已关联：{view.tasks.find(t=>t.id===c.linkedTask)?.title}</p>:<>
      {view.tasks.some(t=>similar(t.title,c.text))&&<p>可能相关的已有任务：{view.tasks.filter(t=>similar(t.title,c.text)).map(t=>t.title).join('、')}。请核对后决定是否关联。</p>}
      <label>处理方式 <select value={target} onChange={e=>setTarget(e.target.value)}><option value="">新建独立任务</option>{view.tasks.map(t=><option value={t.id} key={t.id}>关联已有 · {t.title} · {states[t.state]}</option>)}</select></label>
      {!target&&<><label>任务名称 <input required value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label><label>截止日期（可选）<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label></>}
      <button disabled={busy}>{target?'确认关联':'确认创建待办'}</button></>}</>}</>}</form>}
    {view&&<section><h2>{s.name}的任务</h2>{view.tasks.length===0&&<p>暂无任务。</p>}{view.tasks.map(t=><Task key={t.id+':'+t.revision} url={url} owner={s.owner} task={t} busy={busy} run={run}/>)}</section>}</div>;
}
function Task({task:t,url,owner,busy,run}:{task:ResearchTaskRow;url:string;owner:string;busy:boolean;run:(fn:()=>Promise<unknown>)=>Promise<boolean>}){
  const [action,setAction]=useState<ResearchTaskAction>('note'),[note,setNote]=useState(''),[due,setDue]=useState(t.due??''),[file,setFile]=useState<File>();
  const route=url+'/'+t.id+'/events';
  return <article className="card"><h3>{t.title}</h3><p>{states[t.state]} · {t.due?'截止 '+t.due:'未设截止日期'}</p>
    <details><summary>来源（{t.sources.length}）</summary>{t.sources.map((s,i)=><p key={i}>{s.label} {s.text} {s.occ&&s.version&&<Link to={'/meetings/'+s.occ+'/submissions/'+owner+'#record-'+s.version}>查看原组会记录</Link>}</p>)}</details>
    <details><summary>任务历史（{t.events.length}）</summary>{t.events.map(e=><div key={e.revision} id={'task-'+t.id+'-'+e.revision}><p>{e.actor} · {new Date(e.at).toLocaleString()} · {e.action==='create'?'创建任务':e.action==='link'?'关联新来源':RESEARCH_TASK_ACTIONS[e.action as ResearchTaskAction]} · {states[e.state]}</p>
      {e.note&&<p>{e.note}</p>}{e.due&&<p>截止 {e.due}</p>}{e.file&&<a href={route+'/'+e.revision+'/file'}>{e.file}</a>}</div>)}</details>
    {t.actions.length>0&&<form onSubmit={e=>{e.preventDefault();void run(()=>{const data={revision:t.revision,action,note,due};if(!file)return apiPost(route,data);const form=new FormData();form.set('event',JSON.stringify(data));form.set('file',file);return apiPostForm(route,form);});}}>
    <label>操作 <select value={action} onChange={e=>setAction(e.target.value as ResearchTaskAction)}>{t.actions.map(a=><option key={a} value={a}>{RESEARCH_TASK_ACTIONS[a]}</option>)}</select></label>
    {action==='defer'&&<label>新截止日期 <input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>}
    <label>备注或澄清 <textarea value={note} maxLength={4000} onChange={e=>setNote(e.target.value)}/></label>
    <label>可选材料 <input type="file" accept=".pdf,.docx,.md,.txt" onChange={e=>setFile(e.target.files?.[0])}/></label>
    <button disabled={busy}>保存任务更新</button></form>}</article>;
}
