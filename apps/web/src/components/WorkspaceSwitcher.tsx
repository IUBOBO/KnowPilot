import { useId } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.tsx';
import { selectedWorkspace, switchWorkspace } from '../workspace-selection.ts';

export function WorkspaceSwitcher() {
  const { workspaces } = useAuth();
  const id = useId();
  const selected = selectedWorkspace() ?? '';
  return <div className="workspace-switcher">
    <label htmlFor={id}>当前课题组</label>
    <select id={id} aria-label="切换课题组" value={selected}
      disabled={!workspaces?.length} onChange={e => switchWorkspace(e.target.value)}>
      {!workspaces?.length && <option value={selected}>{workspaces ? '暂无课题组' : '课题组暂不可用'}</option>}
      {workspaces?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
    </select>
    <Link to="/workspace-settings">成员与设置</Link>
  </div>;
}
