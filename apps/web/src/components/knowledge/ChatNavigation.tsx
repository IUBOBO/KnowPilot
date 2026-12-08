import {Link,useSearchParams} from 'react-router-dom';
import type {Ref} from 'react';
export function getChatMode(params:URLSearchParams):'fast'|'deep'|'history'{
 const mode=params.get('mode');
 if(mode==='deep'||mode==='history')return 'deep';
 // Keep saved answers and pinned V2 source links readable; new questions use research.
 if(['turn','source','job','receipt'].some(key=>params.has(key)))return 'fast';
 return 'deep';
}
export function ChatNavigation({newDisabled=false,toolbarRef}:{newDisabled?:boolean;toolbarRef?:Ref<HTMLDivElement>}){
 const [params,setParams]=useSearchParams();const mode=getChatMode(params);
 return <header className="smart-chat-heading"><div className="smart-heading-row">
   <h1>智能问答</h1>
   {mode==='deep'&&<div ref={toolbarRef} className="smart-research-tools"/>}
   <div className="smart-heading-actions">
     <button className="btn" disabled={newDisabled} title={newDisabled?'请先停止当前查询，再新建会话':undefined}
       onClick={()=>setParams({mode:'deep',new:crypto.randomUUID()})}>＋ 新建会话</button>
     {mode==='fast'&&<Link className="smart-history-link" to="/workbench?mode=history">历史记录</Link>}
   </div>
 </div></header>;
}
