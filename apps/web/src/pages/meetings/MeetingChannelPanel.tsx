import { useCallback, useEffect, useRef, useState } from 'react';
import type { MeetingSchedule } from '@knowpilot/shared';
import type { ScheduleCandidate } from '../../../../../packages/shared/src/meeting-channel.ts';
import { apiGet, apiPost, isAbort, toApiError } from '../../api.ts';

interface Props { groupId: string; occurrenceId: string; schedule: MeetingSchedule; onChanged: (message: string) => void }
export function MeetingChannelPanel(props: Props) {
  return <ChannelForm key={props.groupId + '/' + props.occurrenceId} {...props} />;
}
function ChannelForm({ groupId, occurrenceId, schedule, onChanged }: Props) {
  const base = '/api/v1/meeting-groups/' + encodeURIComponent(groupId) + '/series/' + encodeURIComponent(schedule.series.id) + '/channel/candidates';
  const available = schedule.occurrences.filter(o => o.status === 'planned' || o.status === 'rescheduled');
  const [target, setTarget] = useState(available.some(o => o.id === occurrenceId) ? occurrenceId : ''), [text, setText] = useState(''), [ref, setRef] = useState('');
  const [items, setItems] = useState<ScheduleCandidate[]>([]), [bound, setBound] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<ScheduleCandidate | null>(null), [action, setAction] = useState(''), [date, setDate] = useState(''), [time, setTime] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [note, setNote] = useState(''), [loading, setLoading] = useState(true);
  const lock = useRef(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await apiGet<{ items: ScheduleCandidate[]; bound: boolean }>(base, signal);
      if (signal?.aborted) return;
      setItems(result.items); setBound(result.bound); setError('');
    } catch (e) {
      if (isAbort(e)) return;
      setItems([]);
      setSelected(null);
      setBound(null);
      setError(toApiError(e).message);
    }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [base]);
  useEffect(() => { const c = new AbortController(); void load(c.signal); return () => c.abort(); }, [load]);
  async function send(path: string, body: object, success: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNote('');
    try { await apiPost(path, body); setNote(success); setSelected(null); setText(''); setRef(''); await load(); if ('confirmed' in body) onChanged(success); }
    catch (e) { setError(toApiError(e).message); }
    finally { setBusy(false); lock.current = false; }
  }
  const selectedOccurrence = available.find(o => o.id === target);
  return <section className="card"><h2>群聊安排</h2>
    {loading ? <p role="status">正在读取安排候选…</p> : bound !== null && <p className="dim">{bound ? '已配置飞书群绑定。仅接收指定发送者明确 @ 应用机器人的组会安排。' : '尚未绑定群聊。可转发安排，在核对后调整单次组会。'}</p>}
    <form onSubmit={e => { e.preventDefault(); void send(base, { occurrenceId: target, text, sourceRef: ref }, '候选已保存，日程尚未改变。'); }}>
      <label className="field">目标场次<select value={target} onChange={e => setTarget(e.target.value)}><option value="">请选择场次</option>{available.map(o => <option key={o.id} value={o.id}>{new Date(o.startsAt).toLocaleString('zh-CN', { timeZone: schedule.series.timeZone })}</option>)}</select></label>
      {bound && selectedOccurrence && <p>机器人消息中注明「场次：{selectedOccurrence.id}」。</p>}
      <label className="field">转发的安排文字<textarea maxLength={2000} value={text} onChange={e => setText(e.target.value)} required /></label>
      <label className="field">来源消息编号（选填）<input value={ref} maxLength={120} onChange={e => setRef(e.target.value)} /></label>
      <button disabled={busy || bound === null || !selectedOccurrence || !text.trim()}>生成安排候选</button>
    </form>
    {note && <p role="status">{note}</p>}{error && <p role="alert">{error} <button onClick={() => void load()}>重新读取</button></p>}
    {bound !== null && !items.length && <p className="dim">暂无安排候选。</p>}
    <ul>{items.map(i => <li key={i.id}>
      <strong>{i.action === 'cancel' ? '取消' : i.action === 'reschedule' ? '改期' : '待判断安排'}</strong> {i.date} {i.localTime} · {i.status === 'confirmed' ? '已确认' : i.status === 'withdrawn' ? '已撤回' : '待确认'}
      <p className="dim">第 {(schedule.occurrences.find(o => o.id === i.occurrenceId)?.sequence ?? 0) + 1} 场 · 来源 {i.sourceRef}</p>
      {i.status === 'pending' && <><button disabled={busy} onClick={() => { setSelected(i); setDate(i.date ?? ''); setTime(i.localTime ?? ''); setAction(i.action === 'unclear' ? '' : i.action); }}>核对安排</button>{' '}
        <button disabled={busy} onClick={() => void send(base + '/' + i.id, { decision: 'withdraw', expectedRevision: i.revision }, '候选已撤回。')}>撤回候选</button></>}
    </li>)}</ul>
    {selected && <form onSubmit={e => { e.preventDefault(); void send(base + '/' + selected.id, { decision: 'confirm', confirmed: true, expectedRevision: selected.revision, action, date, localTime: time, timeZone: schedule.series.timeZone }, '已更新本次组会。'); }}>
      <h3>核对来源 {selected.sourceRef}</h3><p>即将调整《{schedule.series.title}》第 {(schedule.occurrences.find(o => o.id === selected.occurrenceId)?.sequence ?? 0) + 1} 场；双周规则保持原安排。</p><label className="field">本次调整<select required value={action} onChange={e => setAction(e.target.value)}><option value="">请选择</option><option value="cancel">取消本次组会</option><option value="reschedule">单次改期</option></select></label>
      {action === 'reschedule' && <><label className="field">日期<input required type="date" value={date} onChange={e => setDate(e.target.value)} /></label><label className="field">时间（{schedule.series.timeZone}）<input required type="time" value={time} onChange={e => setTime(e.target.value)} /></label></>}
      <button type="button" disabled={busy} onClick={() => setSelected(null)}>返回</button>{' '}<button disabled={busy || !action}>确认调整本次组会</button>
    </form>}
  </section>;
}
