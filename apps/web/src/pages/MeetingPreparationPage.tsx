import {useEffect,useRef,useState} from 'react';
import {Link,useParams} from 'react-router-dom';
import type {PreparationView,PrepItem,AdviceItem} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort,toApiError} from '../api.ts';
const labels={record:'本人已确认记录',feedback:'正式导师反馈',progress:'学生自述进展',task:'科研任务状态',question:'待讨论问题',advice:'AI 建议（待核实）'};
function Evidence({items}:{items:PrepItem[]}){return <>{(Object.keys(labels) as PrepItem['kind'][]).map(k=><section key={k}><h3>{labels[k]}</h3>{items.filter(i=>i.kind===k).map(i=><details key={i.id}><summary>{i.title}</summary><p style={{whiteSpace:'pre-wrap'}}>{i.text}</p>{i.href&&<Link to={i.href}>查看来源</Link>}</details>)}{!items.some(i=>i.kind===k)&&<p>{k==='progress'?'本周期尚未更新。':'暂无可见来源。'}</p>}</section>)}</>;}
export default function MeetingPreparationPage(){const {occ,owner}=useParams();return <Report key={occ+':'+owner} url={'/api/v1/meetings/'+encodeURIComponent(occ! )+'/preparation/'+encodeURIComponent(owner!)}/>;}
function Report({url}:{url:string}){
 const [view,setView]=useState<PreparationView>(),[revision,setRevision]=useState(0),[discussion,setDiscussion]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[suggestions,setSuggestions]=useState<AdviceItem[]>([]);const lock=useRef(false);
 useEffect(()=>{const ac=new AbortController();setView(undefined);setConsent(false);setSuggestions([]);setError('');
 apiGet<PreparationView>(url,ac.signal,{cache:'no-store'}).then(v=>{if(!ac.signal.aborted){setView(v);setDiscussion(v.versions[0]?.hidden?'':v.versions[0]?.discussion??'');}}).catch(e=>{if(!isAbort(e))setError(toApiError(e).message);});return()=>ac.abort();},[url,revision]);
 async function submit(generate:boolean){if(!view||lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');
 try{const body={action:generate?'generate':'save',revision:view.versions[0]?.revision??0,digest:view.digest,cutoff:view.cutoff,discussion,aiDigest:view.ai.digest,consent,model:view.ai.model,destination:view.ai.destination};
 if(generate){const result=await apiPost<{suggestions:AdviceItem[]}>(url,body);setSuggestions(result.suggestions);setConsent(false);}
 else{setView(await apiPost<PreparationView>(url,body));setNotice('准备报告已保存。');}}
 catch(e){const f=toApiError(e);setError(f.message);if(['permission_denied','unauthenticated','not_found'].includes(f.body.error.code))setView(undefined);}finally{lock.current=false;setBusy(false);}}
 return <section style={{overflowWrap:'anywhere',minWidth:0}}><h1>组会准备报告</h1>{error&&<p role="alert">{error} <button onClick={()=>setRevision(n=>n+1)}>重新预览</button></p>}{notice&&<p role="status">{notice}</p>}{!view&&!error&&<p>正在读取…</p>}{view&&<>
 <h2>{view.meeting.title}</h2><p>组会时间 {new Date(view.meeting.startsAt).toLocaleString()} · 数据截止 {new Date(view.cutoff).toLocaleString()}</p>{view.meeting.status==='cancelled'&&<p>组会已取消。</p>}
 <section className="card"><h2>报告预览</h2><Evidence items={view.items}/></section>
 {view.canEdit&&<fieldset disabled={busy}><legend>准备讨论</legend><label>讨论提纲<textarea maxLength={3000} value={discussion} onChange={e=>setDiscussion(e.target.value)}/></label> <button onClick={()=>void submit(false)}>保存报告版本</button>
 {view.ai.available&&!view.ai.overBudget&&view.ai.sources.length>0?<details><summary>可选的 AI 讨论提纲</summary>{view.ai.sources.map(s=><p key={s.id}>{s.title} · {s.text}</p>)}<label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>同意发送上述内容到 {view.ai.destination} 的 {view.ai.model}</label><button disabled={!consent} onClick={()=>void submit(true)}>生成待核验提纲</button></details>:<p>可直接手工准备。当前无可用模型、可发送来源或预算。</p>}
 {suggestions.map((s,i)=><div key={i}><p>{s.kind} · {s.proposal} {s.verify}</p>{s.citations.map((c,j)=><blockquote key={j}>{c.excerpt} {view.ai.sources.find(src=>src.id===c.id)?.href&&<Link to={view.ai.sources.find(src=>src.id===c.id)!.href!}>查看所引来源</Link>}</blockquote>)}<button onClick={()=>setDiscussion(t=>(t+'\nAI 建议（待核实）：'+s.proposal+' '+s.verify).trim().slice(0,3000))}>采纳到待保存提纲</button></div>)}</fieldset>}
 <h2>历史版本</h2>{!view.versions.length&&<p>暂无已保存的报告。</p>}{view.versions.map((v,i)=><details key={v.revision}><summary>第 {v.revision} 版 · {new Date(v.createdAt).toLocaleString()}</summary><p>数据截止 {new Date(v.cutoff).toLocaleString()} · 当时组会安排 {new Date(v.startsAt).toLocaleString()}</p><p>本人讨论提纲 · {v.discussion||'未填写'}</p>{v.hidden>0&&<p>部分来源已撤回或无权查看。</p>}{view.versions[i+1]&&<p>相比第 {view.versions[i+1]!.revision} 版，{view.versions[i+1]!.discussion===v.discussion?'讨论提纲相同':'讨论提纲已变化'}；当前可见来源 {v.items.length} 条，上版 {view.versions[i+1]!.items.length} 条。</p>}<Evidence items={v.items}/></details>)}</>}</section>;
}
