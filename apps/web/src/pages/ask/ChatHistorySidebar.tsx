import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {QueryHighlights} from '../../components/evidence/QueryHighlights.tsx';
import {CitationDisclosure} from '../../components/evidence/CitationDisclosure.tsx';
import type {AskRecordSource,AskResponse,ChatHistoryItem,ChatHistoryResponse,Citation} from '@knowpilot/shared';
import {apiDelete,apiGet,apiPost,isAbort} from '../../api.ts';
import {useAuth} from '../../auth.tsx';
import {readAskSession,type AskTabTurn} from '../../ask-session.ts';
import {selectedWorkspace} from '../../workspace-selection.ts';
import {AskItem} from '../../components/knowledge/HistoryRecord.tsx';
import {LibraryCatalogAnswer} from '../../components/knowledge/LibraryCatalogAnswer.tsx';
import {QuickAnswerProcess} from './AskProcess.tsx';
import type {ReaderSelection} from '../../components/knowledge/SourceReader.tsx';
import {FinalAnswerBody} from './AnswerMarkdown.tsx';
import {citationPosition, citationTitle} from './citation-sources.ts';
import {historyDetail,historyUrl,historySearchUrl,type HistoryDetail} from './history-data.ts';
import './history-sidebar.css';
import {HistoryPreference} from './HistoryPreference.tsx';

