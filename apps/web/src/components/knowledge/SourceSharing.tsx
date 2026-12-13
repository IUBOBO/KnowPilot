import {useEffect,useState} from 'react';
import type {KnowledgeSourceSummary} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort} from '../../api.ts';
import {useAuth} from '../../auth.tsx';
import {Modal} from '../Modal.tsx';

interface Reviewer {userId:string;displayName:string}
interface Grant {id:string;userId:string|null;revision:number;revokedAt:string|null}

export function SourceSharing({source,onClose,onChanged}:{source:KnowledgeSourceSummary;onClose:()=>void;onChanged:()=>void}){
 const {user,can}=useAuth();
 const [reviewers,setReviewers]=useState<Reviewer[]>([]);
 const [grants,setGrants]=useState<Grant[]>([]);
 const [reviewer,setReviewer]=useState('');
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const shared=source.visibility==='workspace';

 useEffect(()=>{
  const ctrl=new AbortController();
  Promise.all([
   apiGet<{reviewers:Reviewer[]}>('/api/v2/knowledge-reviewers',ctrl.signal),
   apiGet<{grants:Grant[]}>('/api/v2/sources/'+source.id+'/grants',ctrl.signal),
  ]).then(([r,g])=>{
   if(!ctrl.signal.aborted){setReviewers(r.reviewers);setGrants(g.grants);}
  }).catch(e=>{if(!isAbort(e))setError(e.message);});
  return ()=>ctrl.abort();
 },[source.id]);

 async function update(path:string,body:unknown,close=false){
  setBusy(true);setError('');setNotice('');
  try{
   await apiPost('/api/v2/sources/'+source.id+path,body);
   onChanged();
   if(close){onClose();return;}
   setConfirmed(false);
   const data=await apiGet<{grants:Grant[]}>('/api/v2/sources/'+source.id+'/grants');
   setGrants(data.grants);setNotice('授权已更新。');
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }

 const active=grants.filter(g=>!g.revokedAt);
 return <Modal open title="共享与单独授权" onClose={onClose} wide>
  <h3>{source.title}</h3>
  {error&&<p className="kp-error" role="alert">{error}</p>}
  {notice&&<p className="kp-success" role="status">{notice}</p>}
  <section><h4>可见范围</h4><p>{shared
   ?'所有登录用户均可读取。收回共享后，仅所有者及获得授权的用户可读取。'
   :'仅所有者及获得授权的用户可读取。'}</p>
   {(shared||can('knowledge.review'))&&<button className="btn" disabled={busy||!!source.pendingRevision}
    onClick={()=>void update('/visibility',{visibility:shared?'private':'workspace',expectedRevision:Number(source.revision),expectedOrganizationRevision:source.organizationRevision??1},true)}>
    {shared?'收回全员共享':'核对后全员共享'}
   </button>}
  </section>
  {source.kind==='document'&&!shared&&source.ownerId===user?.id&&<section>
   <h4>请审核者核对共享</h4><p>授权后，所选审核者可读取原文，核对后可将资料发布为全员共享。</p>
   <label className="kp-field">审核者<select value={reviewer} disabled={busy}
    onChange={e=>{setReviewer(e.target.value);setConfirmed(false);}}>
    <option value="">选择审核者</option>{reviewers.filter(r=>r.userId!==user?.id).map(r=><option key={r.userId} value={r.userId}>{r.displayName}</option>)}
   </select></label>
   <label className="kp-check"><input type="checkbox" disabled={!reviewer||busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认向此审核者开放资料原文。</label>
   <button className="btn primary" disabled={!reviewer||!confirmed||busy} onClick={()=>void update('/review-request',{
    reviewerId:reviewer,expectedRevision:Number(source.revision),confirmed:true,
   })}>开放给审核者核对</button>
  </section>}
  <h4>当前授权</h4>
  {active.map(g=><div className="kp-actions" key={g.id}>
   <p>{g.userId?'审核者 · '+(reviewers.find(r=>r.userId===g.userId)?.displayName??g.userId):'历史共享授权'}</p>
   <button className="btn" disabled={busy} onClick={()=>void update('/grants/'+g.id+'/revoke',{expectedRevision:g.revision})}>撤销授权</button>
  </div>)}
  {!active.length&&<p className="dim">尚无单独授权。</p>}
 </Modal>;
}
