import {ActionMenu,Button,IconButton} from '../ui/controls.tsx';
import {SourceFullText} from './SourceFullText.tsx';
import {exactQuoteRange} from '../evidence/highlight-text.tsx';
import {DocumentParsePanel} from './DocumentParsePanel.tsx';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import type {SourceRefV2,EvidenceReferenceV3,DocumentIR} from '@knowpilot/shared';
import {apiGet,apiPost,isAbort} from '../../api.ts';
import {Modal} from '../Modal.tsx';
import {FinalAnswerBody} from '../../pages/ask/AnswerMarkdown.tsx';
import {OriginalDocument} from './OriginalDocument.tsx';
export interface ReaderSelection{view?:'text'|'original'|'versions'|'details';evidenceReference?:EvidenceReferenceV3;citation?:{runId:string;citationId:string};sourceId:string;reference?:SourceRefV2;history?:boolean;revision?:number;excerpt?:string}
interface Source{activeGeneration?:string|null;canEdit?:boolean;id:string;kind:string;title:string;body:string;revision:number;currentRevision:number;contentHash:string;metadata:Record<string,unknown>}
function referencePage(selection: ReaderSelection, evidence?: EvidenceReferenceV3) {
  const span = evidence?.spans.find(s => s.pageIndex !== null);
  if (span?.pageIndex != null) return span.pageIndex + 1;
  return selection.reference?.kind === 'document' ? selection.reference.locator.page : null;
}
export function SourceReader({selection,docked,onClose,onOpen,embedded=false,contentOnly=false,hideTitle=false}:{selection:ReaderSelection|null;docked:boolean;onClose:()=>void;onOpen:(s:ReaderSelection)=>void;embedded?:boolean;contentOnly?:boolean;hideTitle?:boolean}){
 const [source,setSource]=useState<Source>();const [error,setError]=useState('');const [versions,setVersions]=useState<{revision:number}[]>([]);const [dependencies,setDependencies]=useState<{sourceId:string;revision:number;title:string;grounded:boolean}[]>([]);
 const [resolved,setResolved]=useState<{reference:EvidenceReferenceV3;pages:DocumentIR['pages'];message:string}>();
 const [formatted,setFormatted]=useState(false);const [fullscreen,setFullscreen]=useState(false);const [chunkPreview,setChunkPreview]=useState(false);const [notice,setNotice]=useState('');
 const readingRoot=useRef<HTMLDivElement>(null);
 const [tab,setTab]=useState<'text'|'original'|'versions'|'details'>('text');const trigger=useRef<Element|null>(null);const wasOpen=useRef(false);
 const close=()=>{setFullscreen(false);setChunkPreview(false);onClose();if(trigger.current instanceof HTMLElement)trigger.current.focus();};
 useEffect(()=>{if(!selection){wasOpen.current=false;return;}if(!wasOpen.current)trigger.current=document.activeElement;wasOpen.current=true;const ctrl=new AbortController();setSource(undefined);setResolved(undefined);setError('');setNotice('');setTab(selection.view??'text');setFormatted(false);setVersions([]);setDependencies([]);
  const query=selection.revision??(selection.reference?Number(selection.reference.revision):undefined);
  const load=async()=>{
   if(selection.reference&&selection.evidenceReference){const location=await apiPost<{reference:EvidenceReferenceV3;pages:DocumentIR['pages'];message:string}>('/api/v3/evidence/resolve',{version:3,source:selection.reference,quote:selection.excerpt??'',...(selection.history?{history:true,...selection.citation}:{})},ctrl.signal);setResolved(location);}
   if(selection.reference)await apiPost('/api/v2/sources/read',{version:2,source:selection.reference,...(selection.history?{history:true}:{})},ctrl.signal);
   const read=await apiGet<{source:Source}>('/api/v2/sources/'+selection.sourceId+(query?'?revision='+query:''),ctrl.signal);setSource(read.source);
   const [history,deps]=await Promise.all([apiGet<{versions:{revision:number}[]}>('/api/v2/sources/'+selection.sourceId+'/versions',ctrl.signal),apiGet<{sources:typeof dependencies}>('/api/v2/sources/'+selection.sourceId+'/dependencies?revision='+read.source.revision,ctrl.signal)]);setVersions(history.versions);setDependencies(deps.sources);
  };void load().catch(e=>{if(!isAbort(e))setError(e.message);});return()=>ctrl.abort();
 },[selection]);
 useEffect(()=>{if(!selection||!docked||contentOnly||fullscreen||chunkPreview)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.defaultPrevented)close();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[selection,docked,contentOnly,onClose,fullscreen,chunkPreview]);
 const faqList=(key:string)=>Array.isArray(source?.metadata[key])?(source!.metadata[key] as unknown[]).filter((x):x is string=>typeof x==='string').join('；'):'';
 const readingText=source?.kind==='faq'?[`标准问题：${String(source.metadata['question']??source.title)}`,`适用条件：${faqList('conditions')||'未登记额外条件'}`,`反例（以下情形不适用）：${faqList('counterexamples')||'未登记'}`,`标准答案：${source.body}`].join('\n'):source?.body??'';

 const quote=resolved?.reference.quoteMatch==='ambiguous'?undefined:selection?.excerpt;
 const quoteRange=useMemo(()=>exactQuoteRange(readingText,quote),[readingText,quote]);
 if(!selection)return null;
 const content=<div className="source-reader-body" ref={readingRoot}>
  {error&&<p role="alert" className="kp-error">{error} 请重新检索或联系资料维护者。</p>}{!source&&!error&&<p role="status">正在核对来源和访问权限…</p>}
  {source&&<>
   <div className="reader-document-heading">{!hideTitle&&<h2>{source.title}</h2>}
    <div className="reader-meta"><span>{({document:'文档',wiki:'Wiki',faq:'FAQ',record:'业务记录'} as Record<string,string>)[source.kind]}</span><span>版本 {source.revision}</span>{selection.reference?.kind==='document'&&selection.reference.locator.page&&<span>第 {selection.reference.locator.page} 页</span>}</div>
   </div>
   {source.revision!==source.currentRevision&&<p className="kp-warning">历史版本 {source.revision} · 当前版本为 {source.currentRevision}</p>}
   {resolved?.reference.quoteMatch==='ambiguous'&&<p className="source-reading-note" role="status">摘录存在多个可能位置，当前显示完整原文。请结合上下文或原件核对。</p>}
   {notice&&<p role="status">{notice}</p>}
   <div className="reader-view-toolbar"><div className="kp-tabs" aria-label="来源查看方式">
    <button aria-pressed={tab==='text'} className={tab==='text'?'active':''} onClick={()=>setTab('text')}>全文</button>
    {source.kind==='document'&&<button aria-pressed={tab==='original'} className={tab==='original'?'active':''} onClick={()=>setTab('original')}>原件</button>}
   </div><ActionMenu compact ariaLabel="资料阅读选项" items={[
    {label:'定位引用',disabled:quoteRange===null||tab!=='text'||formatted,onSelect:()=>readingRoot.current?.querySelector('mark')?.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'})},
    {label:'版本记录',onSelect:()=>setTab('versions')},
    {label:'资料详情与来源',onSelect:()=>setTab('details')},
    {label:formatted?'使用原文定位':'使用排版阅读',onSelect:()=>{setFormatted(v=>!v);setTab('text');}},
    {label:'管理此资料',href:'/library?kind='+source.kind+'&focus='+encodeURIComponent(source.id)},
    ...(source.kind==='document'&&source.canEdit&&source.revision===source.currentRevision?[null,{label:'文档解析与分块',onSelect:()=>setChunkPreview(true)}]:[]),
   ]}/></div>
   {tab==='text'&&(formatted?<FinalAnswerBody text={readingText} byId={new Map()}/>:<SourceFullText text={readingText} quote={quote} quoteRange={quoteRange}/>)}
   {tab==='details'&&<section className="source-dependencies"><h3>资料详情</h3><p>版本 {source.revision} · {source.kind==='document'?'上传原件':'维护者确认的知识'}</p>{dependencies.length>0&&<><h3>派生来源</h3>{dependencies.map(d=><button key={d.sourceId} onClick={()=>onOpen({sourceId:d.sourceId,revision:d.revision})}>{d.title}<small>版本 {d.revision}{d.grounded?'':' · 需复核'}</small></button>)}</>}<Link className="btn" onClick={onClose} to={'/library?kind='+source.kind+'&focus='+encodeURIComponent(source.id)}>管理目录与共享</Link></section>}
   {tab==='original'&&resolved&&<p className="source-reading-note">{resolved.message}</p>}
   {tab==='original'&&<OriginalDocument key={source.id+':'+source.revision}
     sourceId={source.id} revision={source.revision} fileName={String(source.metadata['fileName']??source.title)}
     page={referencePage(selection,resolved?.reference)} quote={resolved?.reference.quoteMatch==='ambiguous'?null:selection.excerpt??null}
     regions={resolved?.reference.spans}/>}
   {tab==='versions'&&<section className="reader-versions"><h3>版本记录</h3>{versions.map(v=><Button key={v.revision} onClick={()=>onOpen({sourceId:source.id,revision:v.revision})}>查看版本 {v.revision}{v.revision===source.currentRevision?'（当前）':''}</Button>)}{source.kind==='document'&&source.canEdit&&source.revision<source.currentRevision&&source.activeGeneration&&<Button onClick={()=>{if(window.confirm('将以版本 '+source.revision+' 的内容建立新版本；当前版本和后续写入继续保留。确认回退？'))void apiPost('/api/v3/documents/'+source.id+'/rollback',{confirmed:true,expectedRevision:source.currentRevision,targetRevision:source.revision,expectedGeneration:source.activeGeneration}).then(()=>setNotice('回退索引已排队。旧正式版本在新索引就绪前继续可用。')).catch(e=>setError(e.message));}}>以此历史内容建立回退新版本</Button>}{(source.kind==='wiki'||source.kind==='faq')&&<Link className="btn" to={'/drafts?editSource='+source.id+'&revision='+source.revision}>创建编辑 / 回滚提案</Link>}<p className="dim">历史版本保留。回滚创建新版本并按原规则审核。</p></section>}
  </>}
 </div>;
 const preview=chunkPreview&&<DocumentParsePanel sourceId={selection.sourceId} onClose={()=>setChunkPreview(false)} onConfirmed={()=>setNotice('重建已排队，可在任务中心查看。旧正式版本继续可用。')}/>;
 if(fullscreen)return <><Modal open={!chunkPreview} title="原文阅读" className="kp-reader-fullscreen" onClose={()=>setFullscreen(false)} wide footer={<Button onClick={()=>setFullscreen(false)}>返回侧栏</Button>}>{content}</Modal>{preview}</>;
 if(contentOnly)return <>{content}{preview}</>;
 return docked?<><aside className={'source-reader'+(embedded?' source-reader-embedded':'')} aria-label="来源阅读器"><header><strong>原文阅读</strong><div><IconButton icon="expand" label="全屏阅读来源" onClick={()=>setFullscreen(true)}/><IconButton icon="close" label="关闭来源阅读器" onClick={close}/></div></header>{content}</aside>{preview}</>:<><Modal open={!chunkPreview} title="原文阅读" variant="drawer" className="source-reader-drawer" onClose={close} wide footer={<Button onClick={close}>关闭阅读器</Button>}>{content}</Modal>{preview}</>;
}
