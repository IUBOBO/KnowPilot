import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { MentorCycleSummary, MentorMemberProfile, MentorMemberSummary, MentorSubmission, MentorWorkspace, TaskSubject } from '@knowpilot/shared';
import { apiGet, isAbort, toApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { ResearchHistoryPanel } from './ResearchGrowthPage.tsx';
import './mentor-workspace.css';
import {PageTitle} from '../components/PageTitle.tsx';

const workspace = '/mentor-workspace';
const api = '/api/v1' + workspace;
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function DateTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function memberPath({ groupId, owner }: TaskSubject) {
  return workspace + '/' + encodeURIComponent(groupId) + '/' + encodeURIComponent(owner);
}

function taskPath({ groupId, owner }: TaskSubject) {
  return '/research-tasks?' + new URLSearchParams({ group: groupId, owner });
}

function recordPath(meeting: string, owner: string, record?: string) {
  const path = '/meetings/' + encodeURIComponent(meeting) + '/submissions/' + encodeURIComponent(owner);
  return record ? path + '#record-' + encodeURIComponent(record) : path;
}

function useWorkspaceData<T>(url: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    apiGet<T>(url, request.signal).then(result => {
      if (!request.signal.aborted) setData(result);
    }).catch(cause => {
      if (!request.signal.aborted && !isAbort(cause)) setError(toApiError(cause).message);
    });
    return () => request.abort();
  }, [url, attempt]);
  return { data, error, retry: () => { setError(''); setData(undefined); setAttempt(value => value + 1); } };
}

function ReadStatus({ error, retry }: { error: string; retry: () => void }) {
  return error ? <p className="notice err" role="alert">{error} <button onClick={retry}>重新读取</button></p>
    : <p role="status">正在读取授权成员资料…</p>;
}

export default function MentorWorkspacePage() {
  const { group, owner } = useParams();
  const { user } = useAuth();
  if (user?.role !== 'mentor') return <section className="mentor-workspace"><h1>导师工作台</h1><p role="alert">导师工作台仅对导师开放。</p></section>;
  return <section className="mentor-workspace">
    {group && owner ? <MemberProfile key={group + '/' + owner} path={'/' + encodeURIComponent(group) + '/' + encodeURIComponent(owner)} /> : <Overview />}
  </section>;
}

function Overview() {
  const { data, error, retry } = useWorkspaceData<MentorWorkspace>(api);
  const groups = new Map<string, MentorMemberSummary[]>();
  for (const member of data?.members ?? []) {
    const id = member.subject.groupId;
    const members = groups.get(id);
    if (members) members.push(member);
    else groups.set(id, [member]);
  }

  return <>
    <header className="page-head"><PageTitle icon="users">导师工作台</PageTitle></header>
    {!data && <ReadStatus error={error} retry={retry} />}
    {data?.members.length === 0 && <p className="card">暂无授权指导的成员。</p>}
    {[...groups.values()].map(members => {
      const group = members[0]!.subject;
      return <section key={group.groupId} className="card mentor-group" aria-labelledby={'mentor-group-' + group.groupId}>
        <h2 id={'mentor-group-' + group.groupId}>{group.groupName}</h2>
        {members.map(member => <article key={member.subject.owner} className="mentor-member">
          <header>
            <h3><Link to={memberPath(member.subject)}>{member.subject.name} 的档案</Link></h3>
            {member.awaitingReview.length > 0 && <Link to={memberPath(member.subject) + '#mentor-task-reviews'}>
              {member.awaitingReview.length} 项待验收
            </Link>}
          </header>
          <div className="mentor-split">
            <Meetings member={member} />
            <Progress cycles={member.cycles} owner={member.subject.owner} />
          </div>
        </article>)}
      </section>;
    })}
  </>;
}

function MemberProfile({ path }: { path: string }) {
  const { data, error, retry } = useWorkspaceData<MentorMemberProfile>(api + path);
  return <>
    <header className="page-head"><PageTitle icon="users">{data ? data.subject.name + ' 的成员档案' : '成员科研档案'}</PageTitle>
      <Link className="btn" to={workspace}>返回导师工作台</Link>
    </header>
    {!data && <ReadStatus error={error} retry={retry} />}
    {data && <MemberDetail profile={data} />}
  </>;
}

