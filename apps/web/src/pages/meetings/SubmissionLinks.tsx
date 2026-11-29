import { useEffect,useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet,isAbort,toApiError } from '../../api.ts';

type Item={occurrenceId:string;ownerId:string;ownerName:string;title:string;state:'draft'|'submitted'};
export function SubmissionLinks(){
  const [items,setItems]=useState<Item[]>();
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const ac=new AbortController();
    apiGet<{items:Item[]}>('/api/v1/meeting-submissions',ac.signal).then(r=>{if(!ac.signal.aborted){setItems(r.items);setError('');}})
      .catch(e=>{if(!isAbort(e)){setItems(undefined);setError(toApiError(e).message);}});
    return ()=>ac.abort();
  },[retry]);
  return <section className="card"><h2>可查看的会后提交</h2>
    {error?<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>重试</button></p>:!items?<p>正在读取…</p>:
      items.length===0?<p>暂无可查看的提交。</p>:<ul>{items.map(i=><li key={i.occurrenceId+i.ownerId}><Link to={'/meetings/'+i.occurrenceId+'/submissions/'+i.ownerId}>{i.ownerName} · {i.title}</Link>　{i.state==='draft'?'草稿':'已提交'}</li>)}</ul>}
  </section>;
}
