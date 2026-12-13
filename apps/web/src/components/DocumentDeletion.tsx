import { useEffect, useRef, useState } from 'react';
import type { DocumentDeletionResult, DocumentSummary } from '@knowpilot/shared';
import { apiDelete, apiGet, isAbort, toApiError } from '../api.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

export function DocumentDeletion({ target, onClose, onBusy, refresh }: {
  target: Pick<DocumentSummary, 'id' | 'title'> | null;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
  refresh: () => void;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DocumentDeletionResult | null>(null);
  const [error, setError] = useState('');
  const pending = result !== null && result.status !== 'deleted' ? result : null;

  useEffect(() => {
    if (!pending) return;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll(accepted: DocumentDeletionResult) {
      try {
        const { pending: state } = await apiGet<{ pending: DocumentDeletionResult | null }>(
          '/api/v1/documents/' + encodeURIComponent(accepted.documentId) + '/deletion', ac.signal);
        if (ac.signal.aborted) return;
        setError('');
        if (state === null) {
          setResult({ ...accepted, status: 'deleted' });
          onBusy(false);
          refresh();
          return;
        }
        if (accepted.status !== state.status) {
          setResult(state);
          refresh();
          return;
        }
      } catch (err) {
        if (isAbort(err) || ac.signal.aborted) return;
        setError('暂时无法查询删除进度：' + toApiError(err).message);
      }
      if (!ac.signal.aborted) timer = setTimeout(() => void poll(accepted), 1500);
    }
    timer = setTimeout(() => void poll(pending), 1000);
    return () => { ac.abort(); clearTimeout(timer); };
  }, [pending, refresh, onBusy]);

  async function confirm() {
    if (!target || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const response = await apiDelete<DocumentDeletionResult>('/api/v1/documents/' + encodeURIComponent(target.id));
      setResult(response);
      onBusy(response.status !== 'deleted');
      onClose();
      refresh();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <>
    {result && <p className={result.status === 'deleted' ? 'notice ok' : 'notice warn'} role="status">
      {result.status === 'deleted' ? '已删除《' + result.title + '》。'
        : result.status === 'stopping' ? '正在等待《' + result.title + '》的解析安全停止。'
        : '《' + result.title + '》的索引已删除，原件清理尚未完成。请检查文件占用和上传目录权限，后台会自动重试。'}
      {pending && <button type="button" className="link-btn" onClick={() => {
        setResult(null); setError(''); onBusy(false);
      }}>在后台继续</button>}
    </p>}
    {error && !target && <p className="notice err" role="alert">{error}</p>}
    <ConfirmDialog open={target !== null} title="删除知识库文档" confirmLabel="确认删除" cancelLabel="取消"
      busyLabel="正在删除…" busy={busy} danger onConfirm={() => void confirm()}
      onCancel={() => { if (!submitting.current) { setError(''); onClose(); } }}>
      <p>确定删除《<strong>{target?.title}</strong>》吗？</p>
      <p>删除后无法再检索这份文档，历史引用也无法打开对应片段。仅由这份文档使用的上传原件将一并删除。</p>
      {error && <p className="notice err" role="alert">{error}</p>}
    </ConfirmDialog>
  </>;
}
