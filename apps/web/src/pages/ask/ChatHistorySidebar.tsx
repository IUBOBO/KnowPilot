import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import type {AskRecordSource,AskResponse,ChatHistoryGroup,ChatHistoryItem,ChatHistoryResponse,Citation} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort} from '../../api.ts';
import {useAuth} from '../../auth.tsx';
import {readAskSession,type AskTabTurn} from '../../ask-session.ts';
import {selectedWorkspace} from '../../workspace-selection.ts';
import {AskItem} from '../../components/knowledge/HistoryRecord.tsx';
import type {ReaderSelection} from '../../components/knowledge/SourceReader.tsx';
import {FinalAnswerBody} from './AnswerMarkdown.tsx';
import {historyDetail,historyUrl,type HistoryDetail} from './history-data.ts';
import './history-sidebar.css';

export type HistorySourceActions={
  onOpenSource:(source:ReaderSelection)=>void;
  onOpenCitation:(response:AskResponse,citation:Citation)=>void;
  onOpenLegacy?:(source:AskRecordSource,runId:string)=>boolean;
};
const states:Record<string,string>={completed:'已完成',verified:'已完成',partial:'部分完成',interrupted:'已中断',ok:'已完成',queued:'排队中',running:'执行中',failed:'未完成',paused:'已暂停',admitted:'待执行',cancelled:'已停止',imported:'已归档'};
const stateLabel=(value:string)=>states[value]??value;
const formatTime=(value:string)=>new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function usePage<T>(url:string|null,refresh?:unknown){
  const [page,setPage]=useState<{url:string;data?:T;error?:string}>();
  useEffect(()=>{
    if(!url)return;
    const ctrl=new AbortController();
    void apiGet<T>(url,ctrl.signal).then(data=>{if(!ctrl.signal.aborted)setPage({url,data});})
      .catch(e=>{if(!isAbort(e)&&!ctrl.signal.aborted)setPage({url,error:(e as Error).message});});
    return ()=>ctrl.abort();
  },[url,refresh]);
  return page?.url===url?page:undefined;
}
function Pager({offset,hasMore,onChange}:{offset:number;hasMore:boolean;onChange:(n:number)=>void}){
  if(!offset&&!hasMore)return null;
  return <div className="kp-actions"><button className="btn" disabled={!offset} onClick={()=>onChange(Math.max(0,offset-30))}>上一页</button>
    <button className="btn" disabled={!hasMore} onClick={()=>onChange(offset+30)}>下一页</button></div>;
}
export function HistoryBody({detail,onOpenSource,onOpenCitation,onOpenLegacy}:HistorySourceActions&{detail:HistoryDetail}){
  const response=detail.response;
  const citations=new Map(response?.answer.citations.map(c=>[c.id,c]));
  return <article className="history-side-detail"><h3>{detail.question}</h3>
    {detail.answer?.diagnostics.includes('historical_version')&&<p className="kp-warning">这条回答引用了历史版本。</p>}
    {detail.notice&&<p className="dim">{detail.notice}</p>}
    {detail.record&&!response&&<ul className="ask-list"><AskItem record={detail.record} preview={detail.record.answerPreview} showQuestion={false}
      onSource={source=>{if(source.source){onOpenSource({sourceId:source.source.sourceId,reference:source.source,history:true});return true;}return onOpenLegacy?.(source,detail.record!.runId)??false;}}/></ul>}
    {(response||!detail.record?.answerPreview)&&<FinalAnswerBody text={response?.answer.answer??detail.answer?.text??detail.text??''} byId={citations}
      {...(response?{citationOpen:{runId:response.runId,onOpenEvidence:request=>{
        const citation=citations.get(request.citation?.citationId??'');if(!citation)return false;
        onOpenCitation(response,citation);return true;
      }}}:{})}/>}
    {response?.answer.citations.map(c=><button className="history-source" key={c.id} onClick={()=>onOpenCitation(response,c)}>
      {c.sourceType==='document'?c.documentTitle:c.sourceType==='knowledge'?c.title:c.recordTitle}</button>)}
    {detail.answer?.citations.map((c,i)=><button className="history-source" key={i} onClick={()=>onOpenSource({sourceId:c.source.sourceId,reference:c.source,history:true,excerpt:c.excerpt})}>{c.title} · 版本 {c.source.revision}</button>)}
  </article>;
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
  const page=usePage<ChatHistoryResponse>(historyUrl(30,offset,'thread:'+threadId),refresh);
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
    <Pager offset={offset} hasMore={!!page?.data?.hasMore} onChange={setOffset}/>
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
  current:ReactNode;initialRange?:'current'|'all';initialId?:string|undefined|null;busy:boolean;
  onContinue:(thread:string)=>void|Promise<void>;
}
export function ChatHistorySidebar({current,initialRange='current',initialId,busy,onContinue,...actions}:SidebarProps){
  const [range,setRange]=useState(initialRange),[group,setGroup]=useState<string|null>(null),[id,setId]=useState<string|null>(initialId??null);
  const [input,setInput]=useState(''),[query,setQuery]=useState(''),[offset,setOffset]=useState(0),[rowOffset,setRowOffset]=useState(0);
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[continuing,setContinuing]=useState(false);
  useEffect(()=>{setRange(initialId?'all':initialRange);setId(initialId??null);setGroup(null);setRowOffset(0);},[initialId,initialRange]);
  const groups=usePage<{items:ChatHistoryGroup[];hasMore:boolean}>(range==='all'&&!group&&!id?historyUrl(30,offset,null,query):null,revision);
  const rows=usePage<ChatHistoryResponse>(range==='all'&&group&&!id?historyUrl(30,rowOffset,group):null);
  const detail=usePage<HistoryDetail>(id&&range==='all'?'/api/v2/chat/history/'+encodeURIComponent(id):null);
  async function resume(thread:string){setContinuing(true);setError('');try{await onContinue(thread);setRange('current');setId(null);setGroup(null);}catch(e){setError((e as Error).message);}finally{setContinuing(false);}}
  return <section className="history-side"><nav className="kp-tabs" aria-label="历史范围">
    <button className={range==='current'?'active':''} aria-current={range==='current'?'page':undefined} onClick={()=>setRange('current')}>当前会话</button>
    <button className={range==='all'?'active':''} aria-current={range==='all'?'page':undefined} onClick={()=>setRange('all')}>全部历史</button></nav>
    {range==='current'?current:<>
      {id||group?<button type="button" className="link-btn history-side-back" onClick={()=>{if(id)setId(null);else setGroup(null);setError('');}}>← {id&&group?'返回会话轮次':'返回全部历史'}</button>
      :<form className="history-side-search" onSubmit={event=>{event.preventDefault();setQuery(input.trim());setOffset(0);}}>
        <input value={input} onChange={event=>setInput(event.target.value)} placeholder="搜索历史问题…" aria-label="搜索历史问题"/><button className="btn">搜索</button></form>}
      {(error||groups?.error||rows?.error||detail?.error)&&<p role="alert">{error||groups?.error||rows?.error||detail?.error}</p>}
      {id?detail?.data?<><HistoryBody detail={detail.data} {...actions}/>
        {detail.data.kind==='analysis'&&detail.data.threadId&&<button className="btn" disabled={busy||continuing} onClick={()=>void resume(detail.data!.threadId!)}>回到此会话继续提问</button>}
        {!busy&&detail.data.turnId&&<Link className="btn" to={'/workbench?turn='+encodeURIComponent(detail.data.turnId)}>回到此会话继续提问</Link>}
        {!busy&&detail.data.topicId&&<Link className="btn" to={'/workbench?mode=deep&topic='+encodeURIComponent(detail.data.topicId)+'&run='+encodeURIComponent(detail.data.runId??'')}>打开原研究主题</Link>}</>:!detail?.error&&<p role="status">正在读取记录…</p>
      :group?<div className="history-side-list">{rows?.data?.items.map(item=><button key={item.id} className="history-side-item" onClick={()=>setId(item.id)}>
        <strong>{item.question}</strong><small>{stateLabel(item.status)} · {formatTime(item.createdAt)}</small></button>)}
        {!rows&&<p role="status">正在读取轮次…</p>}<Pager offset={rowOffset} hasMore={!!rows?.data?.hasMore} onChange={setRowOffset}/></div>
      :<div className="history-side-list">{groups?.data?.items.map(item=><button key={item.id} className="history-side-item" onClick={()=>{setGroup(item.id);setRowOffset(0);if(item.count===1)setId(item.latestId);}}>
        <strong>{item.title}</strong><small>{item.id.startsWith('topic:')?'课题旧记录 · ':''}{item.count} 轮 · {formatTime(item.latestAt)}</small></button>)}
        {!groups&&<p className="dim" role="status">正在读取历史…</p>}{groups?.data&&!groups.data.items.length&&<p className="dim">没有匹配的历史会话。</p>}
        <Pager offset={offset} hasMore={!!groups?.data?.hasMore} onChange={setOffset}/><LocalImport onImported={()=>setRevision(n=>n+1)}/></div>}
    </>}
  </section>;
}
