import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import type {ChatHistoryResponse} from '@knowpilot/shared';
import {apiGet,isAbort} from '../../api.ts';

export interface ChatContextSource {
 id:string;
 kind:string;
 title:string;
 detail?:string;
 href?:string;
 onOpen?:()=>void;
 selected?:boolean;
}
const kinds:Record<string,string>={document:'文档',wiki:'Wiki',faq:'FAQ',record:'记录'};

export function ChatSources({title,description,items}:{title:string;description?:string;items:readonly ChatContextSource[]}){
 return <section className="chat-sources" aria-label={title}>
  <header><h2>{title}</h2><span>{items.length}</span></header>
  {description&&<p className="chat-context-description">{description}</p>}
  <div className="chat-source-list">{items.map(item=>{
   const content=<><span className={'source-type '+item.kind}>{kinds[item.kind]??'资料'}</span><span className="chat-source-copy"><strong>{item.title}</strong>{item.detail&&<small>{item.detail}</small>}</span><span aria-hidden="true">›</span></>;
   return item.href?<Link key={item.id} to={item.href} className="chat-source-row">{content}</Link>:<button key={item.id} type="button" aria-label={'阅读'+(kinds[item.kind]??'资料')+'：'+item.title} className={'chat-source-row'+(item.selected?' selected':'')} onClick={item.onOpen} aria-pressed={item.selected}>{content}</button>;
  })}</div>
  {!items.length&&<p className="chat-context-description">暂无可展示的资料。可到知识库选择或上传资料。</p>}
  <Link className="chat-library-link" to="/library">查看全部知识</Link>
 </section>;
}

export function RecentConversations(){
 const [items,setItems]=useState<ChatHistoryResponse['items']>([]);
 useEffect(()=>{const ctrl=new AbortController();void apiGet<ChatHistoryResponse>('/api/v2/chat/history?limit=3&offset=0&q=',ctrl.signal).then(d=>setItems(d.items)).catch(e=>{if(!isAbort(e))setItems([]);});return()=>ctrl.abort();},[]);
 if(!items.length)return null;
 return <section className="chat-recent" aria-label="继续上次对话"><h2>继续上次对话</h2><div>{items.map(item=><Link key={item.id} to={'/workbench?mode=history&history='+encodeURIComponent(item.id)}><span className="chat-recent-icon" aria-hidden="true">↶</span><span><strong>{item.question}</strong><small>{item.kind==='research'?'研究分析':'问答记录'} · {new Date(item.createdAt).toLocaleDateString('zh-CN')}</small></span><span aria-hidden="true">›</span></Link>)}</div></section>;
}
