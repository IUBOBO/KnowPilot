import {useEffect, useState} from 'react';
import {apiGet, apiPatch, isAbort} from '../../api.ts';

type Preferences={historyDays:7|30|null};
const rangeLabel=(days:Preferences['historyDays'])=>days?'最近 '+days+' 天':'全部时间';

export function HistoryPreference({onChanged}:{onChanged:()=>void}){
  const [value,setValue]=useState<Preferences>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    void apiGet<Preferences>('/api/v2/chat/preferences',ctrl.signal,{cache:'no-store'}).then(p=>{
      if(!ctrl.signal.aborted){setValue(p);setError('');}
    }).catch(e=>{if(!ctrl.signal.aborted&&!isAbort(e))setError('未能读取个人偏好。');});
    return ()=>ctrl.abort();
  },[attempt]);
  async function change(input:string){
    setSaving(true);
    try{
      const updated=await apiPatch<Preferences>('/api/v2/chat/preferences',{historyDays:input?Number(input):null});
      setValue(updated);setError('');onChanged();
    }catch{setError('未能保存，请重试。');}
    finally{setSaving(false);}
  }
  return <details className="history-preference">
    <summary>默认查询范围{value?' · '+rangeLabel(value.historyDays):''}</summary>
    <label>我的历史查询范围
      <select value={value?.historyDays??''} disabled={!value||saving} onChange={event=>void change(event.target.value)}>
        <option value="">全部时间</option><option value="7">最近 7 天</option><option value="30">最近 30 天</option>
      </select>
    </label>
    {error&&<p role="alert">{error} <button type="button" className="link-btn" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></p>}
  </details>;
}
