import {useEffect, useState} from 'react';
import type {ListKnowledgeSourcesResponse} from '@knowpilot/shared';
import {apiGet, isAbort} from '../../api.ts';
import type {ReaderSelection} from '../../components/knowledge/SourceReader.tsx';

export function SourceDocumentList({onOpen}: {onOpen:(selection:ReaderSelection)=>void}) {
  const [offset,setOffset] = useState(0);
  const [page,setPage] = useState<ListKnowledgeSourcesResponse>();
  const [error,setError] = useState('');
  const limit = 20;
  useEffect(()=>{
    const ctrl = new AbortController();
    setPage(undefined);
    setError('');
    void apiGet<ListKnowledgeSourcesResponse>('/api/v2/sources?kind=document&limit='+limit+'&offset='+offset,ctrl.signal)
      .then(result=>{if(!ctrl.signal.aborted)setPage(result);})
      .catch(err=>{if(!isAbort(err)&&!ctrl.signal.aborted)setError(err.message);});
    return ()=>ctrl.abort();
  },[offset]);
  return <section aria-label="可阅读文档">
    <h2>可阅读文档</h2>
    {error ? <p role="alert">{error}</p> : !page ? <p role="status">正在读取文档…</p>
      : !page.sources?.length ? <p className="dim">还没有可阅读的文档。</p>
      : page.sources.map(doc=><button key={doc.id} className="history-side-item" type="button"
          onClick={()=>onOpen({sourceId:doc.id, revision:Number(doc.revision), view:'original'})}>
          <strong>{doc.title}</strong><small>版本 {doc.revision}</small></button>)}
    {(offset>0 || (page && offset+limit<page.total)) && <div className="kp-actions">
      <button type="button" disabled={offset===0} onClick={()=>setOffset(value=>Math.max(0,value-limit))}>上一页</button>
      <button type="button" disabled={!page || offset+limit>=page.total} onClick={()=>setOffset(value=>value+limit)}>下一页</button>
    </div>}
  </section>;
}
