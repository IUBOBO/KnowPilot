import {useEffect,useRef,useState} from 'react';
import type {FeedbackView,MentorFeedback} from '@knowpilot/shared';
import {useAuth} from '../auth.tsx';
import {apiGet,apiPost,isAbort,toApiError} from '../api.ts';

export function MentorFeedbackPanel({occ,owner,version}:{occ:string;owner:string;version:string}){
  const url='/api/v1/meetings/'+[occ,'feedback',owner,version].map(encodeURIComponent).join('/');
  const {user}=useAuth(),lock=useRef(false),manualKey=useRef({text:'',id:''});
  const [view,setView]=useState<FeedbackView>(),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  const [manual,setManual]=useState(''),[source,setSource]=useState(''),[line,setLine]=useState('');
  const [speaker,setSpeaker]=useState(false),[consent,setConsent]=useState(false);
  useEffect(()=>{const ac=new AbortController();
    apiGet<FeedbackView>(url,ac.signal).then(d=>{if(!ac.signal.aborted){setView(d);setError('');}}).catch(e=>{if(!isAbort(e)){setView(undefined);setError(toApiError(e).message);}});
    return ()=>ac.abort();},[url,reload]);
  async function write(body:Record<string,unknown>,msg:string,extract=false){
    if(lock.current)return false;
    lock.current=true;setBusy(true);setError('');setMessage('');
    try{setView(await apiPost<FeedbackView>(url+(extract?'/extract':''),body));setMessage(msg);return true;}
    catch(e){const f=toApiError(e);setError(f.message);if(['not_found','unauthenticated','permission_denied'].includes(f.body.error.code))setView(undefined);return false;}
    finally{lock.current=false;setBusy(false);}
  }
  const selected=view?.sources.find(s=>s.key===source);
  function resetConsent(){setConsent(false);setSpeaker(false);}
  return <section><h3>导师反馈</h3>
    {error&&<p className="notice err" role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>重新读取反馈</button></p>}
    {message&&<p role="status">{message}</p>}
    {!view&&!error&&<p>正在读取反馈…</p>}
    {view&&<>{view.entries.length===0&&<p>本版记录暂无可见反馈。</p>}
    {view.entries.map(entry=><FeedbackEntry key={entry.id} entry={entry} edit={view.canWrite&&entry.authorId===user?.id} busy={busy} write={write}/>)}
    {view.canWrite&&<fieldset disabled={busy}><legend>录入本人反馈</legend>
      <label>正式反馈<textarea value={manual} maxLength={2000} onChange={e=>setManual(e.target.value)}/></label>
      <button disabled={!manual.trim()} onClick={async()=>{
        if(manualKey.current.text!==manual)manualKey.current={text:manual,id:crypto.randomUUID()};
        if(await write({action:'manual',text:manual,requestId:manualKey.current.id},'正式反馈已保存，学生可见。'))setManual('');
      }}>确认发布手写反馈</button>
      <details><summary>从带说话人的转写提取候选</summary>
      {!view.destination||!view.model?<p>模型未配置，可手动录入。</p>:<>
        <label>发言来源<select value={source} onChange={e=>{setSource(e.target.value);resetConsent();}}>
          <option value="">粘贴一条带本人标签的原话</option>{view.sources.map(s=><option key={s.key} value={s.key}>{s.title} · {s.speaker} · {s.text.slice(0,40)}</option>)}
        </select></label>
        {selected?<blockquote>{selected.speaker}：{selected.text}</blockquote>:<label>本人转写原文<textarea maxLength={1300} value={line} onChange={e=>{setLine(e.target.value);resetConsent();}} placeholder={view.speaker+'：发言原文'}/></label>}
        <label><input type="checkbox" checked={speaker} onChange={e=>setSpeaker(e.target.checked)}/>我已核对原文及说话人，确认这是我本人的发言。</label>
        <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>同意本次将该条发言发送到 {view.destination} 的 {view.model} 模型。</label>
        <button disabled={!speaker||!consent||(!source&&!line.trim())} onClick={async()=>{
          if(await write({...(source?{materialKey:source}:{transcript:line}),speakerConfirmed:speaker,consent,destination:view.destination,model:view.model},'提取已处理，请核对候选状态。',true)){resetConsent();setLine('');}
        }}>提取待确认反馈</button></>}</details></fieldset>}</>}</section>;
}
function FeedbackEntry({entry,edit,busy,write}:{entry:MentorFeedback;edit:boolean;busy:boolean;
  write:(data:Record<string,unknown>,message:string)=>Promise<boolean>}){
  const latest=entry.versions[0];
  const [action,setAction]=useState(''),[text,setText]=useState(''),[reason,setReason]=useState('');
  function start(next:string){setAction(next);setText(latest?.text??entry.candidate??'');setReason('');}
  return <article><h4>{entry.authorName} · {entry.status==='confirmed'?'正式反馈':entry.status==='pending'?'待导师确认':'已驳回'}</h4>
    <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{latest?.text??entry.candidate}</p>
    {entry.rejection&&<p>驳回原因 · {entry.rejection}</p>}
    {entry.source&&<details><summary>发言来源 · {entry.source.title}{entry.source.page!==null?' · 第 '+entry.source.page+' 页':''}</summary>
      <p>片段 {entry.source.block+1} · 位置 {entry.source.offset}{entry.source.section.length?' · '+entry.source.section.join(' / '):''}</p>
      <p>说话人 · {entry.source.speaker}</p>{entry.source.text&&<blockquote>{entry.source.text}</blockquote>}{entry.candidate&&<p>最初提取 · {entry.candidateOffset===null?'原始位置未记录':'位置 '+entry.candidateOffset} · {entry.candidate}</p>}</details>}
    {!!entry.versions.length&&<details><summary>反馈版本（{entry.versions.length}）</summary>{entry.versions.map(v=><div key={v.id}><strong>第 {v.revision} 版 · {new Date(v.createdAt).toLocaleString()}</strong><p>{v.text}</p><p>{v.reason}</p></div>)}</details>}
    {edit&&!action&&entry.status==='pending'&&<><button disabled={busy} onClick={()=>start('confirm')}>核对候选</button> <button disabled={busy} onClick={()=>start('reject')}>驳回候选</button></>}
    {edit&&!action&&entry.status==='confirmed'&&<button disabled={busy} onClick={()=>start('amend')}>修订本人反馈</button>}
    {edit&&action&&<fieldset disabled={busy}><legend>{action==='reject'?'驳回候选':'核对正式反馈'}</legend>
      {action!=='reject'&&<label>拟发布内容<textarea maxLength={2000} value={text} onChange={e=>setText(e.target.value)}/></label>}
      {action!=='confirm'&&<label>操作原因<textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
      <button onClick={()=>setAction('')}>取消</button> <button disabled={(action!=='reject'&&!text.trim())||(action!=='confirm'&&!reason.trim())} onClick={async()=>{
        if(await write({feedbackId:entry.id,revision:latest?.revision??0,action,text,reason},action==='reject'?'已驳回。':'正式反馈已保存，学生可见。'))setAction('');
      }}>{action==='reject'?'确认驳回':'确认发布'}</button></fieldset>}</article>;
}
