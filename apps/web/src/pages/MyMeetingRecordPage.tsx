import { useEffect, useRef, useState } from 'react';
import { ConfirmedMeetingRecord } from './ConfirmedMeetingRecord.tsx';
import { MeetingRecordDraftPanel } from './MeetingRecordDraftPanel.tsx';
import { Link, useParams } from 'react-router-dom';
import { apiGet,apiPost,apiPut,apiUploadForm,isAbort,toApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';
import type { PersonalMeetingSubmission,PrivateMeetingMaterial } from '@knowpilot/shared';

const statusText:Record<PrivateMeetingMaterial['status'],string>={queued:'等待解析',processing:'解析中',ready:'解析完成',failed:'解析失败',withdrawn:'已移除'};
export default function MyMeetingRecordPage(){
  const {id,owner}=useParams();
  const {user}=useAuth();
  if(!id||!user)return null;
  return <Submission key={id+':'+(owner??user.id)} occurrence={id} viewer={user.id} owner={owner??user.id}/>;
}
function Submission({occurrence,viewer,owner}:{occurrence:string;viewer:string;owner:string}){
  const url='/api/v1/meetings/'+encodeURIComponent(occurrence)+'/submissions/'+encodeURIComponent(owner);
  const mine=viewer===owner;
  const [entry,setEntry]=useState<PersonalMeetingSubmission>();
  const [body,setBody]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [reload,setReload]=useState(0);
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState<number|null>(null);
  const [file,setFile]=useState<File>();
  const [replacement,setReplacement]=useState<string>();
  const [confirm,setConfirm]=useState<{action:'submit'|'withdraw'|'remove';material?:PrivateMeetingMaterial}>();
  const lock=useRef(false);
  const upload=useRef<AbortController|null>(null);
  const input=useRef<HTMLInputElement>(null);
  const generation=useRef(0);
  const pending=entry?.materials.some(m=>m.status==='queued'||m.status==='processing');
  useEffect(()=>{
    const ac=new AbortController();
    apiGet<PersonalMeetingSubmission>(url,ac.signal).then(data=>{
      if(!ac.signal.aborted){setEntry(data);setBody(data.text);setError('');}
    }).catch(e=>{if(!isAbort(e)){setEntry(undefined);setError(toApiError(e).message);}});
    return ()=>ac.abort();
  },[url,reload]);
  useEffect(()=>()=>upload.current?.abort(),[]);
  useEffect(()=>{
    if(!pending)return;
    const ac=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      const snapshot=generation.current;
      try{
        const data=await apiGet<PersonalMeetingSubmission>(url,ac.signal);
        if(!ac.signal.aborted&&!lock.current&&snapshot===generation.current)setEntry(current=>current&&current.revision===data.revision?data:current);
      }catch(e){if(!isAbort(e)){const fail=toApiError(e);setError(fail.message);if(['not_found','permission_denied','unauthenticated'].includes(fail.body.error.code)){setEntry(undefined);setBody('');}}}
      if(!ac.signal.aborted)timer=setTimeout(()=>void poll(),1500);
    }
    timer=setTimeout(()=>void poll(),1000);
    return ()=>{ac.abort();clearTimeout(timer);};
  },[pending,url]);
  async function perform(op:()=>Promise<PersonalMeetingSubmission>,success:string){
    if(lock.current)return;
    lock.current=true;generation.current++;setBusy(true);setError('');setMessage('');
    try{const data=await op();setEntry(data);setMessage(success);}
    catch(e){setError(isAbort(e)?'上传已取消，请核对材料列表。':toApiError(e).message);}
    finally{lock.current=false;setBusy(false);setProgress(null);setConfirm(undefined);}
  }
  function sendFile(){
    if(!entry||!file)return;
    void perform(async()=>{
      const form=new FormData();form.set('file',file);form.set('revision',String(entry.revision));
      if(replacement)form.set('replace',replacement);
      const ac=new AbortController();upload.current=ac;setProgress(0);
      try{
        const next=await apiUploadForm<PersonalMeetingSubmission>(url+'/materials',form,ac.signal,setProgress);
        setReplacement(undefined);setFile(undefined);if(input.current)input.current.value='';
        return next;
      } finally {upload.current=null;}
    },'原件已保存，可在下方查看解析进度。');
  }
  function save(action:'save'|'submit'|'withdraw'){
    if(entry)void perform(()=>apiPut(url,{action,revision:entry.revision,text:body}),action==='save'?'草稿已保存。':action==='submit'?'已提交给有指导权限的导师。':'已撤回，内容仅自己可见。');
  }
  const edit=mine&&entry?.canEdit&&entry.state==='draft';
  return <><div className="page-head"><h1>{mine?'我的会后提交':'成员的会后提交'}</h1><Link to={'/meetings/'+occurrence}>返回组会</Link></div>
    {error&&<p role="alert" className="notice err">{error} <button disabled={busy} onClick={()=>setReload(n=>n+1)}>重新加载</button></p>}
    {message&&<p role="status" className="notice ok">{message}</p>}
    {!entry&&!error&&<p role="status">正在读取提交…</p>}
    {entry&&<><section className="card"><h2>{entry.title}</h2><p>{entry.state==='submitted'?'已正式提交':'私人草稿'}</p>
      {mine&&<p>可只写文字，也可只附材料。草稿仅自己可见，提交后授权导师可查看。附件在本地解析，不进入公共知识库。</p>}
      {edit?<label>本次科研进展与问题<textarea disabled={busy} value={body} onChange={e=>setBody(e.target.value)} rows={7} maxLength={30000}/></label>:<p style={{whiteSpace:'pre-wrap'}}>{entry.text||'未填写文字。'}</p>}
      {edit&&<><button disabled={busy} onClick={()=>save('save')}>保存草稿</button> <button disabled={busy} onClick={()=>setConfirm({action:'submit'})}>提交给导师</button></>}
      {entry.canWithdraw&&entry.state==='submitted'&&<button disabled={busy} onClick={()=>setConfirm({action:'withdraw'})}>撤回提交</button>}
      {mine&&entry.state==='draft'&&!entry.canEdit&&<p>当前提交窗口或参与资格不允许编辑。</p>}
    </section><section className="card"><h2>私人材料</h2>
      {edit&&<div onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)setFile(e.dataTransfer.files[0]);}}>
        <label>{replacement?'选择替换文件':'选择或拖入一份材料'} <input type="file" accept=".pdf,.docx,.md,.txt" ref={input} disabled={busy} onChange={e=>setFile(e.target.files?.[0])}/></label>
        <p>{file?.name??'附件可选，每份最多 10 MiB，最多 8 份。'}</p>
        <button disabled={!file||busy} onClick={sendFile}>{replacement?'上传替换文件':'上传材料'}</button>
        {replacement&&<button disabled={busy} onClick={()=>{setReplacement(undefined);setFile(undefined);}}>取消替换</button>}
        {progress!==null&&<p role="status">已传输 {progress}% <button onClick={()=>upload.current?.abort()}>取消上传</button></p>}
      </div>}
      {entry.materials.length===0?<p>尚无材料。</p>:<ul>{entry.materials.map(m=><li key={m.id}><strong>{m.name}</strong>　{statusText[m.status]}{m.error&&<span>　{m.error}</span>}
        {m.available&&m.status!=='withdrawn'?<a className="link-btn" href={url+'/materials/'+m.id+'/file'}>下载原件</a>:<span>　原件不可下载</span>}
        {edit&&m.status!=='withdrawn'&&<>{m.status==='failed'&&m.available&&<button disabled={busy} onClick={()=>void perform(()=>apiPost(url+'/materials/'+m.id,{action:'retry',revision:entry.revision}),'已重新排队。')}>重试解析</button>}
        <button disabled={busy} onClick={()=>{setReplacement(m.id);setFile(undefined);input.current?.click();}}>替换</button>
        </>}
        {entry.canWithdraw&&m.status!=='withdrawn'&&<button disabled={busy} onClick={()=>setConfirm({action:'remove',material:m})}>移除</button>}
      </li>)}</ul>}
    </section>{mine&&entry.state==='submitted'&&<MeetingRecordDraftPanel owner={owner} materialState={entry.materials.map(m=>m.id+m.status).join(',')} occ={occurrence} materialsUrl={url}/>} {(!mine||(entry.revision>0&&entry.state!=='submitted'))&&<ConfirmedMeetingRecord occ={occurrence} owner={owner}/>}</>}
    {confirm&&entry&&<section className="notice warn" role="alert"><p>{confirm.action==='remove'?'确认移除《'+confirm.material?.name+'》的原件和解析内容？':confirm.action==='submit'?'确认将当前文字和材料提交给授权导师？':'确认撤回提交并停止向导师展示？'}</p>
      <button disabled={busy} onClick={()=>setConfirm(undefined)}>取消</button> <button disabled={busy} onClick={()=>{
        if(confirm.action==='remove')void perform(()=>apiPost(url+'/materials/'+confirm.material!.id,{action:'remove',revision:entry.revision}),'材料已移除。');
        else save(confirm.action);
      }}>确认</button></section>}
  </>;
}
