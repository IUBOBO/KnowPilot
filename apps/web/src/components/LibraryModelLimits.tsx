import { useEffect, useState, type FormEvent } from 'react';
import { apiGet, apiPatch, isAbort, toApiError } from '../api.ts';

type Limits = {
  revision: number; usedRequests: number; reservedOrUsedTokens: number;
  maxDailyRequests: number; maxDailyTokens: number;
};

export function LibraryModelLimits({ editable = false }: { editable?: boolean }) {
  const path = '/api/v2/model-limits';
  const [limits, setLimits] = useState<Limits>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void apiGet<{ limits: Limits }>(path, controller.signal).then(data => {
      if (!controller.signal.aborted) setLimits(data.limits);
    }).catch(e => { if (!isAbort(e)) setError(toApiError(e).message); });
    return () => controller.abort();
  }, [reload]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!limits || saving) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      await apiPatch(path, {maxDailyTokens:limits.maxDailyTokens, maxDailyRequests:limits.maxDailyRequests, expectedRevision:limits.revision});
      const current = await apiGet<{limits:Limits}>(path);
      setLimits(current.limits);
      setNotice('已保存模型限额。');
    } catch (e) { setError(toApiError(e).message); }
    finally { setSaving(false); }
  }

  return <section className="card">
    <h2>资料库模型限额</h2>
    {error && <p role="alert">{error} <button type="button" className="link-btn" onClick={() => setReload(n => n + 1)}>重新读取</button></p>}
    {limits ? <>
      <p>今日请求 {limits.usedRequests} / {limits.maxDailyRequests} 次，已使用或预留 {limits.reservedOrUsedTokens.toLocaleString()} / {limits.maxDailyTokens.toLocaleString()} token。每日北京时间 08:00 重置。</p>
      {editable && <form className="kp-inline-form" onSubmit={save}>
        <label>每日请求上限<input type="number" min={1} max={10000} required disabled={saving} value={limits.maxDailyRequests}
          onChange={e => setLimits({...limits, maxDailyRequests: Number(e.target.value)})}/></label>
        <label>每日 token 上限<input type="number" min={24000} max={100000000} required disabled={saving} value={limits.maxDailyTokens}
          onChange={e => setLimits({...limits, maxDailyTokens: Number(e.target.value)})}/></label>
        <button className="btn" disabled={saving || !!error}>{saving ? '保存中…' : '保存模型限额'}</button>
      </form>}
    </> : !error && <p role="status">正在读取限额…</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
