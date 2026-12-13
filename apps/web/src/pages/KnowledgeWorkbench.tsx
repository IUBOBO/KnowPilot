import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import type {KnowledgeJobResponse,KnowledgeJobV2,KnowledgeAnswer} from '@knowpilot/shared';
import {notifyDesktopReady} from '../desktop-client.ts';
import {ApiError,apiGet,apiPost,isAbort} from '../api.ts';
import {SourceReader,type ReaderSelection} from '../components/knowledge/SourceReader.tsx';
import {QueryHighlights,QueryMatch} from '../components/evidence/QueryHighlights.tsx';
import {CitationDisclosure} from '../components/evidence/CitationDisclosure.tsx';
import {PaperComparison} from '../components/knowledge/PaperComparison.tsx';
import {LibraryCatalogAnswer} from '../components/knowledge/LibraryCatalogAnswer.tsx';
import {FinalAnswerBody} from './ask/AnswerMarkdown.tsx';
import {QuickAnswerProcess} from './ask/AskProcess.tsx';
import {KnowledgeHistoryPanel} from '../components/knowledge/KnowledgeHistoryPanel.tsx';
import {AskWorkspace} from './ask/AskWorkspace.tsx';
import {QuestionFollowups} from '../components/knowledge/QuestionFollowups.tsx';
type Job={id:string;kind:string;status:string;progress:number;result?:KnowledgeJobV2['result'];errorCode?:string|null;cancelRequested?:boolean};
const diagnosticLabels:Partial<Record<string,string>>={
 source_changed:'来源已更新，请重新检索。', historical_version:'这条历史回答引用了旧版本，可打开原文核对。',
 conditions_or_conflict:'请确认适用条件后继续提问。',
};
type Citation = KnowledgeAnswer['citations'][number];
function citationSelection(citation: Citation, answer: KnowledgeAnswer, searchQuery: string): ReaderSelection {
 return {sourceId:citation.source.sourceId, reference:citation.source, excerpt:citation.excerpt, searchQuery,
   history:answer.diagnostics.includes('historical_version')};
}

