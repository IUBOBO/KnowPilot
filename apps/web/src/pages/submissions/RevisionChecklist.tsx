import {useEffect,useState} from 'react';
import type {KnowledgeAnswer,KnowledgeSourceSummary} from '@knowpilot/shared';
import {apiDelete,apiGet,apiPost,isAbort} from '../../api.ts';
import {Modal} from '../../components/Modal.tsx';
import {SourceReader,type ReaderSelection} from '../../components/knowledge/SourceReader.tsx';
import {listKnowledgeSources} from '../../components/knowledge/list-knowledge-sources.ts';

const roles={review:'审稿意见',submitted:'提交稿',rule:'投稿要求',template:'填写模板'} as const;
type Role=keyof typeof roles;
type RoundMaterial={documentId:string;revision:string;role:Role;title:string};
interface Checklist {
  roundNo:number; currentRoundNo:number; previousRoundNo:number|null;
  rounds:{roundNo:number;status:string}[]; canEdit:boolean; materials:RoundMaterial[];
  items:{state:'ready'|'missing'|'confirm';text:string;citation?:KnowledgeAnswer['citations'][number]|null}[];
}
const states={ready:'已有依据',missing:'待补材料',confirm:'待核对'};

export function RevisionChecklist({submissionId,title,onClose}:{submissionId:string;title:string;onClose:()=>void}){
  const base='/api/v2/submissions/'+encodeURIComponent(submissionId);
  const [round,setRound]=useState<number>();
  const [revision,setRevision]=useState(0);
  const [data,setData]=useState<Checklist>();
  const [sources,setSources]=useState<KnowledgeSourceSummary[]>([]);
  const [role,setRole]=useState<Role>('review');
  const [documentId,setDocumentId]=useState('');
  const [sourceError,setSourceError]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [reading,setReading]=useState<ReaderSelection|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setData(undefined);setReading(null);setDocumentId('');
    void apiGet<Checklist>(base+'/revision-checklist'+(round?'?roundNo='+round:''),controller.signal)
      .then(value=>{if(!controller.signal.aborted)setData(value);})
      .catch(reason=>{if(!isAbort(reason))setError(reason.message);});
    return ()=>controller.abort();
  },[base,round,revision]);
  const editable=data?.canEdit??false;
  useEffect(()=>{
    if(!editable)return;
    const controller=new AbortController();
    setSourceError('');
    void listKnowledgeSources(controller.signal,'published').then(items=>{
      if(!controller.signal.aborted)setSources(items.filter(item=>item.kind==='document'&&item.grounded));
    }).catch(reason=>{if(!isAbort(reason))setSourceError(reason.message);});
    return ()=>controller.abort();
  },[editable,revision]);
  async function update(material:RoundMaterial,remove:boolean){
    if(!data||busy)return;
    setBusy(true);setError('');
    const fields={role:material.role,roundNo:data.roundNo,revision:material.revision};
    try {
      if(remove){
        const query=new URLSearchParams({...fields,roundNo:String(data.roundNo)});
        await apiDelete(base+'/round-materials/'+encodeURIComponent(material.documentId)+'?'+query);
      }else await apiPost(base+'/round-materials',{...fields,documentId:material.documentId});
      setRevision(value=>value+1);
    }catch(reason){setError((reason as Error).message);}
    finally{setBusy(false);}
  }
  const selected=sources.find(item=>item.id===documentId);
  return <Modal open title="返修清单" onClose={onClose} wide>
    <p className="revision-title">{title}</p>
    {error&&<p className="kp-error" role="alert">{error} <button onClick={()=>setRevision(n=>n+1)}>重试</button></p>}
    {!data&&!error&&<p role="status">正在读取轮次与返修依据…</p>}
    {data&&<>
      <label className="kp-field">投稿轮次<select value={data.roundNo} disabled={busy} onChange={e=>setRound(Number(e.target.value))}>
        {data.rounds.map(item=><option key={item.roundNo} value={item.roundNo}>第 {item.roundNo} 轮{item.roundNo===data.currentRoundNo?'（当前）':''}</option>)}
      </select></label>
      <h3>本轮材料</h3>
      {!data.materials.length&&<p className="dim">请关联本轮使用的审稿意见、稿件或投稿要求。</p>}
      <ul className="revision-items">{data.materials.map(material=><li key={material.documentId+material.role+material.revision}>
        <span>{roles[material.role]} · {material.title} · 版本 {material.revision}</span>
        {editable&&<button disabled={busy} onClick={()=>void update(material,true)}>解除关联</button>}
      </li>)}</ul>
      {editable&&<form className="form-row" onSubmit={e=>{e.preventDefault();if(selected)void update({documentId:selected.id,revision:String(selected.revision),role,title:selected.title},false);}}>
        <label className="field"><span>用途</span><select value={role} onChange={e=>setRole(e.target.value as Role)}>{Object.entries(roles).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
        <label className="field"><span>资料</span><select value={documentId} onChange={e=>setDocumentId(e.target.value)}><option value="">选择已入库资料</option>{sources.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <button disabled={busy||!selected}>关联资料</button>
      </form>}
      {sourceError&&<p role="alert" className="kp-error">{sourceError}</p>}
      <h3>本轮返修事项</h3>
      {!data.items.length&&<p className="dim">本轮暂无可提取的核对事项。</p>}
      <ul className="revision-items">{data.items.map((item,index)=><li key={index}>
        <span className="status-pill">{states[item.state]}</span><span>{item.text}</span>
        {item.citation&&<button onClick={()=>{const citation=item.citation!;setReading({sourceId:citation.source.sourceId,reference:citation.source,excerpt:citation.excerpt});}}>核对原文</button>}
      </li>)}</ul>
      {reading&&<><button className="btn" onClick={()=>setReading(null)}>收起原文</button><SourceReader selection={reading} docked contentOnly onOpen={setReading} onClose={()=>setReading(null)}/></>}
    </>}
  </Modal>;
}
