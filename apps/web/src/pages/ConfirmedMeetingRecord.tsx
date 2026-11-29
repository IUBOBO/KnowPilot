import {useEffect,useRef,useState} from 'react';
import {RECORD_LABELS,type ConfirmedMeetingView,type ConfirmedMeetingVersion,type MeetingRecordDraft} from '@knowpilot/shared';
import {MentorFeedbackPanel} from './MentorFeedbackPanel.tsx';
import {apiGet,apiPost,isAbort,toApiError} from '../api.ts';

function Changes({previous,current}:{previous:ConfirmedMeetingVersion;current:ConfirmedMeetingVersion}){
  if(previous.withdrawn||current.withdrawn||previous.revision+1!==current.revision)return null;
  const extra=(a:ConfirmedMeetingVersion,b:ConfirmedMeetingVersion)=>{
    const candidates=b.items.filter(i=>!i.unavailable);
    return a.items.filter(i=>{
      if(i.unavailable)return false;
      const same=candidates.findIndex(c=>i.field===c.field&&i.text===c.text);
      if(same<0)return true;
      candidates.splice(same,1);return false;
    });
  };
  const added=extra(current,previous),removed=extra(previous,current);
  return <details><summary>与第 {previous.revision} 版比较</summary>
    {added.map((item,i)=><p key={'a'+i}>新增 · {RECORD_LABELS[item.field]} · {item.text}</p>)}
    {removed.map((item,i)=><p key={'r'+i}>移除 · {RECORD_LABELS[item.field]} · {item.text}</p>)}
    {!added.length&&!removed.length&&<p>可见字段内容相同。</p>}
    {[...previous.items,...current.items].some(i=>i.unavailable)&&<p>已撤回来源的内容不参与比较。</p>}</details>;
}
export function ConfirmedMeetingRecord({occ,owner,draft,locked=false,onReloadDraft}:{occ:string;owner:string;draft?:MeetingRecordDraft|null|undefined;locked?:boolean;onReloadDraft?:()=>void}){
  const url='/api/v1/meetings/'+encodeURIComponent(occ)+'/confirmed-record/'+encodeURIComponent(owner);
  const [openHistory,setOpenHistory]=useState<Set<string>>(new Set());
  const [view,setView]=useState<ConfirmedMeetingView>(),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [action,setAction]=useState<'confirm'|'withdraw'>(),[reason,setReason]=useState(''),[reload,setReload]=useState(0),[busy,setBusy]=useState(false);
  const lock=useRef(false),attempt=useRef<{signature:string;id:string}|null>(null);
  useEffect(()=>{const ac=new AbortController();
    apiGet<ConfirmedMeetingView>(url,ac.signal).then(setView).catch(e=>{if(!isAbort(e)){setView(undefined);setError(toApiError(e).message);}});
    return ()=>ac.abort();},[url,reload,draft?.sourceVersion,draft?.revision]);
  useEffect(()=>{const id=window.location.hash.slice(1);if(id.startsWith('record-')&&view)document.getElementById(id)?.scrollIntoView({block:'start'});},[view]);
  const revision=view?.versions[0]?.revision??0;
  const data={revision,draftRevision:draft?.revision,sourceVersion:draft?.sourceVersion,reason};
  async function commit(){
    if(!action||lock.current||locked)return;
    const signature=JSON.stringify(data);
    if(attempt.current?.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};
    lock.current=true;setBusy(true);setError('');setMessage('');
    try{setView(await apiPost<ConfirmedMeetingView>(url+(action==='withdraw'?'/withdraw':''),{...data,requestId:attempt.current.id}));
      setMessage(action==='withdraw'?'正式记录已撤回。':'正式记录已保存。');setAction(undefined);setReason('');attempt.current=null;
    }catch(e){const err=toApiError(e);setError(err.message);if(['permission_denied','unauthenticated','not_found'].includes(err.body.error.code))setView(undefined);}
    finally{lock.current=false;setBusy(false);}
  }
  function begin(a:'confirm'|'withdraw'){setAction(a);setReason('');setMessage('');setError('');}
  return <section className="card"><h2>已确认的个人记录</h2>{error&&<p role="alert">{error} <button onClick={()=>{setError('');setAction(undefined);setReload(n=>n+1);onReloadDraft?.();}}>重新读取正式记录</button></p>}{message&&<p role="status">{message}</p>}
    {!view&&!error&&<p>正在读取正式记录…</p>}{view?.versions.length===0&&<p>尚无本人确认的记录。</p>}
    {view?.versions.map((v,i)=><details key={v.id} id={'record-'+v.id} open={i===0||window.location.hash==='#record-'+v.id} onToggle={e=>{
      const visible=e.currentTarget.open;
      setOpenHistory(prior=>{if(prior.has(v.id)===visible)return prior;const next=new Set(prior);if(visible)next.add(v.id);else next.delete(v.id);return next;});
    }}><summary>第 {v.revision} 版 · {v.withdrawn?'已撤回':'本人已确认'} · {new Date(v.createdAt).toLocaleString()}</summary>
      <p>确认人 {v.actorName} {v.reason&&' · 原因：'+v.reason}</p>{v.withdrawn?<p>{v.withdrawn}</p>:v.items.map((item,j)=><div key={j}><strong>{RECORD_LABELS[item.field]}</strong><p>{item.text}</p>
      {item.anchor&&<details><summary>来源 · {item.anchor.title}{item.anchor.page!==null?' · 第 '+item.anchor.page+' 页':''} · 片段 {item.anchor.block+1}</summary>{item.anchor.section.length>0&&<p>{item.anchor.section.join(' / ')}</p>}<blockquote>{item.anchor.excerpt}</blockquote></details>}</div>)}{view.versions[i+1]&&<Changes previous={view.versions[i+1]!} current={v}/>} {!v.withdrawn&&(i===0||openHistory.has(v.id))&&<MentorFeedbackPanel occ={occ} owner={owner} version={v.id}/>}</details>)}
    {view?.canEdit&&<><button disabled={busy||locked||!draft?.items.length} onClick={()=>begin('confirm')}>{revision?'修订正式记录':'确认个人记录'}</button>{view.versions.some(v=>!v.withdrawn)&&<button disabled={busy||locked} onClick={()=>begin('withdraw')}>撤回正式记录</button>}</>}
    {action&&view?.canEdit&&<fieldset disabled={busy||locked}><legend>{action==='withdraw'?'撤回后导师将无法查看':'将已保存草稿确认为正式版本，授权导师可见'}</legend>
      <label>{action==='withdraw'?'撤回原因':revision?'修订原因':'确认备注（可选）'}<textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button onClick={()=>setAction(undefined)}>取消</button> <button disabled={(revision>0||action==='withdraw')&&!reason.trim()} onClick={()=>void commit()}>{action==='withdraw'?'确认撤回':'确认保存正式版本'}</button></fieldset>}
    </section>;
}