export function KnowledgeWorkbench(){
 const [params,setParams]=useSearchParams();
 const [mobileSide,setMobileSide]=useState(false);
 const [asked,setAsked]=useState('');
 const [threadId,setThreadId]=useState<string>();
 const [turnId,setTurnId]=useState<string>();
 const [answer,setAnswer]=useState<KnowledgeAnswer>();
 const [restoring,setRestoring]=useState(true);
 const [error,setError]=useState('');
 const [job,setJob]=useState<Job>();
 const requestedJob=params.get('job');
 const [jobReadError,setJobReadError]=useState('');
 const [cancelAction,setCancelAction]=useState<{id:string;pending:boolean;message:string}>();
 const historyView=params.get('mode')==='followups'?'followups':params.get('mode')==='history'?'history':'current';
 const [selection,setSelection]=useState<ReaderSelection|null>(null);
 const citationTrigger=useRef<HTMLElement|null>(null);
 const historyNav=useRef<HTMLElement>(null);
 const previewTitle=useRef<HTMLElement>(null);
 function openSource(next:ReaderSelection){
  if(!selection&&document.activeElement instanceof HTMLElement)citationTrigger.current=document.activeElement;
  setSelection(next);setMobileSide(true);
 }
 function closePreview(){
  setSelection(null);
  requestAnimationFrame(()=>{
   const trigger=citationTrigger.current;
   if(trigger?.isConnected&&trigger.getClientRects().length)trigger.focus({preventScroll:true});
   else historyNav.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });
 }
 useEffect(()=>{if(selection)previewTitle.current?.focus({preventScroll:true});},[selection]);
 function changeHistoryView(view:'current'|'history'|'followups'){
  setSelection(null);
  const next=new URLSearchParams(params);
  next.delete('history');next.delete('historyQuery');
  if(view==='current')next.delete('mode');else next.set('mode',view);
  setParams(next);
 }
 function resumeTurn(id:string){
  setSelection(null);setMobileSide(false);
  setParams({turn:id});
 }
 useEffect(()=>{
  setSelection(null);
  if(historyView!=='current')setMobileSide(true);
 },[historyView,params.get('history')]);
 const requestedTurn=params.get('turn');
 const requestedReceipt=params.get('receipt');
 useEffect(()=>{
   const ctrl=new AbortController();
   setRestoring(true);setAsked('');setAnswer(undefined);setThreadId(undefined);setTurnId(undefined);
   setSelection(null);setJob(undefined);setError('');setCancelAction(undefined);
   async function restore(){
     if(requestedJob){setJob({id:requestedJob,kind:'answer',status:'loading',progress:0});return;}
     if(requestedReceipt){
       const r=await apiGet<{answer:KnowledgeAnswer}>('/api/v2/qq/receipts/'+encodeURIComponent(requestedReceipt),ctrl.signal);
       if(!ctrl.signal.aborted){setAsked('QQ 问答回执');setAnswer(r.answer);}
     }else if(requestedTurn){
       const d=await apiGet<{question:string;answer:KnowledgeAnswer;threadId:string;turnId:string;jobId?:string;status:string}>(
         '/api/v2/chat/history/'+encodeURIComponent('quick:'+requestedTurn),ctrl.signal);
       if(ctrl.signal.aborted)return;
       setAsked(d.question);setAnswer(d.answer);setThreadId(d.threadId);setTurnId(d.turnId);
       if(d.jobId&&['queued','running'].includes(d.status))setJob({id:d.jobId,status:d.status,kind:'answer',progress:0});
     }
   }
   void restore().catch(e=>{if(!ctrl.signal.aborted)setError(e.message);})
     .finally(()=>{if(!ctrl.signal.aborted)setRestoring(false);});
   return ()=>ctrl.abort();
 },[requestedJob,requestedReceipt,requestedTurn]);
 useEffect(()=>{
   const onDeleted=(event:Event)=>{
     if((event as CustomEvent<{turnId:string}>).detail?.turnId===requestedTurn)setParams({mode:'history'},{replace:true});
   };
   window.addEventListener('knowpilot:quick-turn-deleted',onDeleted);
   return ()=>window.removeEventListener('knowpilot:quick-turn-deleted',onDeleted);
 },[requestedTurn,setParams]);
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
     if(document.hidden)notifyDesktopReady(current.id);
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
 },[pollingId]);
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
 const running=job&&['queued','running'].includes(job.status);
 function openCitation(citation: Citation){
  if(answer)openSource(citationSelection(citation,answer,asked));
 }
 const notices=answer?.diagnostics.map(key=>diagnosticLabels[key]).filter(Boolean)??[];
 const sidebar=<>
  <div hidden={selection!==null} className="knowledge-history">
   <nav ref={historyNav} className="research-side-tabs" aria-label="会话记录">
    <button type="button" aria-pressed={historyView==='current'} onClick={()=>changeHistoryView('current')}>当前会话</button>
    <button type="button" aria-pressed={historyView==='history'} onClick={()=>changeHistoryView('history')}>历史对话</button>
    <button type="button" aria-pressed={historyView==='followups'} onClick={()=>changeHistoryView('followups')}>我的跟进</button>
   </nav>
   <div className="research-side-body">
    {historyView==='followups'?<QuestionFollowups onOpenSource={openSource}/>:<KnowledgeHistoryPanel view={historyView} threadId={threadId} turnId={turnId}
     busy={restoring} refresh={answer} initialId={params.get('history')} initialQuery={params.get('historyQuery')??''} onResumeTurn={resumeTurn} onOpenSource={openSource}/>}
   </div>
  </div>
  {selection&&<div className="knowledge-preview">
   <header><strong ref={previewTitle} tabIndex={-1}>原文预览</strong><button className="link-btn" type="button" onClick={closePreview}>
    返回{historyView==='current'?'当前会话':historyView==='followups'?'我的跟进':'历史对话'}</button></header>
   <SourceReader selection={selection} docked contentOnly onClose={closePreview} onOpen={openSource}/>
  </div>}
 </>;
 return <AskWorkspace retrieval sidebar={sidebar} mobileSide={mobileSide} onMobileChange={setMobileSide}>
  <div className={'knowledge-main workbench-main'+(asked?' has-conversation':'')}>
   <div className="knowledge-conversation" aria-live="polite" aria-busy={restoring}>
    {asked&&<h2 className="knowledge-question-bubble">{asked}</h2>}
    {restoring&&<p role="status" className="dim">正在恢复当前会话…</p>}
    {error&&<p role="alert" className="kp-error">{error}</p>}
    {answer&&<QueryHighlights query={asked}><article className="knowledge-answer" aria-label="本轮回答">
     {answer.timing && <QuickAnswerProcess timing={answer.timing}/>}
     {answer.catalog ? <>
       <header><span className="answer-mode">资料清单</span></header>
       <LibraryCatalogAnswer catalog={answer.catalog} summary={answer.text} onOpen={openSource}/>
     </> : <>
     <header><span className={'answer-mode '+answer.mode}>{answer.mode==='rag'?'综合回答':'检索结果'}</span><small>{answer.mode==='rag'?'基于授权原文生成 · 请核对语义支持':'模型尚未调用'}</small></header>{answer.paperComparison?<PaperComparison answer={answer} onOpen={openCitation}/>:<FinalAnswerBody text={answer.text} byId={new Map()}/>}
     {notices.length>0&&<p className="dim">{notices.join(' ')}</p>}
     {answer.citations.length > 0 && <section className="chat-answer-support" aria-label="回答引用">
       <CitationDisclosure key={turnId??requestedReceipt??requestedJob} count={answer.citations.length}>
       <div className="retrieval-hits">{answer.citations.map((c,n) =>
         <button key={c.source.sourceId+':'+n} type="button" title={c.title} aria-pressed={selection?.reference===c.source} onClick={()=>openCitation(c)}>
           <span className="retrieval-hit-index">{n+1}</span>
           <span className="retrieval-hit-copy"><strong><QueryMatch text={c.title}/></strong><span><QueryMatch text={c.excerpt}/></span></span>
           <span className="retrieval-hit-kind">{c.source.kind==='document'&&c.source.locator.page
             ? `第 ${c.source.locator.page} 页` : c.source.kind==='record'?'记录':'资料'}</span>
         </button>)}</div>
       </CitationDisclosure>
     </section>}
     </>}
     {turnId&&<Link className="btn" to={'/workbench?new=1&fromTurn='+encodeURIComponent(turnId)}>从这轮继续研究</Link>}
     {turnId&&<QuestionFollowups key={turnId} turnId={turnId} openId={params.get('watch')} onOpenSource={openSource}/>}
    </article></QueryHighlights>}
    {running&&<div className="kp-task-live" role="status">
     <strong>{job.status==='queued'?'模型任务已排队':'模型任务执行中'}</strong>
     {(job.cancelRequested || cancelAction?.id === job.id) &&
       <p>{job.cancelRequested ? '已请求取消，正在等待任务状态更新。' : cancelAction?.message}</p>}
     <Link className="btn" to={'/tasks?job='+encodeURIComponent(job.id)}>在任务中心查看</Link>
     <button className="btn" disabled={job.cancelRequested||(cancelAction?.id===job.id&&cancelAction.pending)} onClick={()=>void cancelJob(job.id)}>取消任务</button>
    </div>}
    {jobReadError&&<p className="kp-error" role="alert">{jobReadError} 正在重新读取任务状态。</p>}
    {job?.status==='loading'&&<p role="status">正在读取任务状态…</p>}
    {job?.status==='unavailable'&&<p role="status">任务不存在或当前账号无权查看。请到<Link to="/tasks?tab=generation">任务中心</Link>核对。</p>}
    {job?.status==='cancelled'&&<p role="status">模型任务已取消。</p>}
   </div>
  </div>
  </AskWorkspace>;
}