function MemberDetail({ profile }: { profile: MentorMemberProfile }) {
  const { subject, pendingFeedback, awaitingReview, recent } = profile;
  useEffect(() => {
    if (window.location.hash === '#mentor-task-reviews') document.getElementById('mentor-task-reviews')?.scrollIntoView();
  }, []);

  return <>
    <p className="dim">{subject.groupName}</p>
    <div className="mentor-split">
      <section className="card"><h2>组会与提交</h2><Meetings member={profile} /></section>
      <section className="card"><h2>周期进展</h2><Progress cycles={profile.cycles} owner={subject.owner} /></section>
    </div>
    <div className="mentor-split">
      <section className="card"><h2>反馈管理</h2>
        {pendingFeedback.length === 0 ? <p>暂无本人待确认的反馈。</p> : <ul>
          {pendingFeedback.map(entry => <li key={entry.version}>
            <Link to={recordPath(entry.id, subject.owner, entry.version)}>
              核对 {entry.title} 第 {entry.revision} 版的 {entry.count} 条候选
            </Link>
            <p className="dim"><DateTime value={entry.startsAt} /></p>
          </li>)}
        </ul>}
        {recent?.record && <Link to={recordPath(recent.id, subject.owner, recent.record.id)}>为近期正式记录录入反馈</Link>}
      </section>
      <section className="card" id="mentor-task-reviews"><h2>待办与验收</h2>
        {awaitingReview.length === 0 ? <p>暂无待验收的任务。</p> : <ul>
          {awaitingReview.map(task => <li key={task.id}>
            <Link to={taskPath(subject) + '#task-' + encodeURIComponent(task.id) + '-' + task.revision}>{task.title}</Link>
            <span className="mentor-state mentor-state-action">待验收</span>
          </li>)}
        </ul>}
        <Link to={taskPath(subject)}>查看全部科研待办</Link>
      </section>
    </div>
    <section className="research-growth" aria-labelledby="mentor-history">
      <h2 id="mentor-history">历史指导与科研成长</h2>
      <ResearchHistoryPanel subject={subject} />
    </section>
  </>;
}

function Submission({ meeting, owner }: { meeting: MentorSubmission; owner: string }) {
  if (!meeting.submittedAt) return <span className="mentor-state">尚未提交</span>;
  if (!meeting.record) return <Link to={recordPath(meeting.id, owner)}>已提交，尚无有效正式记录</Link>;
  return <Link to={recordPath(meeting.id, owner, meeting.record.id)}>查看已确认记录（第 {meeting.record.revision} 版）</Link>;
}

function Meetings({ member }: { member: MentorMemberSummary }) {
  const { recent, upcoming, subject } = member;
  return <dl className="mentor-facts">
    <div><dt>最近召开</dt><dd>{recent ? <>
      {recent.title} <DateTime value={recent.startsAt} />
      <p><Submission meeting={recent} owner={subject.owner} /></p>
    </> : '暂无已召开场次'}</dd></div>
    <div><dt>下次组会</dt><dd>{upcoming ? <>{upcoming.title} <DateTime value={upcoming.startsAt} /> <details><summary>本场待讨论问题（{upcoming.questions.length}）</summary>{upcoming.questions.map(q=><p key={q.id}>{q.text} {q.href&&<Link to={q.href}>查看来源</Link>}</p>)}</details><p>{upcoming.preparation?'已保存第 '+upcoming.preparation.revision+' 版 · '+new Date(upcoming.preparation.createdAt).toLocaleString():'准备报告尚未保存'}</p><Link to={'/meeting-preparation/'+upcoming.id+'/'+subject.owner}>查看组会准备报告</Link></> : '暂无已排期场次'}</dd></div>
  </dl>;
}

function Progress({ cycles, owner }: { cycles: MentorCycleSummary[]; owner: string }) {
  if (!cycles.length) return <p>暂无组会系列。</p>;
  return <ul className="mentor-cycles">
    {cycles.map(({ series, title, sequence, startsAt, endsAt, latest }) => {
      const current = latest && latest.sequence === sequence;
      const progressUrl = latest && '/research-progress?' + new URLSearchParams({ series, owner, sequence: String(latest.sequence) }) +
        '#progress-' + encodeURIComponent(latest.id) + '-' + latest.revision;
      return <li key={series}>
        <strong>{title}{sequence !== null && '（第 ' + (sequence + 1) + ' 周期）'}</strong>
        {startsAt && endsAt && <p className="dim"><DateTime value={startsAt} /> 至 <DateTime value={endsAt} /></p>}
        <p>{current ? <span className="mentor-state mentor-state-current">本周期已更新</span> : sequence === null ? '尚未进入首个周期' : '本周期尚未更新'}</p>
        {latest && progressUrl && <>
          <p>{latest.excerpt || '进展包含链接或材料。'}</p>
          <p><Link to={progressUrl}>{current ? '查看本周期进展' : '查看最近一次进展'}</Link> <DateTime value={latest.updatedAt} /></p>
        </>}
      </li>;
    })}
  </ul>;
}
