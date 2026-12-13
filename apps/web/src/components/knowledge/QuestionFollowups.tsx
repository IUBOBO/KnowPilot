import {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import type {QuestionWatchItem} from '@knowpilot/shared';
import {apiGet, apiPatch, isAbort} from '../../api.ts';
import {fmtDateTime} from '../../format.ts';
import {questionWatchLink} from '../../search-links.ts';
import type {ReaderSelection} from './SourceReader.tsx';

export function QuestionFollowups({turnId, runId, openId, onOpenSource}:{
  turnId?:string; runId?:string; openId?:string|null; onOpenSource:(selection:ReaderSelection)=>void;
}){
  const inline=!!(turnId||runId);
  const [items,setItems]=useState<QuestionWatchItem[]>();
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [changing,setChanging]=useState<string>();

  useEffect(()=>{
    const ctrl=new AbortController();
    let reading=false;
    async function refresh(){
      if(reading||document.hidden)return;
      reading=true;
      try{
        const query=turnId?'?turnId='+encodeURIComponent(turnId):runId?'?runId='+encodeURIComponent(runId):'';
        const data=await apiGet<{items:QuestionWatchItem[]}>('/api/v2/question-watches'+query,ctrl.signal,{cache:'no-store'});
        if(ctrl.signal.aborted)return;
        setItems(data.items);
        setError('');
        if(openId&&data.items?.some(item=>item.id===openId&&item.status==='answered'&&!item.read)){
          await apiPatch('/api/v2/question-watches/'+encodeURIComponent(openId),{action:'read'},ctrl.signal);
        }
      }catch(e){
        if(!ctrl.signal.aborted&&!isAbort(e)){setItems(undefined);setError((e as Error).message);}
      }finally{reading=false;}
    }
    void refresh();
    window.addEventListener('focus',refresh);
    const timer=window.setInterval(refresh,60000);
    return ()=>{ctrl.abort();window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[turnId,runId,openId,attempt]);

  async function cancel(id:string){
    setChanging(id);
    try{
      await apiPatch('/api/v2/question-watches/'+encodeURIComponent(id),{action:'cancel'});
      setItems(previous=>previous?.filter(item=>item.id!==id));setAttempt(n=>n+1);
    }catch(e){setError((e as Error).message);}
    finally{setChanging(undefined);}
  }
  if(inline&&!items?.length&&!openId&&!error)return null;
  return <section className="question-followups" aria-label={inline?'本轮跟进':'我的跟进'}>
    {error&&<p role="alert">跟进记录读取或更新失败。<button type="button" className="link-btn" onClick={()=>setAttempt(n=>n+1)}>重试</button></p>}
    {!items&&!error&&!inline&&<p className="dim" role="status">正在读取跟进…</p>}
    {items?.length===0&&(!inline||openId)&&<p className="dim">{inline?'这条跟进已结束或暂不可查看。':'暂无待跟进的问题。'}</p>}
    {items?.map(item=><div key={item.id} className="question-followup">
      <strong>{item.status==='answered'?'有了新的回答依据':'有新依据时提醒我'}</strong>
      {!inline&&<Link to={questionWatchLink(item)}>{item.question}</Link>}
      <small>{fmtDateTime(item.answeredAt??item.createdAt)}</small>
      {item.answer&&<p>{item.answer}</p>}
      {item.sourceId&&<button type="button" className="link-btn" onClick={()=>onOpenSource({
        sourceId:item.sourceId!,...(item.revision!==undefined?{revision:item.revision}:{}),...(item.excerpt?{excerpt:item.excerpt}:{}),
        ...(item.locator?.page?{page:item.locator.page}:{}),
      })}>{item.sourceTitle??'查看原文'}{item.locator?.page?' · 第 '+item.locator.page+' 页':''}</button>}
      {item.status==='waiting'&&<button type="button" className="link-btn" disabled={changing===item.id} onClick={()=>void cancel(item.id)}>取消跟进</button>}
    </div>)}
  </section>;
}
