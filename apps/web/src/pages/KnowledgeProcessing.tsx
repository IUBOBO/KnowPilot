import {PageTitle} from '../components/PageTitle.tsx';
import {useCallback, useEffect, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {ApiError, apiGet, apiPost} from '../api.ts';
import {useDocumentUploads} from '../components/DocumentUploads.tsx';

type Job = {
  id: string; title?: string; sourceId?: string; kind?: string; status: string; cancelRequested?: boolean;
  canRetry?: boolean; pointCount?: number; denseCount?: number; errorCode?: string; error?: string;
  result?: {proposalId?: string}; updatedAt?: string;
};
type JobList = {jobs: Job[]} | {error: string; unavailable: boolean};
const labels: Record<string,string> = {queued:'排队中', running:'生成中', processing:'建立索引中', completed:'已完成', failed:'失败', cancelled:'已取消', superseded:'已由新任务替代'};
const tabs = [['upload','上传与解析'], ['indexing','检索索引'], ['generation','模型生成']] as const;

async function readJobs(path: string, signal: AbortSignal, single = false): Promise<JobList> {
  try {
    if (single) {
      const {job} = await apiGet<{job: Job}>(path, signal);
      return {jobs:[job]};
    }
    return await apiGet<{jobs: Job[]}>(path, signal);
  } catch (error) {
    const unavailable = error instanceof ApiError && [400,403,404].includes(error.status ?? 0);
    return {error: error instanceof Error ? error.message : '读取任务失败。', unavailable};
  }
}

export function KnowledgeProcessing() {
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job');
  const tab = jobId || params.get('tab') === 'generation' ? 'generation'
    : params.get('tab') === 'indexing' || params.has('source') ? 'indexing' : 'upload';
  const source = tab === 'indexing' ? params.get('source') : null;
  const path = tab === 'upload' ? null : jobId ? '/api/v2/knowledge-jobs/'+encodeURIComponent(jobId)+'?view=summary'
    : tab === 'generation' ? '/api/v2/knowledge-jobs?view=summary' : '/api/v2/index-jobs'+(source ? '?source='+encodeURIComponent(source) : '');
  const {queuePanel, pendingCount, refreshDocuments} = useDocumentUploads();
  const [result, setResult] = useState<{path: string; list: JobList}>();
  const [revision, setRevision] = useState(0);
  const [acting, setActing] = useState<string>();
  const [error, setError] = useState('');
  const reload = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!path) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const list = await readJobs(path, ctrl.signal, !!jobId);
      if (ctrl.signal.aborted) return;
      setResult({path, list});
      if ('error' in list ? list.unavailable : jobId && !list.jobs.some(j => ['running','queued'].includes(j.status))) return;
      timer = setTimeout(poll, 5000);
    };
    void poll();
    return () => { ctrl.abort(); clearTimeout(timer); };
  }, [revision, path, jobId]);

  async function act(job: Job) {
    setActing(job.id); setError('');
    try {
      const id = encodeURIComponent(job.id);
      if (tab === 'generation') {
        const reply = await apiPost<{cancelled: boolean}>('/api/v2/knowledge-jobs/'+id+'/cancel', {});
        if (reply.cancelled) setResult(previous => {
          if (!previous || previous.path !== path || !('jobs' in previous.list)) return previous;
          return {...previous, list: {jobs: previous.list.jobs.map(j => j.id === job.id ? {...j, cancelRequested:true} : j)}};
        });
      } else await apiPost('/api/v2/index-jobs/'+id+'/retry', {});
    } catch (e) { setError(e instanceof Error ? e.message : '操作失败，请刷新后重试。'); }
    finally { reload(); setActing(undefined); }
  }

  const list = result && result.path === path ? result.list : undefined;
  const jobs = list && 'jobs' in list ? list.jobs.filter(j => (!source || j.sourceId === source) && (tab!=='generation'||j.kind==='answer')) : [];
  const index = tab === 'indexing';
  return <section className="knowledge-main task-center">
    <header className="kp-page-heading"><div><PageTitle icon="patrol">任务中心</PageTitle><p>本机上传文件时请保持窗口打开。上传完成后，服务器会继续处理。</p></div>
      <button className="btn" onClick={() => {if (tab === 'upload') refreshDocuments(); else reload();}}>刷新状态</button>
    </header>
    {error && <p className="kp-error" role="alert">{error}</p>}
    <nav className="kp-tabs" aria-label="任务类型">{tabs.map(([key, label]) => {
      const count = key !== tab ? undefined : key === 'upload' ? pendingCount : !jobId && list && 'jobs' in list ? jobs.length : undefined;
      return <button key={key} aria-pressed={key === tab} className={key === tab ? 'active' : ''} onClick={() => {setError(''); setParams({tab:key});}}>
        {label}{count !== undefined && <small>{count}</small>}
      </button>;
    })}</nav>
    {jobId && <p>正在查看指定任务。 <Link to="/tasks?tab=generation">查看最近的生成任务</Link></p>}
    {source && <p className="dim">正在查看所选资料的索引任务。<button className="link-btn" onClick={() => setParams({tab})}>查看全部</button></p>}
    {tab === 'upload' ? queuePanel : !list ? <p role="status">正在读取任务…</p>
      : 'error' in list ? <p className="kp-error" role="alert">{list.error} {!list.unavailable && <button className="btn" onClick={reload}>重新读取</button>}</p>
      : !jobs.length ? <div className="kp-empty"><h2>没有处理任务</h2><p>{index ? '上传文档或发布知识后，索引任务会在这里显示。' : '确认资料与模型授权后，生成任务会在这里显示。'}</p><Link to="/library" className="btn">进入资料库</Link></div>
      : <div className="kp-table-scroll"><table className="processing-table"><thead><tr><th>资料 / 任务</th><th>状态</th><th>{index ? '索引覆盖' : '结果 / 提示'}</th><th>更新时间</th><th>操作</th></tr></thead>
        <tbody>{jobs.map(job => {
          const running = ['queued','running'].includes(job.status);
          const cancelling = !index && running && job.cancelRequested;
          return <tr key={job.id}>
            <td><strong>{job.title ?? (job.kind==='answer'?'资料问答':'文档解析')}</strong>
              <small>{index ? '保留原件与正式版本' : '私人任务'}</small></td>
            <td><span className={'status-pill '+job.status}>{cancelling ? '正在取消' : labels[job.status] ?? job.status}</span></td>
            <td>{index ? <>{job.pointCount ?? 0} 个记录 / {job.denseCount ?? 0} 个向量</>
              : job.error ?? job.errorCode ?? (job.status === 'completed' ? '已保存结果' : '')}
              {index && job.errorCode && <small>{job.errorCode}</small>}</td>
            <td>{job.updatedAt && <time dateTime={job.updatedAt}>{new Date(job.updatedAt).toLocaleString('zh-CN')}</time>}</td>
            <td><div className="task-actions">
              {!index && job.kind === 'answer' && running && <Link to={'/workbench?job='+encodeURIComponent(job.id)}>查看进度</Link>}
              {!index && running && !cancelling && <button className="btn" disabled={acting !== undefined} onClick={() => void act(job)}>取消</button>}
              {index && job.canRetry && <button className="btn" disabled={acting !== undefined} onClick={() => void act(job)}>重试</button>}
              {!index && job.kind === 'answer' && job.status === 'completed' && <Link to={'/workbench?mode=history&history='+encodeURIComponent('generation:'+job.id)}>查看回答</Link>}
            </div></td>
          </tr>;
        })}</tbody></table></div>}
    {index && <p className="dim processing-note">新索引就绪前，旧版本仍可检索。</p>}
    {tab === 'generation' && !jobId && <p className="dim processing-note">此处列出最近 100 个生成任务。中断后需重新确认资料范围和预算。</p>}
  </section>;
}
