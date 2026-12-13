import {useEffect,useState} from 'react';
import type {KnowledgeSourceSummary} from '@knowpilot/shared';
import {apiGet,apiPut,isAbort} from '../../api.ts';
import {Modal} from '../Modal.tsx';
import {Button} from '../ui/controls.tsx';
import {listKnowledgeSources} from './list-knowledge-sources.ts';

type Period = {startsOn:string|null;endsOn:string|null;appliesTo:string;replacesSourceId:string|null;revision:number};
type Response = {canEdit:boolean;status:string;period:Period};

export function RulePeriod({source,onClose}:{source:KnowledgeSourceSummary;onClose:()=>void}){
  const [record,setRecord]=useState<Response>();
  const [period,setPeriod]=useState<Period>();
  const [choices,setChoices]=useState<KnowledgeSourceSummary[]>([]);
  const [error,setError]=useState(''),[saving,setSaving]=useState(false);
  const path='/api/v2/sources/'+encodeURIComponent(source.id)+'/rule-period';
  useEffect(()=>{
    const controller=new AbortController();
    void apiGet<Response>(path,controller.signal).then(data=>{
      setRecord(data);setPeriod(data.period);
      if(data.canEdit)return listKnowledgeSources(controller.signal,'published').then(sources=>{
        setChoices(sources.filter(s=>s.id!==source.id&&s.workspaceId===source.workspaceId&&s.material==='rule'));
      });
    }).catch(e=>{if(!isAbort(e))setError(e.message);});
    return ()=>controller.abort();
  },[path,source.id,source.workspaceId]);
  async function save(){
    if(!period)return;
    setSaving(true);setError('');
    try{
      await apiPut(path,{startsOn:period.startsOn,endsOn:period.endsOn,appliesTo:period.appliesTo,replacesSourceId:period.replacesSourceId,expectedRevision:period.revision});
      onClose();
    }catch(e){setError((e as Error).message);}finally{setSaving(false);}
  }
  return <Modal open title="制度有效期与适用范围" onClose={onClose} footer={<><Button onClick={onClose}>关闭</Button>{record?.canEdit&&<Button variant="primary" disabled={saving||!period} onClick={()=>void save()}>保存制度信息</Button>}</>}>
    <strong>{source.title}</strong>{record&&<p>{record.status}</p>}
    {error&&<p role="alert" className="kp-error">{error}</p>}
    {!record&&!error&&<p role="status">正在读取制度信息…</p>}
    {period&&<fieldset disabled={!record?.canEdit||saving}>
      <label className="kp-field">生效日期<input type="date" max={period.endsOn??undefined} value={period.startsOn??''} onChange={e=>setPeriod({...period,startsOn:e.target.value||null})}/></label>
      <label className="kp-field">有效至（含当日）<input type="date" min={period.startsOn??undefined} value={period.endsOn??''} onChange={e=>setPeriod({...period,endsOn:e.target.value||null})}/></label>
      <label className="kp-field">适用范围<textarea rows={3} maxLength={500} value={period.appliesTo} onChange={e=>setPeriod({...period,appliesTo:e.target.value})}/></label>
      <label className="kp-field">替代哪份制度<select value={period.replacesSourceId??''} onChange={e=>setPeriod({...period,replacesSourceId:e.target.value||null})}>
        <option value="">无</option>
        {period.replacesSourceId&&!choices.some(s=>s.id===period.replacesSourceId)&&<option value={period.replacesSourceId}>{period.replacesSourceId}</option>}
        {choices.map(s=><option value={s.id} key={s.id}>{s.title}</option>)}
      </select></label>
    </fieldset>}
  </Modal>;
}
