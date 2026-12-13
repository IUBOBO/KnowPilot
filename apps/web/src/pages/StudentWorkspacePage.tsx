import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import type {StudentWorkspace,StudentMeetingRow} from '@knowpilot/shared';
import {useAuth} from '../auth.tsx';
import {apiGet,isAbort,toApiError} from '../api.ts';
import {PageTitle} from '../components/PageTitle.tsx';
import {Button} from '../components/ui/controls.tsx';
import './student-workspace.css';

const labels={planned:'计划中',rescheduled:'已改期',cancelled:'已取消',held:'已召开'};
const when=(iso:string,zone:string)=>new Date(iso).toLocaleString('zh-CN',{timeZone:zone});
const state=(m:StudentMeetingRow)=>m.draftReady?'草稿待本人核对':m.version?'已确认第 '+m.version+' 版':m.submission==='submitted'?'已提交，尚未确认':m.submission==='draft'?'会后提交草稿':m.canSubmit?'可填写会后提交':'无会后提交';
const record=(m:StudentMeetingRow,owner:string)=>'/meetings/'+encodeURIComponent(m.id)+'/submissions/'+encodeURIComponent(owner);
export default function StudentWorkspacePage(){
  const {user}=useAuth(),owner=user?.id,member=user?.role==='member';
  const [data,setData]=useState<StudentWorkspace>(),[group,setGroup]=useState(''),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{if(!member||!owner)return;
    const ac=new AbortController();setData(undefined);setError('');
    apiGet<StudentWorkspace>('/api/v1/student-workspace',ac.signal,{cache:'no-store'}).then(view=>{if(!ac.signal.aborted&&view.ownerId===owner)setData(view);})
      .catch(e=>{if(!isAbort(e))setError(toApiError(e).message);});return()=>ac.abort();
  },[owner,member,retry]);
  if(!member)return <section><h1>我的科研工作区</h1><p role="alert">学生本人可访问此工作区。</p></section>;
  const g=data?.groups.find(link=>link.id===group)??data?.groups[0];
  const work=g?.meetings.filter(m=>m.status==='held'&&(m.canSubmit||m.submission!=='none'))??[];
  const upcoming=g?.meetings.filter(m=>(m.status==='planned'||m.status==='rescheduled')&&Date.parse(m.startsAt)>=Date.now()).sort((a,b)=>a.startsAt.localeCompare(b.startsAt))??[];
  return <section className="student-workspace">
    <header className="page-head">
      <PageTitle icon="experience">我的科研工作区</PageTitle>
      {data && g && <label className="student-group-filter">我的课题组
        <select value={g.id} onChange={e=>setGroup(e.target.value)}>{data.groups.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select>
      </label>}
    </header>
    {error?<div className="kp-error" role="alert">{error} <Button size="small" onClick={()=>setRetry(n=>n+1)}>重新加载工作区</Button></div>:!data?<p className="kp-loading" role="status">正在读取本人组会和进展…</p>:!g?<div className="kp-empty"><h2>尚未加入课题组</h2><p>加入课题组后，可在这里查看个人组会和周期进展。</p></div>:<>
    {!g.active&&<p>已离组，本人的历史记录可供回看。</p>}
    <div className="student-overview"><section className="card"><h2>下一场组会</h2>{upcoming[0]?<><strong>{upcoming[0].title}</strong><p>{when(upcoming[0].startsAt,upcoming[0].timeZone)} · {labels[upcoming[0].status]}</p>
    <Link to={'/meetings/'+upcoming[0].id}>查看组会安排</Link></>:<p>暂无后续安排。</p>}{upcoming[0]&&<p><Link to={'/meeting-preparation/'+upcoming[0].id+'/'+data.ownerId}>查看组会准备报告</Link></p>}</section>
    <section className="card"><h2>科研待办</h2>
      <dl className="stat-grid student-task-counts">
        <div className="stat-cell"><dt className="stat-label">待处理</dt><dd className="stat-value">{g.tasks.active}</dd></div>
        <div className="stat-cell"><dt className="stat-label">其中阻塞</dt><dd className="stat-value">{g.tasks.blocked}</dd></div>
        <div className="stat-cell"><dt className="stat-label">已报告完成</dt><dd className="stat-value">{g.tasks.reported}</dd></div>
      </dl>
      <Link to={'/research-tasks?'+new URLSearchParams({group:g.id,owner:data.ownerId})}>查看我的待办</Link></section></div>
    <section className="card"><h2>会后提交与个人记录</h2>{!work.length?<p>尚无开放提交或已保存的会后记录。</p>:<ul>{work.map(m=><li key={m.id}><div><strong>{m.title} · 第 {m.sequence+1} 场</strong><p>{when(m.startsAt,m.timeZone)} · {state(m)}{!m.canSubmit?' · 只读':''}</p></div>
      <Link to={record(m,data.ownerId)+(m.draftReady?'#personal-record-draft':'')}>{m.draftReady?'核对个人草稿':m.submission==='submitted'?'查看记录与导师反馈':m.canSubmit?'填写会后提交':'回看会后提交'}</Link></li>)}</ul>}</section>
    <section className="card"><h2>周期科研进展</h2>{!g.series.length?<p>暂无组会系列。</p>:<ul>{g.series.map(s=><li key={s.id}><div><strong>{s.title}</strong><p>{s.cycle?'第 '+(s.cycle.sequence+1)+' 周期 · '+(s.updates?'已更新 '+s.updates+' 次':'尚未更新'):'首轮周期尚未开始'}{s.updatedAt?' · 最近更新 '+new Date(s.updatedAt).toLocaleString():''}</p></div>
      {s.cycle&&<Link to={'/research-progress?'+new URLSearchParams({series:s.id,owner:data.ownerId,sequence:String(s.cycle.sequence)})}>{g.active?'查看或更新进展':'回看周期进展'}</Link>}</li>)}</ul>}</section>
    <section className="card"><h2>个人历史</h2><Link to={'/research-history?'+new URLSearchParams({group:g.id,owner:data.ownerId})}>查看个人成长档案</Link>{work.some(m=>m.version)?<ul>{work.filter(m=>m.version).map(m=><li key={m.id}><Link to={record(m,data.ownerId)+'#record-'+m.versionId}>{m.title} · 第 {m.sequence+1} 场 · 已确认第 {m.version} 版</Link></li>)}</ul>:<p>暂无已确认的个人记录。</p>}</section>
    </>}</section>;
}
