import {useCallback, useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Link} from 'react-router-dom';
import type {AskResponse} from '@knowpilot/shared';
import {ApiError, apiGet, apiPost, isAbort, toApiError} from '../../api.ts';
import {ErrorNotice} from '../../components/ErrorNotice.tsx';
import {HistoryBody, stateLabel, type HistorySourceActions} from './ChatHistorySidebar.tsx';

interface Run {
  id: string;
  question: string;
  revision: number;
  started_at: string;
  response: AskResponse | null;
  status: 'admitted' | 'running' | 'paused' | 'failed' | 'cancelled' | 'completed';
}
interface RunPage {
  items: Run[];
  nextOffset: number | null;
  otherActiveRun?: string;
}
interface Props {
  selected: string;
  active: boolean;
  focusedRunId?: string;
  historyThread: string;
  historyHost: HTMLElement | null;
  historyActions: HistorySourceActions;
  onHistorySelected: () => void;
  onUnavailable: () => void;
  onLoaded: () => void;
  onResult: (result: AskResponse) => void;
  onRedacted: (id: string) => void;
  onPending: (run: Run | null) => void;
  refresh: number;
  consent: boolean;
}
function unfinished(run: Run) {
  return run.status !== 'completed' && run.status !== 'cancelled';
}

/** Opening a saved conversation only reads state. Model execution requires an explicit action. */
export function ResearchSession({selected, active, focusedRunId, historyThread, historyHost, historyActions,
  onUnavailable, onLoaded, onResult, onRedacted, onPending, onHistorySelected, refresh, consent}: Props) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [otherActiveRun, setOtherActiveRun] = useState<string>();
  const [preview, setPreview] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const lastTerminal = useRef<string | null>(null);
  const revision = useRef(0);
  const mounted = useRef(false);
  const pending = runs.find(unfinished);
  const running = pending?.status === 'running' || pending?.status === 'admitted';
  const historyUrl = '/api/v1/research-topics/' + encodeURIComponent(selected) + '/history?thread=' + encodeURIComponent(historyThread);

  const load = useCallback(async (offset = 0) => {
    const stamp = offset ? revision.current : ++revision.current;
    try {
      const page = await apiGet<RunPage>(historyUrl + '&offset=' + offset, undefined, {cache: 'no-store'});
      if (!mounted.current || stamp !== revision.current) return;
      setError(null);
      setRuns(prev => offset ? [...new Map([...prev, ...page.items].map(run => [run.id, run])).values()] : page.items);
      setNextOffset(page.nextOffset);
      for (const run of page.items) {
        if (run.status === 'completed' && !run.response) {
          onRedacted(run.id);
          setPreview(prev => prev?.id === run.id ? null : prev);
        }
      }
      if (offset) return;
      setOtherActiveRun(page.otherActiveRun);
      onPending(page.items.find(unfinished) ?? null);
      const latest = page.items[0];
      if (latest?.status === 'completed' && latest.response && (!focusedRunId || latest.id === focusedRunId) && lastTerminal.current !== latest.id) {
        lastTerminal.current = latest.id;
        onResult(latest.response);
      }
      onLoaded();
    } catch (e) {
      if (!mounted.current || stamp !== revision.current || isAbort(e)) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        onUnavailable();
      } else {
        setError(toApiError(e));
      }
    }
  }, [historyUrl, onLoaded, onPending, onRedacted, onResult, onUnavailable, focusedRunId]);

  useEffect(() => {
    if (!active) return;
    mounted.current = true;
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      mounted.current = false;
      revision.current++;
      window.removeEventListener('focus', onFocus);
    };
  }, [active, load, refresh]);

  useEffect(() => {
    if (!active || !running) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === 'visible') await load();
      if (!cancelled) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => {cancelled = true; clearTimeout(timer);};
  }, [active, running, load]);

  async function updateRun(action: 'pause' | 'resume' | 'cancel') {
    if (!pending || busy || (action === 'resume' && !consent)) return;
    setBusy(true);
    try {
      const body = action === 'resume' ? {revision: pending.revision, consentConfirmed: true} : {};
      await apiPost('/api/v1/research-runs/' + encodeURIComponent(pending.id) + '/' + action, body);
      if (mounted.current) await load();
    } catch (e) {
      if (mounted.current) setError(toApiError(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function showRun(run: Run) {
    if (!run.response) return;
    if (pending) setPreview(run);
    else {
      onResult(run.response);
      onHistorySelected();
    }
  }

  return <>
    {error && <><ErrorNotice error={error}/><button className="link-btn" onClick={() => void load()}>重新读取会话</button></>}
    {pending && <div role="status" className="research-task-status">
      <strong>{pending.status === 'paused' ? '研究已暂停' : pending.status === 'failed' ? '研究未完成' : '正在研究'}</strong>
      <span> · {pending.question}</span>
      {pending.status === 'running' && <button disabled={busy} onClick={() => void updateRun('pause')}>暂停任务</button>}
      {(pending.status === 'paused' || pending.status === 'failed') && <button disabled={busy || !consent} onClick={() => void updateRun('resume')}>继续任务</button>}
      <button disabled={busy} onClick={() => void updateRun('cancel')}>取消任务</button>
    </div>}
    {otherActiveRun && <Link className="btn" to={'/workbench?mode=deep&run=' + encodeURIComponent(otherActiveRun)}>查看未结束的研究任务</Link>}
    {historyHost && createPortal(<section className="current-conversation-history">
      {preview ? <>
        <button className="btn" onClick={() => setPreview(null)}>返回当前会话</button>
        <HistoryBody detail={{kind:'research', question:preview.question, status:preview.status, response:preview.response}} {...historyActions}/>
      </> : <>
        {runs.length ? <ol>
          {runs.map(run => <li key={run.id}>
            <button type="button" disabled={!run.response} onClick={() => showRun(run)}>{run.question}</button>
            <span className="dim"> · {run.status === 'completed' && !run.response ? '来源已变化，回答已隐藏' : stateLabel(run.status)}</span>
          </li>)}
        </ol> : <p className="dim">这次会话还没有提问。</p>}
        {nextOffset !== null && <button type="button" onClick={() => void load(nextOffset)}>加载更早的历史</button>}
      </>}
    </section>, historyHost)}
  </>;
}
