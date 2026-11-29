import { useEffect,useRef,useState } from 'react';
import { RECORD_FIELDS,RECORD_LABELS,type RecordDraftView,type RecordItem,type RecordField } from '@knowpilot/shared';
import { apiGet,apiPut,apiPost,isAbort,toApiError } from '../api.ts';

import { ConfirmedMeetingRecord } from './ConfirmedMeetingRecord.tsx';
type Line={field:RecordField;text:string;originalIndex?:number};
export function MeetingRecordDraftPanel({occ,owner,materialsUrl,materialState}:{occ:string;owner:string;materialsUrl:string;materialState:string}){
  const url='/api/v1/meetings/'+encodeURIComponent(occ)+'/record-draft';
  const [view,setView]=useState<RecordDraftView>(),[lines,setLines]=useState<Line[]>([]);
  const [consent,setConsent]=useState(false),[error,setError]=useState(''),[note,setNote]=useState('');
  const [reload,setReload]=useState(0),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false);
  const lock=useRef(false);
  const editing=useRef(false);
  useEffect(()=>{if(view&&window.location.hash==='#personal-record-draft')document.getElementById('personal-record-draft')?.scrollIntoView({block:'start'});},[view?.sourceVersion]);
  function present(data:RecordDraftView){
    setView(data);setLines(data.draft?.items.map((p,i)=>({field:p.field,text:p.text,originalIndex:i}))??[]);
    setConsent(false);editing.current=false;setDirty(false);
  }
  useEffect(()=>{
    const ac=new AbortController();
    apiGet<RecordDraftView>(url,ac.signal).then(data=>{if(!ac.signal.aborted&&!editing.current&&!lock.current){present(data);setError('');}}).catch(e=>{if(!isAbort(e)){setError(toApiError(e).message);setView(undefined);}});
    return ()=>ac.abort();
  },[url,reload,materialState]);
  async function submit(generate:boolean){
    if(!view||lock.current)return;
    lock.current=true;setBusy(true);setError('');setNote('');
    const version={sourceVersion:view.sourceVersion,revision:view.draft?.revision??0};
    try{
      const data=generate?await apiPost<RecordDraftView>(url+'/generate',{...version,consent,model:view.model,destination:view.destination}):
        await apiPut<RecordDraftView>(url,{...version,items:lines});
      present(data);setNote(generate?'整理完成，请核对来源与草稿。':'私人记录草稿已保存。');
    } catch(e){const fail=toApiError(e);setError(fail.message);
      if(['permission_denied','unauthenticated','not_found'].includes(fail.body.error.code)){setView(undefined);setLines([]);}
    }finally{lock.current=false;setBusy(false);}
  }
  function edit(next:Line[]){editing.current=true;setDirty(true);setLines(next);setConsent(false);setNote('');}
  return <section id="personal-record-draft" className="card"><h2>个人组会记录草稿</h2>
    {error&&<p className="notice err" role="alert">{error} <button disabled={busy} onClick={()=>{editing.current=false;setView(undefined);setReload(n=>n+1);}}>重新读取已保存草稿</button></p>}
    {note&&<p role="status">{note}</p>}
    {!view&&!error&&<p role="status">正在读取记录草稿…</p>}
    {view&&<><p>{view.draft?(view.draft.origin==='agent'?'Agent 整理草稿':'手动编辑草稿'):'尚无记录草稿。'} 草稿仅本人可见。</p>
      <p>可用来源 {view.sourceCount} 段。{view.truncated&&'已限制本次材料长度，请核对原件。'}{view.pendingMaterials&&'有材料正在解析，完成后可整理。'}</p>
      {!view.model||!view.destination?<p>模型未配置，可手动填写。</p>:!view.draft&&<fieldset disabled={!view.canEdit||busy||dirty||view.pendingMaterials||view.sourceCount===0}>
        <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>本次同意将本人这场已提交文字、附件摘录及可用的本人同组已确认历史摘录，发送至 {view.destination} 的 {view.model} 模型。</label>
        <button disabled={!consent} onClick={()=>void submit(true)}>整理为记录草稿</button></fieldset>}
      {view.sourceCount===0&&<p>没有可用的文字摘录，可手动填写。</p>}
      {!view.canEdit&&<p>当前参与资格或提交窗口仅允许阅读。</p>}
      <fieldset disabled={!view.canEdit||busy}><legend>核对与编辑</legend>
      {RECORD_FIELDS.map(field=><div key={field}><h3>{RECORD_LABELS[field]}</h3>
        {!lines.some(line=>line.field===field)&&<p>暂无内容</p>}
        {lines.map((line,i)=>{if(line.field!==field)return null;
          const old=line.originalIndex===undefined?undefined:view.draft?.items[line.originalIndex];
          const grounded=old&&old.text===line.text&&old.field===line.field?old:undefined;
          return <div key={i}><label>{RECORD_LABELS[field]}内容<textarea rows={2} maxLength={800} value={line.text}
            onChange={e=>edit(lines.map((p,j)=>i===j?{...p,text:e.target.value}:p))}/></label>
            <p>{grounded?.review??'需核实'}{!grounded?.anchor&&' · 无匹配摘录'}</p>
            {grounded?.anchor&&<Source item={grounded} url={materialsUrl}/>}
            <button onClick={()=>edit(lines.filter((_,j)=>i!==j))}>移除此条</button></div>;
        })}<button disabled={lines.length>=40} onClick={()=>edit([...lines,{field,text:''}])}>添加{RECORD_LABELS[field]}</button></div>)}
      <button disabled={lines.some(l=>!l.text.trim())} onClick={()=>void submit(false)}>保存记录草稿</button></fieldset>
      {busy&&<p role="status">正在处理…</p>}</>}
    <ConfirmedMeetingRecord occ={occ} owner={owner} draft={view?.draft} locked={busy||dirty||!view} onReloadDraft={()=>{editing.current=false;setView(undefined);setReload(n=>n+1);}}/>
  </section>;
}
function Source({item,url}:{item:RecordItem;url:string}){
  const a=item.anchor!;
  return <details><summary>来源 · {a.title}{a.page!==null?' · 第 '+a.page+' 页':''} · 片段 {a.block+1}</summary>
    {a.section.length>0&&<p>{a.section.join(' / ')}</p>}<blockquote>{a.excerpt}</blockquote>
    {a.kind==='material'&&<a href={url+'/materials/'+encodeURIComponent(a.sourceId)+'/file'}>下载原件</a>}
    {a.kind==='history'&&<p>本人已确认历史版本</p>}</details>;
}
