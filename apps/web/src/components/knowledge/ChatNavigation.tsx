import {useSearchParams} from 'react-router-dom';
import {PageTitle} from '../PageTitle.tsx';
import {UiIcon} from '../ui/controls.tsx';

export function showsResearch(params:URLSearchParams) {
  if (params.has('run') || params.has('runId') || params.has('topic')) return true;
  return !['turn','job','receipt','source','memory'].some(key=>params.has(key));
}

export function ChatNavigation({newDisabled=false}:{newDisabled?:boolean}){
 const [,setParams]=useSearchParams();
 return <header className="smart-chat-heading"><div className="smart-heading-row">
   <PageTitle icon="ask">知识检索</PageTitle>
   <div className="smart-heading-actions">
     <button className="btn" disabled={newDisabled} title={newDisabled?'请先停止当前查询，再新建会话':undefined}
       onClick={()=>setParams({new:crypto.randomUUID()})}><UiIcon name="plus" size={16}/>新建会话</button>
   </div>
 </div></header>;
}