export type HistorySourceActions={
  onOpenSource:(source:ReaderSelection)=>void;
  onOpenCitation:(response:AskResponse,citation:Citation)=>void;
  onOpenLegacy?:(source:AskRecordSource,runId:string)=>boolean;
};
const states:Record<string,string>={completed:'已完成',verified:'已完成',partial:'部分完成',interrupted:'已中断',ok:'已完成',queued:'排队中',running:'执行中',failed:'未完成',paused:'已暂停',admitted:'待执行',cancelled:'已停止',imported:'已归档'};
export const stateLabel=(value:string)=>states[value]??value;
export const formatTime=(value:string)=>new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
export function useHistoryPage<T>(url:string|null,refresh?:unknown){
  const request=useMemo(()=>({url,refresh}),[url,refresh]);
  const [page,setPage]=useState<{request:typeof request;data?:T;error?:string}>();
  useEffect(()=>{
    if(!request.url)return;
    const ctrl=new AbortController();
    void apiGet<T>(request.url,ctrl.signal,{cache:'no-store'}).then(data=>{if(!ctrl.signal.aborted)setPage({request,data});})
      .catch(e=>{if(!isAbort(e)&&!ctrl.signal.aborted)setPage({request,error:(e as Error).message});});
    return ()=>ctrl.abort();
  },[request]);
  return page?.request===request?page:undefined;
}
export function HistoryPager({offset,hasMore,onChange}:{offset:number;hasMore:boolean;onChange:(n:number)=>void}){
  if(!offset&&!hasMore)return null;
  return <div className="kp-actions"><button className="btn" disabled={!offset} onClick={()=>onChange(Math.max(0,offset-30))}>上一页</button>
    <button className="btn" disabled={!hasMore} onClick={()=>onChange(offset+30)}>下一页</button></div>;
}
export function HistoryBody({detail,onOpenSource,onOpenCitation,onOpenLegacy}:HistorySourceActions&{detail:HistoryDetail}){
  const response=detail.response;
  const citations=new Map(response?.answer.citations.map(c=>[c.id,c]));
  return <article className="history-side-detail"><h3>{detail.question}</h3>
    {detail.answer?.timing && <QuickAnswerProcess timing={detail.answer.timing}/>}
    {detail.answer?.diagnostics.includes('historical_version')&&<p className="kp-warning">这条回答引用了历史版本。</p>}
    {detail.notice&&<p className="dim">{detail.notice}</p>}
    {detail.record&&!response&&<ul className="ask-list"><AskItem record={detail.record} preview={detail.record.answerPreview} showQuestion={false}
      onSource={source=>{if(source.source){onOpenSource({sourceId:source.source.sourceId,reference:source.source,history:true,searchQuery:detail.question});return true;}return onOpenLegacy?.(source,detail.record!.runId)??false;}}/></ul>}
    {detail.answer?.catalog
      ? <LibraryCatalogAnswer catalog={detail.answer.catalog} summary={detail.answer.text} onOpen={onOpenSource}/>
      : (response||!detail.record?.answerPreview)&&<QueryHighlights query={detail.question}><FinalAnswerBody text={response?.answer.answer??detail.answer?.text??detail.text??''} byId={citations}
      {...(response?{citationOpen:{runId:response.runId,onOpenEvidence:request=>{
        const citation=citations.get(request.citation?.citationId??'');if(!citation)return false;
        onOpenCitation(response,citation);return true;
      }}}:{})}/></QueryHighlights>}
    <CitationDisclosure key={response?.runId??detail.turnId??detail.question}
      count={response?.answer.citations.length??detail.answer?.citations.length??0}>
      {response ? response.answer.citations.map(c=>{
        const position=citationPosition(c);
        return <button type="button" className="history-source" key={c.id} onClick={()=>onOpenCitation(response,c)}>
          [{c.id.slice(1)}] {citationTitle(c)}{position && ` · ${position}`}</button>;
      })
        : detail.answer?.citations.map((c,i)=><button type="button" className="history-source" key={i}
          onClick={()=>onOpenSource({sourceId:c.source.sourceId,reference:c.source,history:true,excerpt:c.excerpt,searchQuery:detail.question})}>
          [{i+1}] {c.title} · 版本 {c.source.revision}{c.source.kind==='document'&&c.source.locator.page&&` · 第 ${c.source.locator.page} 页`}</button>)}
    </CitationDisclosure>
  </article>;
}
interface RelatedQuestion {id:string;question:string;createdAt:string;reason:string}
export function HistoryTurnActions({id,detail,busy,onSelect,onDeleted}:{
  id:string;detail:HistoryDetail;busy:boolean;onSelect:(id:string)=>void;onDeleted:()=>void;
}){
  const [related,setRelated]=useState(false),[confirm,setConfirm]=useState(false);
  const [deleting,setDeleting]=useState(false),[error,setError]=useState('');
  const page=useHistoryPage<{items:RelatedQuestion[]}>(related?'/api/v2/chat/history/'+encodeURIComponent(id)+'/related':null);
  async function remove(){
    if(!detail.turnId||busy||deleting)return;
    setDeleting(true);setError('');
    try{
      await apiDelete('/api/v2/chat/history/'+encodeURIComponent(id));
      window.dispatchEvent(new CustomEvent('knowpilot:quick-turn-deleted',{detail:{turnId:detail.turnId,question:detail.question}}));
      onDeleted();
    }catch(e){setError((e as Error).message);setDeleting(false);}
  }
  return <div className="history-turn-actions">
    <button type="button" className="link-btn" aria-expanded={related} onClick={()=>setRelated(show=>!show)}>相关问题</button>
    {related&&<div className="history-side-list" aria-label="相关历史问题">
      {!page&&<p role="status">正在查找…</p>}
      {page?.error&&<p role="alert">{page.error}</p>}
      {page?.data&&!page.data.items.length&&<p className="dim">还没有相关的历史提问。</p>}
      {page?.data?.items.map(item=><button className="history-side-item" key={item.id} onClick={()=>onSelect(item.id)}>
        <strong>{item.question}</strong><small>{item.reason} · {formatTime(item.createdAt)}</small></button>)}
    </div>}
    {detail.kind==='quick'&&detail.turnId&&!busy&&<div>
      {confirm?<><p>删除本轮问题、回答及其跟进记录？</p>
        <button className="btn" disabled={deleting} onClick={()=>void remove()}>确认删除</button>{' '}
        <button className="btn" disabled={deleting} onClick={()=>setConfirm(false)}>取消</button></>:
        <button type="button" className="link-btn" onClick={()=>setConfirm(true)}>删除这轮记录</button>}
      {error&&<p role="alert">{error}</p>}
    </div>}
  </div>;
}
interface CurrentProps extends HistorySourceActions{
  threadId:string;turns:readonly AskTabTurn[];refresh?:unknown;selectedRunId?:string|undefined;
  onSelect:(turn:AskTabTurn)=>void;onClear?:()=>void;busy:boolean;
}
export function CurrentAnalysisHistory({threadId,turns,refresh,selectedRunId,onSelect,onClear,busy,onOpenSource,onOpenCitation}:CurrentProps){
  const [offset,setOffset]=useState(0),[preview,setPreview]=useState<HistoryDetail|null>(null),[error,setError]=useState('');
  const [selected,setSelected]=useState('');const pending=useRef<AbortController|null>(null);
  const busyNow=useRef(busy);busyNow.current=busy;
  useEffect(()=>{setOffset(0);setSelected('');setPreview(null);setError('');return()=>pending.current?.abort();},[threadId]);
  const page=useHistoryPage<ChatHistoryResponse>(historyUrl(30,offset,'thread:'+threadId),refresh);
  const rows=page?.data?.items??[];
  const cached=offset?[]:turns.toReversed().filter(t=>!t.analysisThreadId);
  async function open(item:ChatHistoryItem){
    pending.current?.abort();const ctrl=new AbortController();pending.current=ctrl;setError('');setSelected(item.id);
    try{const detail=await historyDetail(item.id,ctrl.signal);if(ctrl.signal.aborted)return;
      if(!busyNow.current&&detail.response){onSelect({question:detail.question,response:detail.response,analysisThreadId:threadId});}
      else setPreview(detail);
    }catch(e){if(!isAbort(e))setError((e as Error).message);}
  }
  if(preview)return <><button className="btn" onClick={()=>setPreview(null)}>返回当前会话</button><HistoryBody detail={preview} onOpenSource={onOpenSource} onOpenCitation={onOpenCitation}/></>;
  return <section className="history-side-list" aria-label="当前会话轮次">
    {(error||page?.error)&&<p role="alert">{error||page?.error}</p>}
    {!page&&!cached.length&&<p className="dim" role="status">正在读取会话…</p>}
    {page?.data&&!rows.length&&!cached.length&&<p className="dim">这次会话还没有提问。</p>}
    {rows.map(item=><button type="button" key={item.id} aria-current={(item.runId?selectedRunId===item.runId:selected===item.id)?'true':undefined} className="history-side-item" onClick={()=>void open(item)}>
      <strong>{item.question}</strong><small>{stateLabel(item.status)} · {formatTime(item.createdAt)}</small></button>)}
    {cached.map(turn=><button type="button" key={turn.response.runId} className="history-side-item" aria-current={selectedRunId===turn.response.runId?'true':undefined}
      onClick={()=>busy?setPreview({kind:'legacy',question:turn.question,response:turn.response}):onSelect(turn)}><strong>{turn.question}</strong></button>)}
    <HistoryPager offset={offset} hasMore={!!page?.data?.hasMore} onChange={setOffset}/>
    {!!turns.length&&onClear&&<button type="button" className="link-btn" disabled={busy} onClick={onClear}>清除追问上下文</button>}
  </section>;
}
function LocalImport({onImported}:{onImported:()=>void}){
  const {user}=useAuth();const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  async function run(){
    if(!user)return;setBusy(true);
    try{
      let quick:unknown;try{const old=JSON.parse(sessionStorage.getItem('knowpilot.knowledge.chat.'+user.id+'.'+selectedWorkspace())??'null');
        if(old?.asked&&old?.answer)quick={question:old.asked,answer:old.answer};}catch{/* Optional older browser snapshot. */}
      const legacy=readAskSession(user.id+':'+user.role).filter(t=>!t.analysisThreadId);
      if(!quick&&!legacy.length){setMessage('本浏览器没有可导入的临时问答。');return;}
      const result=await apiPost<{imported:number;skipped:number}>('/api/v2/chat/import',{...(quick?{quick}:{}),legacy});
      setMessage('已导入 '+result.imported+' 条，跳过 '+result.skipped+' 条。');onImported();
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  return <details><summary>历史管理</summary><button className="btn" disabled={busy} onClick={()=>void run()}>导入本机临时记录</button>{message&&<p role="status">{message}</p>}</details>;
}
interface SidebarProps extends HistorySourceActions{
  current:ReactNode;initialQuery?:string;initialRange?:'current'|'all';initialId?:string|undefined|null;busy:boolean;
  onContinue:(thread:string,id?:string,runId?:string)=>void|Promise<void>;
}
export function ChatHistorySidebar({current,initialRange='current',initialId,initialQuery='',busy,onContinue,...actions}:SidebarProps){
  const [range,setRange]=useState(initialId?'all':initialRange);
  useEffect(()=>setRange(initialId?'all':initialRange),[initialId,initialRange,initialQuery]);
  return <section className="history-side"><nav className="kp-tabs" aria-label="历史范围">
    <button className={range==='current'?'active':''} aria-current={range==='current'?'page':undefined} onClick={()=>setRange('current')}>当前会话</button>
    <button className={range==='all'?'active':''} aria-current={range==='all'?'page':undefined} onClick={()=>setRange('all')}>全部历史</button></nav>
    {range==='current'?current:<HistoryArchive key={JSON.stringify([initialId,initialQuery])} initialId={initialId} initialQuery={initialQuery} busy={busy}
      onContinue={async (thread,id,runId)=>{await onContinue(thread,id,runId);setRange('current');}} {...actions}/>}
  </section>;
}

interface ArchiveProps extends HistorySourceActions {
  initialId?:string|null|undefined; initialQuery?:string|undefined; busy:boolean;
  onContinue?:(thread:string,id?:string,runId?:string)=>void|Promise<void>;
  onResumeTurn?:((turn:string)=>void)|undefined;
}
function historyDay(value:string,now=new Date()){
  const date=new Date(value);
  if(date.toDateString()===now.toDateString())return '今天';
  const yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
  return date.toDateString()===yesterday.toDateString()?'昨天':'更早';
}
export function HistoryArchive({initialId,initialQuery='',busy,onContinue,onResumeTurn,...actions}:ArchiveProps){
  const {user}=useAuth();
  const [id,setId]=useState<string|null>(initialId??null);
  const [input,setInput]=useState(initialQuery),[query,setQuery]=useState(initialQuery),[offset,setOffset]=useState(0);
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[continuing,setContinuing]=useState(false);
  const rows=useHistoryPage<ChatHistoryResponse>(id?null:historySearchUrl(query,offset),revision);
  const detail=useHistoryPage<HistoryDetail>(id?'/api/v2/chat/history/'+encodeURIComponent(id):null);
  const data=detail?.data;
  const runnable=data?.topicId&&data.runId&&['paused','failed','admitted','running'].includes(data.status??'');
  const resumeQuick=data?.turnId&&data.status!=='failed'&&(!data.status||data.status==='completed');
  async function resume(thread:string,runId?:string){setContinuing(true);setError('');try{await onContinue?.(thread,id??undefined,runId);}catch(e){setError((e as Error).message);}finally{setContinuing(false);}}
  return <section className="history-side" aria-label="历史会话">
      {id?<button type="button" className="link-btn history-side-back" onClick={()=>{setId(null);setError('');}}>← 返回全部历史</button>
      :<form className="history-side-search" onSubmit={event=>{event.preventDefault();setQuery(input.trim());setOffset(0);}}>
        <input value={input} onChange={event=>setInput(event.target.value)} placeholder="搜索历史问题…" aria-label="搜索历史问题"/><button className="btn">搜索</button></form>}
      {!id&&<HistoryPreference onChanged={()=>{setOffset(0);setRevision(n=>n+1);}}/>}
      {(error||rows?.error||detail?.error)&&<p role="alert">{error||rows?.error||detail?.error}</p>}
      {id?detail?.data?<><HistoryBody detail={detail.data} {...actions}/>
        <HistoryTurnActions key={id} id={id} detail={detail.data} busy={busy} onSelect={setId}
          onDeleted={()=>{setId(null);setOffset(0);setRevision(n=>n+1);}}/>
        {detail.data.kind==='analysis'&&detail.data.threadId&&onContinue&&<button className="btn" disabled={busy||continuing} onClick={()=>void resume(detail.data!.threadId!,detail.data!.response?.runId)}>回到此会话继续提问</button>}
        {!busy&&resumeQuick&&detail.data.turnId&&(onResumeTurn?<button className="btn" onClick={()=>onResumeTurn(detail.data!.turnId!)}>回到此会话继续提问</button>:
          <Link className="btn" to={'/workbench?new=1&fromTurn='+encodeURIComponent(detail.data.turnId)}>从这轮继续研究</Link>)}
        {!busy&&runnable&&<Link className="btn" to={'/workbench?mode=deep&run='+encodeURIComponent(detail.data.runId!)}>查看运行</Link>}
        {!busy&&!resumeQuick&&!runnable&&!(detail.data.kind==='analysis'&&onContinue)&&<Link className="btn" to="/workbench"
          state={{historyDraft:{ownerId:user?.id,workspace:selectedWorkspace(),question:detail.data.question}}}>以此问题重新检索</Link>}</>:!detail?.error&&<p role="status">正在读取记录…</p>
      :<div className="history-side-list">{rows?.data?.items.map((item,index,items)=>{
        const day=historyDay(item.createdAt);
        return <div key={item.id} className="history-day-row">
          {(!index||day!==historyDay(items[index-1]!.createdAt))&&<h3>{day}</h3>}
          <button type="button" className="history-side-item" onClick={()=>setId(item.id)}>
            <strong>{item.question}</strong><small>{stateLabel(item.status)} · {formatTime(item.createdAt)}</small>
          </button>
        </div>;
      })}
        {!rows&&<p className="dim" role="status">正在读取历史…</p>}{rows?.data&&!rows.data.items.length&&<p className="dim">没有匹配的历史问题。</p>}
        <HistoryPager offset={offset} hasMore={!!rows?.data?.hasMore} onChange={setOffset}/><LocalImport onImported={()=>setRevision(n=>n+1)}/></div>}

  </section>;
}
