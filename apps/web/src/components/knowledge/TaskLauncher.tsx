import {UiIcon} from '../ui/controls.tsx';
import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {apiGet} from '../../api.ts';
import {useDocumentUploads} from '../DocumentUploads.tsx';
export function TaskLauncher(){
 const {pendingCount}=useDocumentUploads();const [count,setCount]=useState(0);
 useEffect(()=>{const ctrl=new AbortController();async function load(){const results=await Promise.allSettled(['/api/v2/index-jobs','/api/v2/knowledge-jobs'].map(path=>apiGet<{jobs:{status:string}[]}>(path,ctrl.signal)));if(!ctrl.signal.aborted)setCount(results.reduce((n,r)=>n+(r.status==='fulfilled'?r.value.jobs.filter(j=>['queued','running','processing'].includes(j.status)).length:0),0));}void load();const timer=setInterval(()=>void load(),15000);return()=>{ctrl.abort();clearInterval(timer);};},[]);
 return <Link className="topbar-tasks btn" to="/tasks" aria-label="任务中心" title="任务中心"><UiIcon name="task"/><span className="topbar-action-label">任务中心</span>{pendingCount+count>0&&<span className="pill warn" aria-label="进行中的任务">{pendingCount+count}</span>}</Link>;
}
