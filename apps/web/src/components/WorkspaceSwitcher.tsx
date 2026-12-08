import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import type {ListWorkspacesResponse} from '@knowpilot/shared';
import {apiGet,isAbort} from '../api.ts';
import {selectedWorkspace,switchWorkspace} from '../workspace-selection.ts';
export function WorkspaceSwitcher(){
 const [data,setData]=useState<ListWorkspacesResponse>();const [error,setError]=useState('');
 useEffect(()=>{const ctrl=new AbortController();apiGet<ListWorkspacesResponse>('/api/v2/workspaces',ctrl.signal).then(setData).catch(e=>{if(!isAbort(e))setError('课题组暂不可用');});return()=>ctrl.abort();},[]);
 return <div className="workspace-switcher"><label htmlFor="active-workspace">当前课题组</label><select id="active-workspace" aria-label="切换课题组" value={selectedWorkspace()??''} onChange={e=>switchWorkspace(e.target.value)} disabled={!data?.workspaces.length}>
 {!selectedWorkspace()&&<option value="">{error||'选择课题组'}</option>}{data?.workspaces.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
 </select><Link to="/workspace-settings">成员与设置</Link></div>;
}
