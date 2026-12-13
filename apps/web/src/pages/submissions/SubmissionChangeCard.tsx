import {useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {SUBMISSION_STATUS_LABELS,type SubmissionChangePreview} from '@knowpilot/shared';
import {apiPost,apiPatch,ApiError} from '../../api.ts';

export function SubmissionChangeCard({preview,reload,onDismiss}:{preview:SubmissionChangePreview;reload:()=>void;onDismiss:()=>void}){
 const submitting=useRef(false),[state,setState]=useState<'review'|'saving'|'saved'|'stale'>('review'),[error,setError]=useState('');
 if(preview.kind==='clarify')return <p role="status">{preview.message}</p>;
 const {id,change,expectedRevision}=preview;
 const status=change.field==='status',label=status?'状态':'投稿号',value=status?SUBMISSION_STATUS_LABELS[change.value]:change.value;
 async function confirm(){
  if(submitting.current||state!=='review')return;
  submitting.current=true;setState('saving');setError('');
  try{
   if(change.field==='status')await apiPost('/api/v1/submissions/'+encodeURIComponent(id)+'/status',{expectedRevision,status:change.value});
   else await apiPatch('/api/v1/submissions/'+encodeURIComponent(id),{expectedRevision,submissionNumber:change.value});
   setState('saved');
  }catch(e){
   setState(e instanceof ApiError&&e.status===409?'stale':'review');setError((e as Error).message);
  }finally{submitting.current=false;}
 }
 return <section className="knowledge-answer" aria-label="稿件修改">
  {state==='saved'?<><p role="status">已将《{preview.title}》的{label}改为「{value}」。</p><Link to={'/submissions?focus='+encodeURIComponent(id)}>查看投稿台账</Link></>:<>
   <h3>核对稿件修改</h3><p>《{preview.title}》 · 第 {preview.round} 轮 · 台账版本 {expectedRevision}</p>
   <table className="data-table"><thead><tr><th>字段</th><th>当前值</th><th>修改后</th></tr></thead><tbody>
    <tr><td>{label}</td><td>{preview.oldValue??'未填写'}</td><td>{value}</td></tr>
    {status&&<tr><td>进入该状态的日期</td><td>{preview.statusSince??'未填写'}</td><td>未提供，留空</td></tr>}
   </tbody></table>
   {error&&<p role="alert" className="kp-error">{error}</p>}
   <div className="kp-actions">{state==='stale'?<button className="btn primary" onClick={reload}>重新预览</button>:
    <button className="btn primary" disabled={state==='saving'} onClick={confirm}>{state==='saving'?'正在保存…':'确认修改'+label}</button>}
    <button className="btn" disabled={state==='saving'} onClick={onDismiss}>取消</button></div>
  </>}
 </section>;
}
