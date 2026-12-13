import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SourceObjection } from '@knowpilot/shared';
import { apiGet, apiPost, isAbort } from '../../api.ts';
import { fmtDateTime } from '../../format.ts';
import { Button } from '../ui/controls.tsx';
import './source-objections.css';

type Props = {
  sourceId: string;
  revision: number;
  canRaise: boolean;
  canResolve: boolean;
  focusId?: string | undefined;
  onRead: (revision: number, objectionId: string) => void;
};

function ObjectionForm({ label, action, placeholder, submit }: {
  label: string; action: string; placeholder: string; submit: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    setError('');
    try {
      await submit(text.trim());
      setText('');
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <form onSubmit={send}>
    <label className="kp-field">{label}
      <textarea rows={3} maxLength={1000} value={text} placeholder={placeholder} required
        readOnly={busy} onChange={event => setText(event.target.value)}/>
    </label>
    {error && <p className="kp-error" role="alert">{error}</p>}
    <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>{action}</Button>
  </form>;
}

export function SourceObjections({ sourceId, revision, canRaise, canResolve, focusId, onRead }: Props) {
  const path = '/api/v2/sources/' + encodeURIComponent(sourceId) + '/objections';
  const [items, setItems] = useState<SourceObjection[]>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const submission = useRef<{reason: string; requestId: string} | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void apiGet<{items: SourceObjection[]}>(path, controller.signal, {cache:'no-store'}).then(data => {
      if (!controller.signal.aborted) setItems(data.items);
    }).catch(reason => {
      if (!controller.signal.aborted && !isAbort(reason)) setError((reason as Error).message);
    });
    return () => controller.abort();
  }, [path, attempt]);

  async function raise(reason: string) {
    if (submission.current?.reason !== reason) submission.current = {reason, requestId: crypto.randomUUID()};
    const {item} = await apiPost<{item: SourceObjection}>(path, {revision, ...submission.current});
    submission.current = null;
    setItems(current => [item, ...(current ?? []).filter(other => other.id !== item.id)]);
    setNotice('已提交给资料维护人核对。');
  }
  async function resolve(id: string, response: string) {
    const {item} = await apiPost<{item: SourceObjection}>(path + '/' + encodeURIComponent(id) + '/resolve', {response});
    setItems(current => current?.map(other => other.id === id ? item : other));
    setNotice('已保存处理说明，提出人可以查看。');
  }

  const visible = focusId ? items?.filter(item => item.id === focusId) : items;
  return <section className="source-objections" aria-label="资料质疑">
    {error ? <p role="alert" className="kp-error">{error} <Button size="small" onClick={() => setAttempt(n => n + 1)}>重试</Button></p> :
      !items ? <p className="dim" role="status">正在读取质疑记录…</p> : <>
        {canRaise && !focusId && <ObjectionForm label="质疑说明" action="提交质疑"
          placeholder="哪一段内容需要核对？写下你的疑问或依据。" submit={raise}/>}
        {visible?.map(item => <article key={item.id} className="source-objection">
          <header>
            <strong>{item.resolvedAt ? '已处理' : '待核对'}</strong>
            <time dateTime={item.createdAt}>{fmtDateTime(item.createdAt)}</time>
          </header>
          {item.reporterName && <small>提出人 · {item.reporterName}</small>}
          <p>{item.reason}</p>
          <Button size="small" onClick={() => onRead(item.revision, item.id)}>核对版本 {item.revision} 原文</Button>
          {item.resolvedAt ? <div className="objection-response"><strong>处理说明</strong><p>{item.response}</p></div> :
            canResolve && <ObjectionForm label="处理说明" action="回复并完成核对" submit={response => resolve(item.id, response)}
              placeholder="根据原文，你的核对结果是什么？"/>}
        </article>)}
        {visible?.length === 0 && <p className="dim">{focusId ? '找不到这条质疑，或你已没有查看权限。' :
          canResolve ? '这份资料暂时没有收到质疑。' : '你还没有对这份资料提出过质疑。'}</p>}
      </>}
    {notice && <p role="status" className="kp-success">{notice}</p>}
  </section>;
}
