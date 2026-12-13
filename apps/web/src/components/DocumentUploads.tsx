import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  DocumentIngestJob, DocumentIngestStatus, ListDocumentIngestJobsResponse, Material, UploadDocumentResponse,
} from '@knowpilot/shared';
import { apiGet, apiPost, apiUploadForm, isAbort, toApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { describeParsingFailure } from '../document-parsing.ts';
import { useFocusTarget } from '../use-focus-target.ts';
import { Link, useLocation } from 'react-router-dom';
import './document-uploads.css';
import {DocumentParsePanel} from './knowledge/DocumentParsePanel.tsx';

const JOBS_PATH = '/api/v1/document-ingest-jobs';
const UPLOAD_CONCURRENCY = 2;
const LABELS: Record<DocumentIngestStatus, string> = {
  QUEUED: '排队中', PROCESSING: '解析中', INDEXING: '建立索引', COMPLETED: '已完成', FAILED: '解析失败',
};

function isPending(job: DocumentIngestJob): boolean {
  return job.status === 'QUEUED' || job.status === 'PROCESSING' || job.status === 'INDEXING';
}

interface Transfer {
  id: string;
  file: File;
  material: Material;
  title: string;
  status: 'waiting' | 'sending' | 'failed';
  percent?: number;
  error?: string;
}

interface UploadContext {
  enqueue(files: readonly File[], material: Material, title: string): void;
  documentListRevision: string;
  refreshDocuments(): void;
  queuePanel: ReactNode;
  pendingCount: number;
}

const Context = createContext<UploadContext | null>(null);

export function useDocumentUploads(): UploadContext {
  const value = useContext(Context);
  if (value === null) throw new Error('文档上传需放在已登录的页面布局中。');
  return value;
}

export function DocumentUploads({ children }: { children: ReactNode }) {
  const { can, user } = useAuth();
  return <UploadQueue key={user?.id} enabled={can('material.upload')}>{children}</UploadQueue>;
}

function UploadQueue({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const [parseDocument,setParseDocument]=useState<string>();
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [jobs, setJobs] = useState<readonly DocumentIngestJob[]>([]);
  const [duplicates, setDuplicates] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<{text: string; focus?: string}>();
  const [pollError, setPollError] = useState('');
  const [retryErrors, setRetryErrors] = useState<Record<string, string>>({});
  const active = useRef(new Map<string, AbortController>());
  const retries = useRef(new Map<string, AbortController>());
  const nextTransferId = useRef(0);
  const version = useRef(0);
  const previous = useRef<readonly DocumentIngestJob[] | null>(null);
  const [pollRevision, setPollRevision] = useState(0);
  const hasPending = transfers.some((item) => item.status !== 'failed') || jobs.some(isPending);

  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const uploadTabOpen = pathname === '/tasks' && !params.has('job') && !params.has('source')
    && !['generation', 'indexing'].includes(params.get('tab') ?? '');
  const focus = params.get('focus');
  useFocusTarget('upload-task-', uploadTabOpen && (jobs.some(job => job.jobId === focus) || transfers.some(item => 'transfer-' + item.id === focus)));
  const observeJobs = enabled && (uploadTabOpen || hasPending);

  const refresh = useCallback(() => {
    version.current += 1;
    setPollRevision((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!observeJobs) return;
    const resume = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [observeJobs, refresh]);

  useEffect(() => {
    if (!observeJobs) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const requestedVersion = version.current;
      try {
        const { items } = await apiGet<ListDocumentIngestJobsResponse>(JOBS_PATH, abort.signal, { cache: 'no-store' });
        if (abort.signal.aborted || requestedVersion !== version.current) return;
        setJobs(items);
        setPollError('');
        const prior = previous.current;
        if (prior !== null) {
          const statuses = new Map(prior.map((job) => [job.jobId, job.status]));
          const changed = items.filter((job) => !isPending(job) &&
            statuses.has(job.jobId) && statuses.get(job.jobId) !== job.status);
          if (changed.length === 1) {
            const item = changed[0]!;
            setNotice({text: item.fileName + '：' + LABELS[item.status], focus: item.jobId});
          } else if (changed.length > 1) {
            const failed = changed.filter((job) => job.status === 'FAILED').length;
            setNotice({text: '解析完成 ' + (changed.length - failed) + ' 份，失败 ' + failed + ' 份。'});
          }
        }
        previous.current = items;
      } catch (error) {
        if (!isAbort(error)) setPollError(toApiError(error).message);
      } finally {
        if (!abort.signal.aborted && hasPending) timer = setTimeout(poll, 1500);
      }
    }
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [observeJobs, hasPending, pollRevision]);

  useEffect(() => () => {
    active.current.forEach((request) => request.abort());
    retries.current.forEach((request) => request.abort());
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const ready = transfers.filter((item) => item.status === 'waiting' && !active.current.has(item.id));
    for (const item of ready.slice(0, UPLOAD_CONCURRENCY - active.current.size)) {
      const controller = new AbortController();
      active.current.set(item.id, controller);
      setTransfers((current) => current.map((entry) => entry.id === item.id ? { ...entry, status: 'sending' } : entry));
      const form = new FormData();
      form.set('file', item.file);
      form.set('material', item.material);
      form.set('consentConfirmed', 'true');
      if (item.title !== '') form.set('title', item.title);
      void apiUploadForm<UploadDocumentResponse>('/api/v1/documents', form, controller.signal, (percent) => {
        setTransfers((current) => current.map((entry) => entry.id === item.id ? { ...entry, percent } : entry));
      }).then(({ job, duplicated }) => {
        if (controller.signal.aborted) return;
        const upsert = (current: readonly DocumentIngestJob[]) => [job, ...current.filter((entry) => entry.jobId !== job.jobId)];
        setJobs(upsert);
        previous.current = upsert(previous.current ?? []);
        if (duplicated) {
          setDuplicates((current) => current.includes(job.jobId) ? current : [...current, job.jobId]);
        }
        setNotice({text: item.file.name + (duplicated ? '：已复用相同内容的文档。' : '：已接收上传。'), focus: job.jobId});
        refresh();
        setTransfers((current) => current.filter((entry) => entry.id !== item.id));
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const detail = describeParsingFailure(toApiError(error), 'upload');
        setTransfers((current) => current.map((entry) => entry.id === item.id ?
          { ...entry, status: 'failed', error: detail } : entry));
        setNotice({text: item.file.name + '：上传失败。', focus: 'transfer-' + item.id});
      }).finally(() => active.current.delete(item.id));
    }
  }, [enabled, transfers]);

  function enqueue(files: readonly File[], material: Material, title: string) {
    if (!enabled) return;
    const additions = files.map((file): Transfer => ({
      id: String(++nextTransferId.current), file, material, title, status: 'waiting',
    }));
    setTransfers((current) => [...current, ...additions]);
    setNotice({text: '已将 ' + additions.length + ' 份文档加入上传队列。', ...(additions.length === 1 && {focus: 'transfer-' + additions[0]!.id})});
  }

  async function retryJob(job: DocumentIngestJob) {
    if (retries.current.has(job.jobId)) return;
    const controller = new AbortController();
    retries.current.set(job.jobId, controller);
    setRetryErrors((current) => ({ ...current, [job.jobId]: '' }));
    try {
      const currentJob = await apiPost<DocumentIngestJob>(JOBS_PATH + '/' + job.jobId + '/retry', {}, controller.signal);
      if (controller.signal.aborted) return;
      const update = (current: readonly DocumentIngestJob[]) =>
        current.map((item) => item.jobId === job.jobId ? currentJob : item);
      setJobs(update);
      if (previous.current !== null) previous.current = update(previous.current);
      refresh();
    } catch (error) {
      if (!controller.signal.aborted) setRetryErrors((current) => ({ ...current, [job.jobId]: toApiError(error).message }));
    } finally {
      retries.current.delete(job.jobId);
    }
  }

  const pendingCount = transfers.filter((item) => item.status !== 'failed').length + jobs.filter(isPending).length;
  const documentListRevision = pollRevision + ':' + jobs.map((job) => job.documentId + job.status).sort().join('|');
  const queuePanel = enabled ? <div className="document-jobs-queue">
            {pollError !== '' && <p className="notice err" role="alert">暂时无法更新解析状态。{pollError} <button onClick={refresh}>重新读取任务</button></p>}
            {transfers.length + jobs.length === 0 && pollError === '' &&
              <p className="dim" role="status">{previous.current === null ? '正在读取上传任务…' : '暂无文档后台任务。'}</p>}
            <ul className="document-jobs-list">
              {transfers.map((item) => (
                <li key={item.id} id={'upload-task-transfer-' + item.id} className="document-jobs-item">
                  <strong>{item.file.name}</strong>
                  <span className={'pill ' + (item.status === 'failed' ? 'err' : 'warn')}>
                    {item.status === 'failed' ? '上传失败' : item.status === 'waiting' ? '等待上传' : '上传中'}
                  </span>
                  {item.status === 'sending' && item.percent !== undefined &&
                    <progress aria-label={item.file.name + ' 上传进度'} max={100} value={item.percent} />}
                  {item.status === 'failed' && (
                    <>
                      <p>{item.error}</p>
                      <div className="document-job-actions">
                        <button type="button" className="link-btn" onClick={() => setTransfers((current) => current.map((entry) =>
                          entry.id === item.id ? { ...entry, status: 'waiting', percent: 0 } : entry))}>重试上传</button>
                        <button type="button" className="link-btn" onClick={() => setTransfers((current) =>
                          current.filter((entry) => entry.id !== item.id))}>移除</button>
                      </div>
                    </>
                  )}
                </li>
              ))}
              {jobs.map((job) => (
                <li key={job.jobId} id={'upload-task-' + job.jobId} className="document-jobs-item">
                  <strong>{job.fileName}</strong>
                  <span className={'pill ' + (job.status === 'COMPLETED' ? 'ok' : job.status === 'FAILED' ? 'err' : 'warn')}>
                    {job.parse?({resource_wait:'等待解析资源',preview_ready:'解析预览已就绪',needs_review:'解析需要核对',ready:'索引已就绪',cancelled:'已取消'} as Record<string,string>)[job.parse.state]??LABELS[job.status]:LABELS[job.status]}
                  </span>
                  {duplicates.includes(job.jobId) && <p className="dim">已复用相同内容的文档。</p>}
                  {job.parse&&<button type="button" className="link-btn" onClick={()=>setParseDocument(job.documentId)}>查看解析与分块</button>}
                  {job.parse?.message&&<p className="dim">{job.parse.message}</p>}
                  {job.status === 'COMPLETED' && (!job.parse||job.parse.state==='ready') && job.ingest !== null && (
                    <p className="dim">已索引 {job.ingest.chunkCount} 个片段。
                      {job.ingest.embeddedChunkCount < job.ingest.chunkCount && ' 语义向量未覆盖全部片段，仍可使用关键词检索。'}
                    </p>
                  )}
                  {job.status === 'FAILED' && (
                    <>
                      <p>{job.error}</p>
                      <div className="document-job-actions">
                        {!['cancelled','superseded'].includes(job.parse?.state??'')&&<button type="button" className="link-btn" onClick={() => void retryJob(job)}>重试处理</button>}
                      </div>
                      {retryErrors[job.jobId] && <p role="alert">{retryErrors[job.jobId]}</p>}
                    </>
                  )}
                </li>
              ))}
            </ul>
  </div> : <p className="dim">当前账号没有文档上传权限；可查看检索索引与模型任务。</p>;
  return <Context.Provider value={{enqueue, documentListRevision, refreshDocuments: refresh, queuePanel, pendingCount}}>
    {children}
    {parseDocument&&<DocumentParsePanel sourceId={parseDocument} onClose={()=>setParseDocument(undefined)} onConfirmed={refresh}/>}
    {notice && <div className="document-jobs-notice"><span role="status">{notice.text}</span>
      <Link to={'/tasks?tab=upload' + (notice.focus ? '&focus=' + encodeURIComponent(notice.focus) : '')} onClick={() => setNotice(undefined)}>查看任务</Link>
      <button type="button" className="link-btn" aria-label="关闭任务提示" onClick={() => setNotice(undefined)}>关闭</button>
    </div>}
  </Context.Provider>;
}
