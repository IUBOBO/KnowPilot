import { useState } from 'react';
import type { MeetingSeries, MeetingWallClock } from '@knowpilot/shared';
export function RuleForm({ series, busy, save }: { series?: MeetingSeries; busy: boolean;
  save: (rule: MeetingWallClock & { title: string; confirmed: boolean }) => void;
}) {
  const [title,setTitle]=useState('');
  const [date,setDate]=useState(series?.anchorDate??'');
  const [time,setTime]=useState(series?.localTime??'09:00');
  const [zone,setZone]=useState(series?.timeZone??'Asia/Shanghai');
  const [confirmed,setConfirmed]=useState(false);
  return <form className="form-row" onSubmit={e=>{e.preventDefault();save({title,anchorDate:date,localTime:time,timeZone:zone,confirmed});}}>
    {!series && <label className="field">系列名称<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label>}
    <label className="field">{series?'新规则开始日期':'首次组会日期'}<input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label className="field">当地时间<input required type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>
    <label className="field">IANA 时区<input required value={zone} onChange={e=>setZone(e.target.value)}/></label>
    {series && <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认更新未来的双周安排</label>}
    <button disabled={busy||Boolean(series&&!confirmed)}>{series?'更新双周规则':'创建双周系列'}</button>
  </form>;
}
