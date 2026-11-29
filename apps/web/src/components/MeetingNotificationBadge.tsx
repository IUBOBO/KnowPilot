import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { apiGet } from '../api.ts';
import { useAuth } from '../auth.tsx';

export const meetingNotificationApi='/api/v1/meeting-notifications';
const changed='knowpilot:meeting-notification-read';

export function refreshNotificationBadge():void {
  window.dispatchEvent(new Event(changed));
}

export function MeetingNotificationBadge(){
  const {user}=useAuth();
  const {pathname}=useLocation();
  const actor=user?.role==='member'?user.id:undefined;
  const [count,setCount]=useState<{actor:string;unread:number}>();
  useEffect(()=>{
    if(!actor)return;
    const owner=actor;
    let pending:AbortController|undefined;
    function refresh(){
      pending?.abort();
      const request=new AbortController();
      pending=request;
      void apiGet<{unread:number}>(meetingNotificationApi+'/unread',request.signal).then(value=>{
        if(!request.signal.aborted)setCount({actor:owner,unread:value.unread});
      }).catch(()=>{if(!request.signal.aborted)setCount(undefined);});
    }
    refresh();
    const timer=window.setInterval(()=>{if(!document.hidden)refresh();},45_000);
    window.addEventListener(changed,refresh);
    return ()=>{pending?.abort();window.clearInterval(timer);window.removeEventListener(changed,refresh);};
  },[actor,pathname]);
  if(!count||count.actor!==actor||!count.unread)return null;
  return <span className="nav-notification-count" aria-label={count.unread+' 条组会通知未读'}>{count.unread>99?'99+':count.unread}</span>;
}
