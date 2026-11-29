import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { meetingReminderRanges,type MeetingNotification,type MeetingNotificationInbox,type MeetingReminderPreferences } from '@knowpilot/shared';
import { apiGet,apiPost,apiPut,isAbort,toApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { meetingNotificationApi, refreshNotificationBadge } from '../components/MeetingNotificationBadge.tsx';
import './meeting-notifications.css';

const preferencesUrl=meetingNotificationApi+'/preferences';
const labels = {
  record:{title:'确认个人组会记录',body:'会后提交已开放，可整理并确认你的个人记录。', action:'打开会后提交'},
  progress:{title:'本周期科研进展',body:'可以自愿记录当前进展，材料可选。',action:'查看周期进展'},
  preparation:{title:'准备下次组会',body:'即将召开组会，可核对本周期进展与待讨论事项。',action:'查看组会准备报告'},
} as const;

function target(n:MeetingNotification,owner:string): string {
  if(n.kind==='progress') return '/research-progress?'+new URLSearchParams({series:n.seriesId,sequence:String(n.sequence),owner});
  const meeting='/meetings/'+encodeURIComponent(n.occurrenceId!);
  return n.kind==='record' ? meeting+'/submissions/'+encodeURIComponent(owner) : '/meeting-preparation/'+encodeURIComponent(n.occurrenceId!)+'/'+encodeURIComponent(owner);
}

const prefFields = [
  {key:'record',timing:'recordAfterHours',label:'会后记录确认',unit:'召开后（小时）'},
  {key:'progress',timing:'progressAfterDays',label:'自愿更新周期进展',unit:'周期开始后（天）'},
  {key:'preparation',timing:'preparationBeforeHours',label:'下次组会准备',unit:'召开前（小时）'},
] as const;

export default function MeetingNotificationsPage(){
  const {user}=useAuth();
  return user ? <Notifications key={user.id} owner={user.id} student={user.role==='member'} /> : null;
}

function Notifications({owner,student}:{owner:string;student:boolean}){
  const [inbox,setInbox]=useState<MeetingNotificationInbox>();
  const [preferences,setPreferences]=useState<MeetingReminderPreferences>();
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [inboxError,setInboxError]=useState(''),[prefsError,setPrefsError]=useState('');
  const [reloadInbox,setReloadInbox]=useState(0),[reloadPrefs,setReloadPrefs]=useState(0);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    void apiGet<MeetingNotificationInbox>(meetingNotificationApi,controller.signal).then(page=>{
      if(!controller.signal.aborted){setInbox(page);setInboxError('');refreshNotificationBadge();}
    }).catch(e=>{if(!isAbort(e)&&!controller.signal.aborted)setInboxError(toApiError(e).message);});
    return ()=>controller.abort();
  },[reloadInbox]);
  useEffect(()=>{
    if(!student)return;
    const controller=new AbortController();
    void apiGet<MeetingReminderPreferences>(preferencesUrl,controller.signal).then(prefs=>{
      if(!controller.signal.aborted){setPreferences(prefs);setPrefsError('');}
    }).catch(e=>{if(!isAbort(e)&&!controller.signal.aborted)setPrefsError(toApiError(e).message);});
    return ()=>controller.abort();
  },[reloadPrefs,student]);

  async function perform(op:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;
    setBusy(true);setError('');setNotice('');
    try {await op();}
    catch(error){setError(toApiError(error).message);}
    finally {lock.current=false;setBusy(false);}
  }
  function mark(item:MeetingNotification){
    void perform(async()=>{
      const {readAt}=await apiPost<{readAt:string}>(meetingNotificationApi+'/'+encodeURIComponent(item.id)+'/read',{});
      setInbox(page=>page?{...page,unread:Math.max(0,page.unread-1),items:page.items.map(old=>old.id===item.id?{...old,readAt}:old)}:page);
      refreshNotificationBadge();
      setNotice('已标记为已读。');
    });
  }
  function nextPage(cursor:string){
    void perform(async()=>{
      const next=await apiGet<MeetingNotificationInbox>(meetingNotificationApi+'?before='+encodeURIComponent(cursor));
      setInbox(page=>page?{...next,items:[...page.items,...next.items]}:next);
    });
  }

  return <section className="meeting-notifications">
    <div className="page-head"><h1>组会通知</h1></div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    <div className="card">
      <div className="notification-head"><h2>站内提醒{inbox?' · '+inbox.unread+' 条未读':''}</h2>
        {(inbox||inboxError)&&<button type="button" disabled={busy} onClick={()=>{setInboxError('');setReloadInbox(n=>n+1);}}>刷新列表</button>}
      </div>
      {inboxError&&<p role="alert">通知列表读取失败。{inboxError}</p>}
      {!inbox&&!inboxError&&<p role="status">正在读取通知…</p>}
      {inbox?.items.length===0&&<p>暂无组会提醒。</p>}
      {inbox&&inbox.items.length>0&&<ul className="notification-list">{inbox.items.map(item=>{
        const label=labels[item.kind];
        return <li key={item.id}>
          <div className="notification-head"><h3>{label.title}</h3><span className={item.readAt?'notification-read':'notification-unread'}>{item.readAt?'已读':'未读'}</span></div>
          <p>{label.body}</p>
          <time dateTime={item.receivedAt}>{new Date(item.receivedAt).toLocaleString()}</time>
          <div className="notification-actions"><Link to={target(item,owner)}>{label.action}</Link>
            {!item.readAt&&<button type="button" disabled={busy} aria-label={'标为已读 · '+label.title} onClick={()=>mark(item)}>标为已读</button>}</div>
        </li>;
      })}</ul>}
      {inbox?.next&&<button type="button" disabled={busy} onClick={()=>nextPage(inbox.next!)}>加载更早的通知</button>}
    </div>
    <section className="card notification-channels" aria-labelledby="meeting-notification-channels">
      <h2 id="meeting-notification-channels">通知渠道</h2>
      <p>站外通知未启用。组会提醒会发到站内，可在这里查看。</p>
    </section>
    {student&&prefsError&&<div className="card"><h2>提醒偏好</h2><p role="alert">偏好读取失败。{prefsError}</p>
      <button type="button" onClick={()=>{setPrefsError('');setReloadPrefs(n=>n+1);}}>重新读取偏好</button></div>}
    {preferences&&<form className="card" onSubmit={e=>{e.preventDefault();void perform(async()=>{
      setPreferences(await apiPut<MeetingReminderPreferences>(preferencesUrl,preferences));
      setNotice('提醒偏好已保存。');
    });}}>
      <h2>提醒偏好</h2>
      <fieldset disabled={busy} className="notification-preferences">
        <legend>我的站内提醒</legend>
        {prefFields.map(field=>{
          const [min,max]=meetingReminderRanges[field.timing];
          const value=preferences[field.timing];
          return <div key={field.key}>
            <label><input type="checkbox" checked={preferences[field.key]} onChange={e=>setPreferences({...preferences,[field.key]:e.target.checked})}/> {field.label}</label>
            <label>{field.unit} <input type="number" min={min} max={max} required value={Number.isFinite(value)?value:''}
              onChange={e=>setPreferences({...preferences,[field.timing]:e.target.valueAsNumber})}/></label>
          </div>;
        })}
        <button type="submit">保存提醒偏好</button>
      </fieldset>
    </form>}
  </section>;
}
