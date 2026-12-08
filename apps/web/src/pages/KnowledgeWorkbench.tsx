import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useSearchParams} from 'react-router-dom';
import type {KnowledgeAnswer,KnowledgeSourceSummary,ListKnowledgeSourcesResponse} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort} from '../api.ts';
import {useAuth} from '../auth.tsx';
import {selectedWorkspace} from '../workspace-selection.ts';
import {SourceReader,type ReaderSelection} from '../components/knowledge/SourceReader.tsx';
import {GenerationDialog} from '../components/knowledge/GenerationDialog.tsx';
import {useReaderDock} from '../components/evidence/use-reader-dock.ts';
import {FinalAnswerBody} from './ask/AnswerMarkdown.tsx';
import {ChatSources,RecentConversations} from '../components/knowledge/ChatContext.tsx';
import {submitOnEnter} from './ask/submit-on-enter.ts';
type Job={id:string;kind:string;status:string;progress:number;result?:KnowledgeAnswer;errorCode?:string};
const diagnosticLabels:Record<string,string>={vector_unavailable:'语义向量暂不可用，已保留关键词检索',bm25_unavailable:'关键词索引暂不可用',index_stale:'部分资料的新版本仍在处理',rerank_fallback:'使用基础排序',source_changed:'部分来源已变化，请重新检索',index_unavailable:'部分资料尚未完成索引',browser_import:'本机导入快照；结论需人工复核',historical_version:'这是历史版本回答，请核对当前正式资料'};
export function KnowledgeWorkbench(){
 const {user}=useAuth();const [params,setParams]=useSearchParams();const [sources,setSources]=useState<KnowledgeSourceSummary[]>([]);const [question,setQuestion]=useState(params.get('q')??'');const [asked,setAsked]=useState('');const [conditions,setConditions]=useState('');
 const [threadId,setThreadId]=useState<string>();const [turnId,setTurnId]=useState<string>();
 const [scope,setScope]=useState<string[]|null>(()=>params.getAll('source').length?params.getAll('source'):null);const requestSerial=useRef(0);
 const [answer,setAnswer]=useState<KnowledgeAnswer>();const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [generation,setGeneration]=useState(false);const [job,setJob]=useState<Job>();
 const [selection,setSelection]=useState<ReaderSelection|null>(null);const {workspaceRef,docked}=useReaderDock(1180);const controller=useRef<AbortController|undefined>(undefined);
 const chatKey='knowpilot.knowledge.chat.'+user?.id+'.'+selectedWorkspace();
 useEffect(()=>{const serial=++requestSerial.current;const ctrl=new AbortController();apiGet<ListKnowledgeSourcesResponse>('/api/v2/sources',ctrl.signal).then(d=>setSources(d.sources)).catch(e=>{if(!isAbort(e))setError(e.message);});
  const requested=params.get('turn');let cursor:string|undefined;
  try{cursor=JSON.parse(sessionStorage.getItem(chatKey+'.cursor')??'null')?.turnId;}catch{/* Optional cursor. */}
  const restore=params.get('new')?undefined:requested??(params.getAll('source').length?undefined:cursor);
  if(restore)void apiGet<{question:string;answer:KnowledgeAnswer;threadId:string;turnId:string;sourceIds:string[]|null;conditions:string[];jobId?:string;status:string}>('/api/v2/chat/history/'+encodeURIComponent('quick:'+restore),ctrl.signal).then(d=>{if(ctrl.signal.aborted||serial!==requestSerial.current)return;setAsked(d.question);setQuestion('');setAnswer(d.answer);setThreadId(d.threadId);setTurnId(d.turnId);setScope(d.sourceIds);setConditions((d as {conditions?:string[]}).conditions?.join('\n')??'');if(d.jobId&&['queued','running'].includes(d.status))setJob({id:d.jobId,status:d.status,kind:'answer',progress:0});}).catch(e=>{if(!isAbort(e))setError(e.message);});
  return()=>{ctrl.abort();controller.current?.abort();};
 },[chatKey,params.get('turn'),params.getAll('source').join(','),params.get('new')]);
 useEffect(()=>{if(!params.get('new'))return;controller.current?.abort();requestSerial.current++;setBusy(false);setThreadId(undefined);setTurnId(undefined);setAsked('');setQuestion('');setAnswer(undefined);setJob(undefined);setSelection(null);setError('');setConditions('');setScope(null);try{sessionStorage.removeItem(chatKey+'.cursor');}catch{/* Optional cursor. */}const next=new URLSearchParams(params);next.delete('new');setParams(next,{replace:true});},[params.get('new'),chatKey]);
 useEffect(()=>{const ids=params.getAll('source');if(ids.length){setScope(ids);setThreadId(undefined);setTurnId(undefined);setAsked('');setAnswer(undefined);setJob(undefined);}if(params.get('q'))setQuestion(params.get('q')!);},[params.getAll('source').join(','),params.get('q')]);
 useEffect(()=>{const id=params.get('job');if(id)setJob({id,kind:'answer',status:'queued',progress:0});},[params]);
 useEffect(()=>{const id=params.get('receipt');if(!id)return;const ctrl=new AbortController();void apiGet<{answer:KnowledgeAnswer}>('/api/v2/qq/receipts/'+encodeURIComponent(id),ctrl.signal).then(r=>{setAsked('QQ 问答回执');setAnswer(r.answer);}).catch(e=>{if(!isAbort(e))setError(e.message);});return()=>ctrl.abort();},[params]);
 useEffect(()=>{
  if(!job||!['queued','running'].includes(job.status))return;const ctrl=new AbortController();let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{
    const data=await apiGet<{jobs:Job[]}>('/api/v2/knowledge-jobs',ctrl.signal);
    const current=data.jobs.find(j=>j.id===job.id);
    if(current){
     setJob(current);
     if(current.status==='completed'&&current.result?.version===2){
      setAnswer(current.result);
      try{sessionStorage.setItem(chatKey,JSON.stringify({asked,answer:current.result}));}catch{/* Optional local state. */}
     }
     if(current.status==='failed')setError('模型任务未完成（'+current.errorCode+'）。已保留原文，可重新确认范围后再试。');
    }
   }catch(e){if(!isAbort(e))setError((e as Error).message);}
   finally{if(!ctrl.signal.aborted)timer=setTimeout(()=>void poll(),1500);}
  };
  void poll();return()=>{ctrl.abort();clearTimeout(timer);};
 },[job?.id,job?.status,chatKey,asked]);
 async function ask(event:FormEvent){event.preventDefault();const query=question.trim();if(!query||busy||scope?.length===0)return;controller.current?.abort();const serial=++requestSerial.current;const ctrl=new AbortController();controller.current=ctrl;setBusy(true);setError('');setAnswer(undefined);setJob(undefined);setAsked(query);setQuestion('');setSelection(null);
  try{const stored=await apiPost<{answer:KnowledgeAnswer;threadId:string;turnId:string}>('/api/v2/chat/resolve',{requestId:crypto.randomUUID(),...(threadId?{threadId}:{}),query,...(scope?{sourceIds:scope}:{}),conditions:conditions.split(/[\n；;]/u).map(s=>s.trim()).filter(Boolean)},ctrl.signal);if(serial!==requestSerial.current)return;const result=stored.answer;setThreadId(stored.threadId);setTurnId(stored.turnId);setAnswer(result);if(result.mode==='evidence_only'&&result.citations.length>0&&!result.diagnostics.includes('conditions_or_conflict'))setGeneration(true);try{sessionStorage.setItem(chatKey+'.cursor',JSON.stringify({turnId:stored.turnId}));sessionStorage.setItem(chatKey,JSON.stringify({asked:query,answer:result}));}catch{/* Optional per-tab state. */}}
  catch(e){if(!isAbort(e))setError((e as Error).message);}finally{if(serial===requestSerial.current)setBusy(false);}
 }

 const running=job&&['queued','running'].includes(job.status);
 const available=sources.filter(s=>s.state==='published'&&s.grounded);
 const openCitation=(citation:KnowledgeAnswer['citations'][number])=>setSelection({sourceId:citation.source.sourceId,reference:citation.source,history:answer?.diagnostics.includes('historical_version')??false,excerpt:citation.excerpt});
 const contextItems=answer?answer.citations.map((c,n)=>({id:c.source.sourceId+':'+n,kind:c.source.kind,title:c.title,detail:'版本 '+c.source.revision+(c.source.kind==='document'&&c.source.locator.page?' · 第 '+c.source.locator.page+' 页':''),onOpen:()=>openCitation(c),selected:selection?.sourceId===c.source.sourceId&&String(selection.reference?.revision)===String(c.source.revision)})):available.toSorted((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,6).map(s=>({id:s.id,kind:s.kind,title:s.title,detail:s.kind==='faq'?'已审核的标准问答':s.kind==='wiki'?'课题组维护的知识':'可检索的原始资料',onOpen:()=>setSelection({sourceId:s.id})}));
 const context=<ChatSources title={answer?'资料与来源':'最近使用的资料'} description={answer?'点击来源，对照完整原文与引用。':'点击查看资料；需要限定检索范围时，可展开「检索设置」。'} items={contextItems}/>;
 const examples=available.slice(0,3).map(s=>'关于'+s.title+'，有哪些要点和适用条件？');
 if(!examples.length)examples.push('实验数据应该如何命名和归档？','实验流程中有哪些需要注意的要求？','这些材料有哪些共同要点与差异？');
 return <div className={'knowledge-workspace chat-workspace'+(docked&&selection?' has-chat-context':'')} ref={workspaceRef}>
  <section className={'knowledge-main workbench-main'+(asked?' has-conversation':'')}>
   <form className={'knowledge-composer chat-composer'+(asked?' is-follow-up':'')} onSubmit={e=>void ask(e)}>
    <label htmlFor="knowledge-question">{asked?'继续提问':'今天想了解什么？'}</label>
    <textarea id="knowledge-question" value={question} maxLength={2000} rows={asked?1:3} onChange={e=>setQuestion(e.target.value)} placeholder={asked?'补充问题或继续追问…':'输入问题，查找实验方法、课题经验或实验室规定…'} required onKeyDown={e=>submitOnEnter(e,!busy&&question.trim()!=='')}/>
    <footer><details className="chat-scope-menu" onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}}}><summary title="可选设置；默认检索全部可访问的正式资料">检索设置<svg className="chat-scope-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></summary><div className="chat-scope-content">
     <label className="kp-check"><input type="checkbox" checked={scope===null} onChange={e=>setScope(e.target.checked?null:[])}/>全部可访问的正式资料</label>
     <fieldset className="source-picker"><legend>仅在勾选的资料中查找</legend>{available.map(s=><label key={s.id}><input type="checkbox" checked={scope===null||scope.includes(s.id)} onChange={e=>setScope(p=>e.target.checked?[...(p??[]),s.id]:(p??available.map(s=>s.id)).filter(id=>id!==s.id))}/><span>{s.title}<small>{s.kind==='faq'?'FAQ':s.kind==='wiki'?'Wiki':'文档'}</small></span></label>)}</fieldset>
     <label className="kp-field">补充已确认的适用条件（每行一个）<textarea value={conditions} maxLength={4000} rows={2} onChange={e=>setConditions(e.target.value)}/></label>
    </div></details><span className={'chat-scope-chip'+(scope===null&&!conditions.trim()?' is-default':'')}>{scope===null?'检索：全部可访问资料':'限定 '+scope.length+' 份资料'}{conditions.trim()?' · 已补充条件':''}</span>
     {busy?<button key="cancel" className="btn" type="button" onClick={()=>controller.current?.abort()}>取消检索</button>:<button key="search" className="btn primary" disabled={!question.trim()||scope?.length===0}>开始分析</button>}
    </footer><p className="chat-composer-note">会话仅自己可见 · 模型生成前会确认资料与预算</p>
   </form>
   <div className="knowledge-conversation" aria-live="polite" aria-busy={busy}>
    {asked&&<h2 className="knowledge-question-bubble">{asked}</h2>}
    {busy&&<div className="kp-loading" role="status"><span className="kp-spinner"/>正在核对权限并检索资料；首次语义检索需要加载本地模型…</div>}
    {error&&<p role="alert" className="kp-error">{error}</p>}
    {answer&&<article className="knowledge-answer" aria-label="本轮回答"><header><span className={'answer-mode '+answer.mode}>{answer.mode==='faq_direct'?'FAQ 精确直答':answer.mode==='rag'?'RAG 综合回答':'检索依据'}</span><small>{answer.mode==='faq_direct'?'正式标准答案 · 本次未调用模型':answer.mode==='rag'?'基于授权原文生成 · 请核对语义支持':'模型尚未调用'}</small></header><FinalAnswerBody text={answer.text} byId={new Map()}/>
     {!!answer.diagnostics.length&&<p className="kp-warning">{answer.diagnostics.map(d=>diagnosticLabels[d]??(d==='conditions_or_conflict'?'需要先确认条件或冲突':d)).join('；')}</p>}
     {!!answer.citations.length&&<details className="chat-answer-support"><summary>查看依据（{answer.citations.length}）</summary><div className="chat-citation-chips" aria-label="回答引用">{answer.citations.map((c,n)=><button key={c.source.sourceId+':'+n} type="button" title={c.title} onClick={()=>openCitation(c)}>[{n+1}] {c.source.kind==='faq'?'FAQ':c.source.kind==='wiki'?'Wiki':c.source.kind==='record'?'记录':'文档'}<span>{c.title}</span></button>)}</div></details>}
     {answer.mode!=='faq_direct'&&answer.citations.length>0&&!answer.diagnostics.includes('conditions_or_conflict')&&<div className="answer-next"><p>需要把这些依据整理成完整回答？</p><button className="btn primary" disabled={!!running} onClick={()=>setGeneration(true)}>确认资料与模型后生成</button></div>}
     <details className="answer-process"><summary>本次依据与处理过程</summary>
      {answer.originRootCount!==undefined&&<p>返回 {answer.citations.length} 条依据，涉及 {answer.originRootCount} 个来源链根。相同来源的整理内容不重复计数；来源链数量不代表结论已被证实。</p>}
      <p>{answer.mode==='faq_direct'?'精确问题匹配 → 校验适用条件、反例及来源版本 → 返回唯一正式答案。未运行向量检索、重排或模型生成。':answer.mode==='rag'?'经所选资料检索、原文读取、预算与权限检查后由模型生成；宿主核对了逐字摘录。结论语义仍需人工核对。':answer.diagnostics.includes('conditions_or_conflict')?'精确匹配后发现条件缺失或冲突，已停止自动回答。':'检查资料权限 → 三类知识检索 → 回填可访问原文。模型生成尚未执行。'}</p>
      <div className="answer-evidence">{answer.citations.map((c,n)=><button key={c.source.sourceId+':'+n} onClick={()=>openCitation(c)}><strong>{c.title}</strong><span>{c.excerpt}</span><small>版本 {c.source.revision} · 阅读来源</small></button>)}</div>
     </details>
    </article>}
    {running&&<div className="kp-task-live" role="status"><strong>{job.status==='queued'?'模型任务已排队':'模型任务执行中'}</strong><p>刷新页面后可在「任务中心」继续查看。</p><button className="btn" onClick={()=>void apiPost('/api/v2/knowledge-jobs/'+job.id+'/cancel',{}).then(()=>setJob({...job,status:'cancelled'})).catch(e=>setError(e.message))}>取消任务</button></div>}
   </div>
   {!asked&&<><section className="chat-starters"><h2>试着问一问</h2><div>{examples.map(q=><button key={q} type="button" onClick={()=>{setQuestion(q);document.getElementById('knowledge-question')?.focus();}}><span>{q}</span><span aria-hidden="true">›</span></button>)}</div></section><RecentConversations/><details className="chat-mobile-sources"><summary>浏览最近资料</summary>{context}</details></>}
  </section>
  {docked&&selection?<aside className="chat-context-panel" aria-label="资料与来源面板">{context}<SourceReader selection={selection} docked embedded onClose={()=>setSelection(null)} onOpen={setSelection}/></aside>:<SourceReader selection={selection} docked={false} onClose={()=>setSelection(null)} onOpen={setSelection}/>}
  {generation&&<GenerationDialog autoPreview kind="answer" question={asked||question} sources={sources} initialSourceIds={scope??[...new Set(answer?.citations.map(c=>c.source.sourceId)??[])]} onClose={()=>setGeneration(false)} onQueued={(id,generatedQuestion)=>{setAsked(generatedQuestion);setJob({id,kind:'answer',status:'queued',progress:0});if(turnId)void apiPost<{turnId:string;threadId:string}>('/api/v2/chat/turns/'+turnId+'/generation',{jobId:id}).then(d=>{setTurnId(d.turnId);setThreadId(d.threadId);try{sessionStorage.setItem(chatKey+'.cursor',JSON.stringify({turnId:d.turnId}));}catch{/* Optional cursor. */}}).catch(e=>setError('任务已排队，可从任务中心或历史查看。'+e.message));}}/>}
 </div>;
}
