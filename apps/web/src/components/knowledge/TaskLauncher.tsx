import {UiIcon} from '../ui/controls.tsx';
import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {apiGet} from '../../api.ts';
import {useDocumentUploads} from '../DocumentUploads.tsx';
export function TaskLauncher(){
 const {pendingCount}=useDocumentUploads();const [count,setCount]=useState(0);
 useEffect(()=>{
   const ctrl=new AbortController();
   let timer:ReturnType<typeof setTimeout>;
   async function load(){
     const [indexing,generation]=await Promise.allSettled([
       apiGet<{jobs:{status:string}[]}>('/api/v2/index-jobs',ctrl.signal),
       apiGet<{activeCount:number}>('/api/v2/knowledge-jobs?view=active-count',ctrl.signal),
     ]);
     if(ctrl.signal.aborted)return;
     const indexCount=indexing.status==='fulfilled'?indexing.value.jobs.filter(j=>['queued','running','processing'].includes(j.status)).length:0;
     const modelCount=generation.status==='fulfilled'?generation.value.activeCount:0;
     setCount(indexCount+(modelCount??0));
     timer=setTimeout(load,15000);
   }
   void load();
   return()=>{ctrl.abort();clearTimeout(timer);};
 },[]);
 return <Link className="topbar-tasks btn" to="/tasks" aria-label="任务中心" title="任务中心"><UiIcon name="task"/><span className="topbar-action-label">任务中心</span>{pendingCount+count>0&&<span className="pill warn" aria-label="进行中的任务">{pendingCount+count}</span>}</Link>;
}
