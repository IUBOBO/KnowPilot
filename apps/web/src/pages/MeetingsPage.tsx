import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { MeetingInstanceDetail, MeetingGroupAccess, MeetingGroupConfiguration, MeetingInstance, MeetingSchedule } from '@knowpilot/shared';
import { apiGet, apiPatch, apiPost, apiPut, toApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { MeetingChannelPanel } from './meetings/MeetingChannelPanel.tsx';
import { GroupAccess } from './meetings/GroupAccess.tsx';
import { SubmissionLinks } from './meetings/SubmissionLinks.tsx';
import { RuleForm } from './meetings/RuleForm.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';

const labels={planned:'计划中',rescheduled:'已改期',held:'已召开',cancelled:'已取消'};
const dateText=(date:string,zone:string)=>new Date(date).toLocaleString('zh-CN',{timeZone:zone,hour12:false});
export default function MeetingsPage() {
  const {id}=useParams();
  return <MeetingView key={id??'overview'} id={id}/>;
}
function MeetingView({id}:{id:string|undefined}) {
  const {can,user}=useAuth();
  const admin=can('meeting.configure');
  const [group,setGroup]=useState('');
  const [version,setVersion]=useState(0);
  const [groups,setGroups]=useState<MeetingGroupAccess[]>([]);
  const [list,setList]=useState<MeetingInstance[]>([]);
  const [detail,setDetail]=useState<MeetingInstanceDetail>();
  const [config,setConfig]=useState<MeetingGroupConfiguration>();
  const [schedule,setSchedule]=useState<MeetingSchedule>();
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [readFailed,setReadFailed]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const locked=useRef(false);
  const [name,setName]=useState('');
  const [person,setPerson]=useState('');
  const [date,setDate]=useState('');
  const [time,setTime]=useState('09:00');
  const [action,setAction]=useState<'cancel'|'hold'>();
  const endpoint='/api/v1/meetings';
  const groupsUrl='/api/v1/meeting-groups';
  useEffect(()=>{
    const ac=new AbortController();
    const read=<T,>(path:string)=>apiGet<T>(path,ac.signal);
    setLoading(true); setReadFailed(false); setError('');
    async function load(){
      if(id){
        const view=await read<MeetingInstanceDetail>(endpoint+'/'+encodeURIComponent(id));
        const s=view.meeting.managing ? await read<MeetingSchedule>(groupsUrl+'/'+view.meeting.groupId+'/series/'+view.meeting.seriesId) : undefined;
        if(!ac.signal.aborted){setDetail(view);setSchedule(s);}
      }else{
        const [g,l]=await Promise.all([read<{items:MeetingGroupAccess[]}>(groupsUrl),read<{items:MeetingInstance[]}>(endpoint)]);
        const selected=g.items.find(x=>x.id===group)??g.items[0];
        const c=selected && admin ? await read<MeetingGroupConfiguration>(groupsUrl+'/'+selected.id+'/configuration') : undefined;
        if(!ac.signal.aborted){setGroups(g.items);setList(l.items);setConfig(c);}
      }
    }
    load().catch(e=>{if(!ac.signal.aborted){setReadFailed(true);setDetail(undefined);setConfig(undefined);setSchedule(undefined);setGroups([]);setList([]);setError(toApiError(e).message);}}).finally(()=>{if(!ac.signal.aborted)setLoading(false);});
    return ()=>ac.abort();
  },[id,group,version,admin]);
  async function mutate(run:()=>Promise<unknown>, success:string) {
    if(locked.current)return;
    locked.current=true;setBusy(true);setError('');setMessage('');
    try{await run();setMessage(success);setVersion(v=>v+1);}
    catch(e){setError(toApiError(e).message);}
    finally{locked.current=false;setBusy(false);setAction(undefined);}
  }
  const selected=groups.find(g=>g.id===group)??groups[0];
  const groupUrl=groupsUrl+'/'+selected?.id;
  const m=detail?.meeting;
  const seriesUrl=m ? groupsUrl+'/'+m.groupId+'/series/'+m.seriesId : '';
  const change=(body:Record<string,unknown>,success:string)=>mutate(()=>apiPatch(endpoint+'/'+id,{expectedRevision:m?.revision,...body}),success);
  const adjust=(body:Record<string,unknown>)=>mutate(()=>apiPatch(seriesUrl+'/occurrences/'+id,{expectedRevision:m?.revision,...body}),'场次状态已更新。');
  const candidate=detail?.candidates.find(c=>c.id===person)??detail?.candidates[0];
  return <div><div className="page-head"><h1>{id?'组会详情':'科研组会'}</h1>{id && <Link to="/meetings">返回组会列表</Link>}</div>
    {message && <p className="notice ok" role="status">{message}</p>}
    {error && <p className="notice err" role="alert">{error} <button onClick={()=>setVersion(v=>v+1)}>重新加载</button></p>}
    {readFailed ? null : loading && !groups.length && !detail ? <p role="status">正在读取组会…</p> : !id ? <>
      {admin && <section className="card"><h2>组会小组</h2><form onSubmit={e=>{e.preventDefault();void mutate(async()=>{
        const created=await apiPost<MeetingGroupAccess>(groupsUrl,{name});setGroup(created.id);setName('');},'小组已创建。');}}>
        <label>小组名称 <input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label> <button disabled={busy}>创建小组</button></form></section>}
      {selected && <section className="card"><label>管理小组 <select value={selected.id} onChange={e=>setGroup(e.target.value)}>
        {groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        {admin && config && <GroupAccess key={selected.id} busy={busy||loading} config={config} submit={c=>void mutate(()=>apiPut(groupUrl+'/access',c),'成员授权已更新。')}/>}
        {selected.canCreateSeries && <><h2>新建系列</h2><RuleForm busy={busy} save={rule=>void mutate(()=>apiPost(groupUrl+'/series',rule),'双周系列已创建。')}/></>}
      </section>}
      <SubmissionLinks />
      <section className="card"><h2>我的组会场次</h2>{list.length===0?<p>暂无可查看的场次。</p>:<ul>{list.map(o=><li key={o.id}><Link to={'/meetings/'+o.id}>{o.title} · 第 {o.sequence+1} 场</Link>　{dateText(o.startsAt,o.timeZone)}（{o.timeZone}）　{labels[o.status]}</li>)}</ul>}</section>
    </>:m && detail && <>
      <section className="card"><h2>{m.title} · 第 {m.sequence+1} 场</h2><p>{labels[m.status]}　{dateText(m.startsAt,m.timeZone)}（{m.timeZone}）</p>
        {m.heldAt && <p>确认召开时间　{dateText(m.heldAt,m.timeZone)}</p>}
        <p>{m.submissionOpen?'会后提交已开放':'会后提交已关闭'}{m.canSubmit?' · 你可提交个人记录':''}</p>
        {m.canSubmit && user && <Link to={'/meetings/'+m.id+'/submissions/'+user.id}>我的会后提交</Link>}
        {m.managing && m.status==='held' && <button disabled={busy} onClick={()=>void change({action:'window',enabled:!m.submissionOpen},'提交窗口已更新。')}>{m.submissionOpen?'关闭提交窗口':'开放提交窗口'}</button>}
      </section>
      <section className="card"><h2>{m.managing?'参与者快照':'我的参与记录'}</h2>
        {detail.participants.length===0?<p>暂无参与者。</p>:<ul>{detail.participants.map(p=><li key={p.userId}>{p.name} · {p.included?'已列入':'已移除'}{p.origin==='migration'?'（升级时记录）':''}
          {m.managing && p.included && m.status!=='cancelled' && <button className="link-btn" disabled={busy} onClick={()=>void change({action:'participant',userId:p.userId,enabled:false},'参与者已移除。')}>移除 {p.name}</button>}</li>)}</ul>}
        {m.managing && m.status!=='cancelled' && <><label>邀请组内成员 <select value={candidate?.id??''} onChange={e=>setPerson(e.target.value)}>{detail.candidates.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label> <button disabled={busy||!candidate||detail.participants.some(p=>p.userId===candidate.id&&p.included)} onClick={()=>void change({action:'participant',userId:candidate?.id,enabled:true},'参与者已加入。')}>加入本场</button></>}
      </section>
      {m.managing && schedule && <section className="card"><h2>负责人操作</h2>
        {(m.status==='planned'||m.status==='rescheduled') && <><button disabled={busy} onClick={()=>setAction('hold')}>确认已召开</button> <button disabled={busy} onClick={()=>setAction('cancel')}>取消本场</button>
          <form onSubmit={e=>{e.preventDefault();void adjust({action:'reschedule',date,localTime:time,timeZone:m.timeZone});}}>
          <label>本场新日期 <input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label>新时间（{m.timeZone}） <input required type="time" value={time} onChange={e=>setTime(e.target.value)}/></label> <button disabled={busy}>仅改本场</button></form></>}
        <details><summary>修改未来系列安排</summary><RuleForm series={schedule.series} busy={busy} save={rule=>void mutate(()=>apiPatch(seriesUrl+'/rule',{...rule,expectedRevision:schedule.series.revision}),'双周规则已更新。')}/></details>
      </section>}
      {m.managing && schedule && <MeetingChannelPanel groupId={m.groupId} occurrenceId={m.id} schedule={schedule}
        onChanged={success=>{setMessage(success);setVersion(v=>v+1);}} />}
      <ConfirmDialog open={!!action} title={action==='cancel'?'取消本场组会？':'确认本场已召开？'} confirmLabel="确认" busyLabel="正在保存…" cancelLabel="返回" danger={action==='cancel'} busy={busy}
        onConfirm={()=>void adjust({action})} onCancel={()=>{if(!locked.current)setAction(undefined);}}>
        {action==='cancel'?'取消后将关闭本场安排。':'确认召开后将向本场参与者开放会后提交。'}</ConfirmDialog>
    </>}
  </div>;
}
