import {useState,type FormEvent} from 'react';
import {apiPost} from '../../api.ts';
import {Modal} from '../Modal.tsx';

export function SaveMethod({sourceId,revision,excerpt}:{sourceId:string;revision:string|number;excerpt?:string|undefined}){
  const [quote,setQuote]=useState<string|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    setBusy(true);setMessage('');
    try{
      await apiPost('/api/v2/sources/'+encodeURIComponent(sourceId)+'/methods',{...Object.fromEntries(data),revision:Number(revision),quote});
      setQuote(null);setMessage('已保存到个人资料，索引完成后可查询。');
    }catch(error){setMessage((error as Error).message);}finally{setBusy(false);}
  }
  return <><button type="button" className="btn" onClick={()=>{setMessage('');setQuote((window.getSelection()?.toString()||excerpt||'').trim());}}>保存为方法</button>
    {quote===null&&message&&<span role="status">{message}</span>}
    {quote!==null&&<Modal open title="保存为个人方法" onClose={()=>{if(!busy)setQuote(null);}}>
      <form onSubmit={e=>void save(e)}>
        <label className="kp-field">方法名称<input required name="title" maxLength={200}/></label>
        <label className="kp-field">原文摘录<textarea required value={quote} onChange={e=>setQuote(e.target.value)} maxLength={4000} placeholder="粘贴或核对资料中的原文"/></label>
        <label className="kp-field">操作步骤<textarea required name="steps" maxLength={6000}/></label>
        <label className="kp-field">适用条件<input name="conditions" maxLength={3000}/></label>
        <label className="kp-field">验证结果<textarea name="result" maxLength={3000}/></label>
        {message&&<p role="alert">{message}</p>}<button className="btn primary" disabled={busy}>{busy?'正在保存…':'确认保存'}</button>
      </form>
    </Modal>}
  </>;
}
