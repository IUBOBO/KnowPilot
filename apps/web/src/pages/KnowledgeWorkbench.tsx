import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import type {KnowledgeJobResponse,KnowledgeJobV2,KnowledgeAnswer,KnowledgeSourceSummary} from '@knowpilot/shared';
import {ApiError,apiGet,apiPost,isAbort} from '../api.ts';
import {useAuth} from '../auth.tsx';
import {selectedWorkspace} from '../workspace-selection.ts';
import {SourceReader,type ReaderSelection} from '../components/knowledge/SourceReader.tsx';
import {listKnowledgeSources} from '../components/knowledge/list-knowledge-sources.ts';
import {ChatSourceScope,MAX_CHAT_SOURCES} from '../components/knowledge/ChatSourceScope.tsx';
import {Modal} from '../components/Modal.tsx';
import {GenerationDialog} from '../components/knowledge/GenerationDialog.tsx';
import {useReaderDock} from '../components/evidence/use-reader-dock.ts';
import {FinalAnswerBody} from './ask/AnswerMarkdown.tsx';
import {ChatSources,RecentConversations} from '../components/knowledge/ChatContext.tsx';
import {submitOnEnter} from './ask/submit-on-enter.ts';
type Job={id:string;kind:string;status:string;progress:number;result?:KnowledgeJobV2['result'];errorCode?:string|null;cancelRequested?:boolean};
const uniqueIds = (ids: string[]) => [...new Set(ids)];
const diagnosticLabels:Record<string,string>={vector_unavailable:'语义向量暂不可用，已保留关键词检索',bm25_unavailable:'关键词索引暂不可用',index_stale:'部分资料的新版本仍在处理',rerank_fallback:'使用基础排序',source_changed:'部分来源已变化，请重新检索',index_unavailable:'部分资料尚未完成索引',browser_import:'本机导入快照；结论需人工复核',historical_version:'这是历史版本回答，请核对当前正式资料'};
export function KnowledgeWorkbench(){
 const {user}=useAuth();const [params,setParams]=useSearchParams();const [sources,setSources]=useState<KnowledgeSourceSummary[]>([]);const [question,setQuestion]=useState(params.get('q')??'');const [asked,setAsked]=useState('');const [conditions,setConditions]=useState('');
 const [threadId,setThreadId]=useState<string>();const [turnId,setTurnId]=useState<string>();
 const [scope,setScope]=useState<string[]|null>(()=>params.has('source')?uniqueIds(params.getAll('source')):null);const requestSerial=useRef(0);
 const [answer,setAnswer]=useState<KnowledgeAnswer>();const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [generation,setGeneration]=useState(false);const [job,setJob]=useState<Job>();
 const requestedJob=params.get('job');
 const [jobReadError,setJobReadError]=useState('');
 const [cancelAction,setCancelAction]=useState<{id:string;pending:boolean;message:string}>();
 const [selection,setSelection]=useState<ReaderSelection|null>(null);const {workspaceRef,docked}=useReaderDock(1180);const controller=useRef<AbortController|undefined>(undefined);
 const chatKey='knowpilot.knowledge.chat.'+user?.id+'.'+selectedWorkspace();
 const [sourceAttempt,setSourceAttempt]=useState(0);
 const [sourceLoading,setSourceLoading]=useState(true);
 const [sourceError,setSourceError]=useState('');
 const [scopeOpen,setScopeOpen]=useState(false);
 const [jobSourcesRequested,setJobSourcesRequested]=useState(false);
 const needsSources=!requestedJob||params.has('source')||jobSourcesRequested;
 function openGeneration(){setJobSourcesRequested(true);setGeneration(true);}
 useEffect(()=>{
  if(!needsSources)return;
  const ctrl=new AbortController();
  setSourceLoading(true);setSourceError('');
  void listKnowledgeSources(ctrl.signal,'published').then(data=>{
   if(!ctrl.signal.aborted)setSources(data);
  }).catch(e=>{if(!ctrl.signal.aborted)setSourceError((e as Error).message);})
    .finally(()=>{if(!ctrl.signal.aborted)setSourceLoading(false);});
  return ()=>ctrl.abort();
 },[chatKey,sourceAttempt,needsSources]);
 useEffect(()=>{const serial=++requestSerial.current;const ctrl=new AbortController();
  const requested=params.get('turn');let cursor:string|undefined;
  try{cursor=JSON.parse(sessionStorage.getItem(chatKey+'.cursor')??'null')?.turnId;}catch{/* Optional cursor. */}
  const restore=params.get('new')||requestedJob?undefined:requested??(params.getAll('source').length?undefined:cursor);
  if(restore)void apiGet<{question:string;answer:KnowledgeAnswer;threadId:string;turnId:string;sourceIds:string[]|null;conditions:string[];jobId?:string;status:string}>('/api/v2/chat/history/'+encodeURIComponent('quick:'+restore),ctrl.signal).then(d=>{if(ctrl.signal.aborted||serial!==requestSerial.current)return;setAsked(d.question);setQuestion('');setAnswer(d.answer);setThreadId(d.threadId);setTurnId(d.turnId);setScope(d.sourceIds ? uniqueIds(d.sourceIds) : null);setConditions((d as {conditions?:string[]}).conditions?.join('\n')??'');if(d.jobId&&['queued','running'].includes(d.status))setJob({id:d.jobId,status:d.status,kind:'answer',progress:0});}).catch(e=>{if(!isAbort(e))setError(e.message);});
  return()=>{ctrl.abort();controller.current?.abort();};
 },[chatKey,requestedJob,params.get('turn'),params.getAll('source').join(','),params.get('new')]);
 useEffect(()=>{if(!params.get('new'))return;controller.current?.abort();requestSerial.current++;setBusy(false);setThreadId(undefined);setTurnId(undefined);setAsked('');setQuestion('');setAnswer(undefined);setJob(undefined);setSelection(null);setError('');setConditions('');setScope(null);try{sessionStorage.removeItem(chatKey+'.cursor');}catch{/* Optional cursor. */}const next=new URLSearchParams(params);next.delete('new');setParams(next,{replace:true});},[params.get('new'),chatKey]);
 useEffect(()=>{const ids=params.getAll('source');if(ids.length){setScope(uniqueIds(ids));setThreadId(undefined);setTurnId(undefined);setAsked('');setAnswer(undefined);setJob(undefined);}if(params.get('q'))setQuestion(params.get('q')!);},[params.getAll('source').join(','),params.get('q')]);
 useEffect(()=>{
  if(!requestedJob)return;
  setAnswer(undefined);setError('');setCancelAction(undefined);
  setJob({id:requestedJob,kind:'answer',status:'loading',progress:0});
 },[requestedJob]);
 useEffect(()=>{const id=params.get('receipt');if(!id)return;const ctrl=new AbortController();void apiGet<{answer:KnowledgeAnswer}>('/api/v2/qq/receipts/'+encodeURIComponent(id),ctrl.signal).then(r=>{setAsked('QQ 问答回执');setAnswer(r.answer);}).catch(e=>{if(!isAbort(e))setError(e.message);});return()=>ctrl.abort();},[params]);
 const pollingId=job&&['loading','queued','running'].includes(job.status)?job.id:undefined;
 useEffect(()=>{
  setJobReadError('');
  if(!pollingId)return;const ctrl=new AbortController();let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{
    const {job:current}=await apiGet<KnowledgeJobResponse>('/api/v2/knowledge-jobs/'+encodeURIComponent(pollingId),ctrl.signal);
    if(ctrl.signal.aborted)return;
    setJobReadError('');
    setJob(current);
    if(current.status==='completed'&&current.result && 'version' in current.result && current.result.version===2){
     setAnswer(current.result);
     try{sessionStorage.setItem(chatKey,JSON.stringify({asked,answer:current.result}));}catch{/* Optional local state. */}
    }
    if(current.status==='failed')setError('模型任务未完成（'+(current.errorCode??'未知原因')+'）。已保留原文，可重新确认范围后再试。');
    if(!['queued','running'].includes(current.status))return;
   }catch(e){
    if(ctrl.signal.aborted||isAbort(e))return;
    if(e instanceof ApiError&&(e.status===400||e.status===403||e.status===404)){
     setJob(current=>current?.id===pollingId?{...current,status:'unavailable'}:current);
     return;
    }
    setJobReadError((e as Error).message);
   }
   timer=setTimeout(()=>void poll(),1500);
  };
  void poll();return()=>{ctrl.abort();clearTimeout(timer);};
 },[pollingId,chatKey,asked]);
 async function cancelJob(id:string){
  setCancelAction({id,pending:true,message:'正在提交取消请求…'});
  try{
   const {cancelled}=await apiPost<{cancelled:boolean}>('/api/v2/knowledge-jobs/'+id+'/cancel',{});
   const message=cancelled?'已请求取消，正在等待任务状态更新。':'此次取消未生效，正在核对任务状态。';
   setCancelAction(current=>current?.id===id?{id,pending:cancelled,message}:current);
  }catch(e){
   setCancelAction(current=>current?.id===id?{id,pending:false,message:(e as Error).message}:current);
  }
 }
 async function ask(event:FormEvent){event.preventDefault();const query=question.trim();if(!query||busy||!validScope)return;controller.current?.abort();const serial=++requestSerial.current;const ctrl=new AbortController();controller.current=ctrl;setBusy(true);setError('');setAnswer(undefined);setJob(undefined);setAsked(query);setQuestion('');setSelection(null);
  try{const stored=await apiPost<{answer:KnowledgeAnswer;threadId:string;turnId:string}>('/api/v2/chat/resolve',{requestId:crypto.randomUUID(),...(threadId?{threadId}:{}),query,...(scope?{sourceIds:scope}:{}),conditions:conditions.split(/[\n；;]/u).map(s=>s.trim()).filter(Boolean)},ctrl.signal);if(serial!==requestSerial.current)return;const result=stored.answer;setThreadId(stored.threadId);setTurnId(stored.turnId);setAnswer(result);if(result.mode==='evidence_only'&&result.citations.length>0&&!result.diagnostics.includes('conditions_or_conflict'))openGeneration();try{sessionStorage.setItem(chatKey+'.cursor',JSON.stringify({turnId:stored.turnId}));sessionStorage.setItem(chatKey,JSON.stringify({asked:query,answer:result}));}catch{/* Optional per-tab state. */}}
  catch(e){if(serial===requestSerial.current){setQuestion(draft=>draft||query);if(!isAbort(e))setError((e as Error).message);}}finally{if(serial===requestSerial.current)setBusy(false);}
 }

 const running=job&&['queued','running'].includes(job.status);
 const available=useMemo(()=>sources.filter(s=>s.state==='published'&&s.grounded),[sources]);
 const availableIds=useMemo(()=>new Set(available.map(s=>s.id)),[available]);
 const missing=useMemo(()=>new Set(!sourceLoading && !sourceError ? scope?.filter(id=>!availableIds.has(id)) : []),[scope,availableIds,sourceLoading,sourceError]);
 const validScope=scope===null || (!sourceLoading && !sourceError && scope.length>0 && scope.length<=MAX_CHAT_SOURCES && !missing.size);
 const recent=useMemo(()=>available.toSorted((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,6),[available]);
 const openCitation=(citation:KnowledgeAnswer['citations'][number])=>setSelection({sourceId:citation.source.sourceId,reference:citation.source,history:answer?.diagnostics.includes('historical_version')??false,excerpt:citation.excerpt});
 const contextItems=answer?answer.citations.map((c,n)=>({id:c.source.sourceId+':'+n,kind:c.source.kind,title:c.title,detail:'版本 '+c.source.revision+(c.source.kind==='document'&&c.source.locator.page?' · 第 '+c.source.locator.page+' 页':''),onOpen:()=>openCitation(c),selected:selection?.sourceId===c.source.sourceId&&String(selection.reference?.revision)===String(c.source.revision)})):recent.map(s=>({id:s.id,kind:s.kind,title:s.title,detail:s.kind==='faq'?'已审核的标准问答':s.kind==='wiki'?'课题组维护的知识':'可检索的原始资料',onOpen:()=>setSelection({sourceId:s.id})}));
 const context=<ChatSources title={answer?'资料与来源':'最近使用的资料'} description={answer?'点击来源，对照完整原文与引用。':'点击查看资料；需要限定检索范围时，可展开「检索设置」。'} items={contextItems}/>;
 const examples=available.slice(0,3).map(s=>'关于'+s.title+'，有哪些要点和适用条件？');
 if(!examples.length)examples.push('实验数据应该如何命名和归档？','实验流程中有哪些需要注意的要求？','这些材料有哪些共同要点与差异？');
 return <div className={'knowledge-workspace chat-workspace'+(docked&&selection?' has-chat-context':'')} ref={workspaceRef}>
  <section className={'knowledge-main workbench-main'+(asked?' has-conversation':'')}>
   <form className={'knowledge-composer chat-composer'+(asked?' is-follow-up':'')} onSubmit={e=>void ask(e)}>
    <label htmlFor="knowledge-question">{asked?'继续提问':'今天想了解什么？'}</label>
    <textarea id="knowledge-question" value={question} maxLength={2000} rows={asked?1:3} onChange={e=>setQuestion(e.target.value)} placeholder={asked?'补充问题或继续追问…':'输入问题，查找实验方法、课题经验或实验室规定…'} required onKeyDown={e=>submitOnEnter(e,!busy&&validScope&&question.trim()!=='')}/>
    <footer><details className="chat-scope-menu" onToggle={e=>{setScopeOpen(e.currentTarget.open);if(e.currentTarget.open)setJobSourcesRequested(true);}} onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}}}><summary title="可选设置；默认检索全部可访问的正式资料">检索设置<svg className="chat-scope-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></summary><div className="chat-scope-content">
     {scopeOpen&&<ChatSourceScope sources={available} scope={scope} onChange={setScope} loading={sourceLoading}
       error={sourceError} onRetry={()=>setSourceAttempt(n=>n+1)} missing={missing}/>}
     <label className="kp-field">补充已确认的适用条件（每行一个）<textarea value={conditions} maxLength={4000} rows={2} onChange={e=>setConditions(e.target.value)}/></label>
    </div></details><span className={'chat-scope-chip'+(scope===null&&!conditions.trim()?' is-default':'')}>{scope===null?'检索：全部可访问资料':'限定 '+scope.length+' 份资料'}{conditions.trim()?' · 已补充条件':''}</span>
     {busy?<button key="cancel" className="btn" type="button" onClick={()=>controller.current?.abort()}>取消检索</button>:<button key="search" className="btn primary" disabled={!question.trim()||!validScope}>开始分析</button>}
    </footer><p className="chat-composer-note">{scope!==null&&!validScope
     ? sourceLoading?'正在核对所选资料…':sourceError?'暂时无法核对所选资料，请在检索设置中重新加载。':scope.length===0?'请在检索设置中选择资料。':missing.size?'所选资料包含已不可用的来源，请在检索设置中移除。':'自选范围最多 100 份，请在检索设置中减少选择。'
     :'会话仅自己可见 · 模型生成前会确认资料与预算'}</p>
   </form>
   <div className="knowledge-conversation" aria-live="polite" aria-busy={busy}>
    {asked&&<h2 className="knowledge-question-bubble">{asked}</h2>}
    {busy&&<div className="kp-loading" role="status"><span className="kp-spinner"/>正在核对权限并检索资料；首次语义检索需要加载本地模型…</div>}
    {error&&<p role="alert" className="kp-error">{error}</p>}
    {answer&&<article className="knowledge-answer" aria-label="本轮回答"><header><span className={'answer-mode '+answer.mode}>{answer.mode==='faq_direct'?'FAQ 精确直答':answer.mode==='rag'?'RAG 综合回答':'检索依据'}</span><small>{answer.mode==='faq_direct'?'正式标准答案 · 本次未调用模型':answer.mode==='rag'?'基于授权原文生成 · 请核对语义支持':'模型尚未调用'}</small></header><FinalAnswerBody text={answer.text} byId={new Map()}/>
     {!!answer.diagnostics.length&&<p className="kp-warning">{answer.diagnostics.map(d=>diagnosticLabels[d]??(d==='conditions_or_conflict'?'需要先确认条件或冲突':d)).join('；')}</p>}
     {answer.citations.length > 0 && <section className="chat-answer-support" aria-label="回答引用">
       <h3>引用依据（{answer.citations.length}）</h3>
       <div className="chat-citation-chips">{answer.citations.map((c,n) =>
         <button key={c.source.sourceId+':'+n} type="button" title={c.title} onClick={()=>openCitation(c)}>
           [{n+1}] {c.source.kind==='faq'?'FAQ':c.source.kind==='wiki'?'Wiki':c.source.kind==='record'?'记录':'文档'}<span>{c.title}</span>
         </button>)}</div>
     </section>}
     {answer.mode!=='faq_direct'&&answer.citations.length>0&&!answer.diagnostics.includes('conditions_or_conflict')&&<div className="answer-next"><p>需要把这些依据整理成完整回答？</p><button className="btn primary" disabled={!!running} onClick={openGeneration}>确认资料与模型后生成</button></div>}
     <details className="answer-process"><summary>本次依据与处理过程</summary>
      {answer.originRootCount!==undefined&&<p>返回 {answer.citations.length} 条依据，涉及 {answer.originRootCount} 个来源链根。相同来源的整理内容不重复计数；来源链数量不代表结论已被证实。</p>}
      <p>{answer.mode==='faq_direct'?'精确问题匹配 → 校验适用条件、反例及来源版本 → 返回唯一正式答案。未运行向量检索、重排或模型生成。':answer.mode==='rag'?'经所选资料检索、原文读取、预算与权限检查后由模型生成；宿主核对了逐字摘录。结论语义仍需人工核对。':answer.diagnostics.includes('conditions_or_conflict')?'精确匹配后发现条件缺失或冲突，已停止自动回答。':'检查资料权限 → 三类知识检索 → 回填可访问原文。模型生成尚未执行。'}</p>
      <div className="answer-evidence">{answer.citations.map((c,n)=><button key={c.source.sourceId+':'+n} onClick={()=>openCitation(c)}><strong>{c.title}</strong><span>{c.excerpt}</span><small>版本 {c.source.revision} · 阅读来源</small></button>)}</div>
     </details>
    </article>}
    {running&&<div className="kp-task-live" role="status">
     <strong>{job.status==='queued'?'模型任务已排队':'模型任务执行中'}</strong>
     <p>{job.cancelRequested?'已请求取消，正在等待任务状态更新。':cancelAction?.id===job.id?cancelAction.message:'可在任务中心继续查看。'}</p>
     <button className="btn" disabled={job.cancelRequested||(cancelAction?.id===job.id&&cancelAction.pending)} onClick={()=>void cancelJob(job.id)}>取消任务</button>
    </div>}
    {jobReadError&&<p className="kp-error" role="alert">{jobReadError} 正在重新读取任务状态。</p>}
    {job?.status==='loading'&&<p role="status">正在读取任务状态…</p>}
    {job?.status==='completed'&&job.result&&'proposalId' in job.result&&<p role="status">任务已完成。<Link to={'/drafts?proposal='+encodeURIComponent(job.result.proposalId)}>打开待审提案</Link></p>}
    {job?.status==='unavailable'&&<p role="status">任务不存在或当前账号无权查看。请到<Link to="/tasks?tab=generation">任务中心</Link>核对。</p>}
    {job?.status==='cancelled'&&<p role="status">模型任务已取消。</p>}
   </div>
   {!asked&&!requestedJob&&<><section className="chat-starters"><h2>试着问一问</h2><div>{examples.map(q=><button key={q} type="button" onClick={()=>{setQuestion(q);document.getElementById('knowledge-question')?.focus();}}><span>{q}</span><span aria-hidden="true">›</span></button>)}</div></section><RecentConversations/><details className="chat-mobile-sources"><summary>浏览最近资料</summary>{context}</details></>}
  </section>
  {docked&&selection?<aside className="chat-context-panel" aria-label="资料与来源面板">{context}<SourceReader selection={selection} docked embedded onClose={()=>setSelection(null)} onOpen={setSelection}/></aside>:<SourceReader selection={selection} docked={false} onClose={()=>setSelection(null)} onOpen={setSelection}/>}
  {generation&&(sourceLoading||sourceError)&&<Modal open title="确认模型回答范围" onClose={()=>setGeneration(false)}>
   {sourceError?<p role="alert">{sourceError} <button onClick={()=>setSourceAttempt(n=>n+1)}>重新加载资料</button></p>:<p role="status">正在读取授权资料…</p>}
   <button onClick={()=>setGeneration(false)}>取消</button>
  </Modal>}
  {generation&&!sourceLoading&&!sourceError&&<GenerationDialog autoPreview={Boolean((asked||question).trim())} kind="answer" question={asked||question} sources={sources} initialSourceIds={scope??[...new Set(answer?.citations.map(c=>c.source.sourceId)??[])]} onClose={()=>setGeneration(false)} onQueued={(id,generatedQuestion)=>{setAsked(generatedQuestion);setJob({id,kind:'answer',status:'queued',progress:0});if(turnId)void apiPost<{turnId:string;threadId:string}>('/api/v2/chat/turns/'+turnId+'/generation',{jobId:id}).then(d=>{setTurnId(d.turnId);setThreadId(d.threadId);try{sessionStorage.setItem(chatKey+'.cursor',JSON.stringify({turnId:d.turnId}));}catch{/* Optional cursor. */}}).catch(e=>setError('任务已排队，可从任务中心或历史查看。'+e.message));}}/>}
 </div>;
}
