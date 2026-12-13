import {KnowledgeWorkbench} from './KnowledgeWorkbench.tsx';
import {Navigate,useLocation} from 'react-router-dom';
import {useAuth} from '../auth.tsx';
import {selectedWorkspace} from '../workspace-selection.ts';

export function SmartWorkspace(){
  const {user} = useAuth();
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  if(query.has('memory')){
    query.delete('memory');
    query.set('mode','followups');
    return <Navigate replace to={{pathname:location.pathname,search:query.toString()}} state={location.state}/>;
  }
  if (query.has('source')) {
    query.delete('source');
    // Old document shortcuts opened a fresh question even with a saved session.
    if (!query.has('q') && !query.has('turn') && !query.has('job') && !query.has('receipt') && !query.has('history') && query.get('mode') !== 'history') {
      query.set('new','1');
    }
    return <Navigate replace to={{pathname:location.pathname,search:query.toString(),hash:location.hash}} state={location.state}/>;
  }
  return <KnowledgeWorkbench key={JSON.stringify([user?.id,user?.role,selectedWorkspace()])}/>;
}
