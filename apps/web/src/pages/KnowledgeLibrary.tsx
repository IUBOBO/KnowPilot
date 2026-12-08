import {useCallback,useEffect,useState} from 'react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import type {KnowledgeSourceSummary,ListKnowledgeSourcesResponse} from '@knowpilot/shared';
import {apiGet,apiPost,apiPatch,isAbort} from '../api.ts';
import {useAuth} from '../auth.tsx';
import {useFocusTarget} from '../use-focus-target.ts';
import {useDocumentUploads} from '../components/DocumentUploads.tsx';
import {useReaderDock} from '../components/evidence/use-reader-dock.ts';
import {SourceReader,type ReaderSelection} from '../components/knowledge/SourceReader.tsx';
import {SourceSharing} from '../components/knowledge/SourceSharing.tsx';
import {DocumentParsePanel} from '../components/knowledge/DocumentParsePanel.tsx';
import {GenerationDialog} from '../components/knowledge/GenerationDialog.tsx';
import {Modal} from '../components/Modal.tsx';
import {ActionMenu,Button,IconButton,UiIcon,type MenuAction} from '../components/ui/controls.tsx';
import {DocumentsPage} from './DocumentsPage.tsx';

type Folder={id:string;parentId:string|null;name:string;visibility:string};
const kindLabel:Record<string,string>={document:'文档',wiki:'Wiki 手册',faq:'FAQ',record:'业务记录'};
export const indexLabel:Record<string,string>={ready:'可检索',pending:'新版本处理中',failed:'处理失败',partial:'关键词可用',unindexed:'等待索引'};
export function KnowledgeLibrary({kind}:{kind?:'wiki'|'faq'}){
 const {user,can}=useAuth();const [params,setParams]=useSearchParams();const location=useLocation();const navigate=useNavigate();const routeKind=params.get('kind');
 const {documentListRevision}=useDocumentUploads();const {workspaceRef,docked}=useReaderDock();
 const [sources,setSources]=useState<KnowledgeSourceSummary[]>([]);const [folders,setFolders]=useState<Folder[]>([]);
 const [query,setQuery]=useState('');const [folder,setFolder]=useState('all');const [visibility,setVisibility]=useState('all');const [busy,setBusy]=useState(true);const [error,setError]=useState('');const [actionBusy,setActionBusy]=useState(false);
 const type=kind??(['document','wiki','faq'].includes(routeKind??'')?routeKind!:'all');
 const [selection,setSelection]=useState<ReaderSelection|null>(null);const [sharing,setSharing]=useState<KnowledgeSourceSummary>();const [moving,setMoving]=useState<KnowledgeSourceSummary>();
 const [createFolder,setCreateFolder]=useState(false);const [folderName,setFolderName]=useState('');const [folderShared,setFolderShared]=useState(false);const [foldersOpen,setFoldersOpen]=useState(()=>window.matchMedia('(min-width:1200px)').matches);
 const [importing,setImporting]=useState(false);const [tools,setTools]=useState<{focusId?:string}|null>(null);const [parsing,setParsing]=useState<string>();const [generation,setGeneration]=useState<'wiki'|'faq'>();
 const load=useCallback(async(signal?:AbortSignal)=>{setBusy(true);try{const [data,dirs]=await Promise.all([apiGet<ListKnowledgeSourcesResponse>('/api/v2/sources?limit=500',signal),apiGet<{directories:Folder[]}>('/api/v2/directories',signal)]);let all=data.sources;while(all.length<data.total){const page=await apiGet<ListKnowledgeSourcesResponse>('/api/v2/sources?limit=500&offset='+all.length,signal);if(!page.sources.length)break;all=[...all,...page.sources];}setSources(all);setFolders(dirs.directories);setError('');}catch(e){if(!isAbort(e))setError((e as Error).message);}finally{setBusy(false);}},[]);
 useEffect(()=>{const ctrl=new AbortController();void load(ctrl.signal);return()=>ctrl.abort();},[load,documentListRevision]);
 useEffect(()=>{setSelection(null);},[type]);
 useEffect(()=>{const id=params.get('read');if(!id)return;const state=location.state as {sourceReading?:{excerpt?:unknown}}|null;const quote=state?.sourceReading?.excerpt;setSelection({sourceId:id,...(typeof quote==='string'&&quote.length<=8000?{excerpt:quote}:{})});},[params.get('read'),location.state]);
 useEffect(()=>{if(params.has('status')||params.has('material')||params.get('view')==='tools')setTools(params.get('focus')?{focusId:params.get('focus')!}:{});},[params.get('status'),params.get('material'),params.get('view')]);
 const visible=sources.filter(s=>(type==='all'||s.kind===type)&&(folder==='all'||(folder==='root'?!s.directoryId:s.directoryId===folder))&&(visibility==='all'||s.visibility===visibility)&&s.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
 useFocusTarget('knowledge-source-',!busy);
 function closeTools(){setTools(null);const next=new URLSearchParams(params);for(const key of ['status','material','offset','view'])next.delete(key);setParams(next,{replace:true});void load();}
 function closeReader(){setSelection(null);if(params.has('read')){const next=new URLSearchParams(params);next.delete('read');setParams(next,{replace:true});}}
 async function addFolder(){setActionBusy(true);try{await apiPost('/api/v2/directories',{name:folderName,parentId:folder==='all'||folder==='root'?null:folder,visibility:folderShared?'workspace':'private'});setCreateFolder(false);setFolderName('');await load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 async function changeVisibility(s:KnowledgeSourceSummary){setActionBusy(true);try{await apiPost('/api/v2/sources/'+s.id+'/visibility',{visibility:s.visibility==='private'?'workspace':'private',expectedRevision:Number(s.revision),expectedOrganizationRevision:s.organizationRevision??1});await load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 async function withdraw(s:KnowledgeSourceSummary){if(!window.confirm('撤回后将立即停止此知识及其依赖内容的检索。确认撤回？'))return;setActionBusy(true);try{await apiPost('/api/v2/sources/'+s.id+'/withdraw',{expectedRevision:Number(s.revision)});await load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 function rowActions(s:KnowledgeSourceSummary):(MenuAction|null)[]{return [
  {label:'打开资料',onSelect:()=>setSelection({sourceId:s.id})},
  {label:'仅围绕此资料提问',href:'/workbench?source='+encodeURIComponent(s.id)},
  {label:'版本记录',onSelect:()=>setSelection({sourceId:s.id,view:'versions'})},
  ...(s.kind==='document'?[{label:'查看原件',onSelect:()=>setSelection({sourceId:s.id,view:'original'})}]:[]),
  ...(s.canEdit?[null,{label:'移动目录',onSelect:()=>setMoving(s)},{label:'共享与授权',onSelect:()=>setSharing(s)},
   ...(s.kind==='document'?[{label:'解析与分块',onSelect:()=>setParsing(s.id)},{label:'重建、解析报告与删除',onSelect:()=>setTools({focusId:s.id})}]:[{label:'编辑 / 回滚提案',href:'/drafts?editSource='+s.id+'&revision='+s.revision}]),
   ...(s.indexState==='partial'&&!s.pendingRevision?[{label:'补建语义索引',disabled:actionBusy,onSelect:()=>{setActionBusy(true);void apiPost('/api/v2/sources/'+s.id+'/rebuild-index',{expectedRevision:Number(s.revision)}).then(()=>load()).catch(e=>setError(e.message)).finally(()=>setActionBusy(false));}}]:[]),
   ...(s.kind==='document'&&(s.visibility==='workspace'||user?.role!=='member')?[{label:s.visibility==='private'?'核对后共享到课题组':'收回为个人资料',disabled:actionBusy||!!s.pendingRevision,onSelect:()=>void changeVisibility(s)}]:[]),
   null,{label:'撤回知识',danger:true,disabled:actionBusy,onSelect:()=>void withdraw(s)},
  ]:[]),
 ];}
 return <div className={'knowledge-workspace library-workspace'+(selection&&docked?' has-reader':'')} ref={workspaceRef}><section className="knowledge-main">
  <header className="kp-page-heading"><div><h1>知识库</h1><p>整理资料、手册与标准问答，随时用于研究分析。</p></div><div className="kp-actions">
   {can('material.upload')&&<Button variant="primary" onClick={()=>setImporting(true)}><UiIcon name="upload"/>导入资料</Button>}
   <ActionMenu label="新建知识" items={[{label:'新建 Wiki 手册',href:'/drafts?new=wiki'},{label:'新建 FAQ',href:'/drafts?new=faq'},null,{label:'从资料生成 Wiki 提案',onSelect:()=>setGeneration('wiki'),disabled:!sources.length},{label:'从资料生成 FAQ 候选',onSelect:()=>setGeneration('faq'),disabled:!sources.length},null,{label:'导入 CSV / XLSX 问答表',href:'/drafts?import=faq'}]}/>
   <ActionMenu compact ariaLabel="知识库更多操作" items={[{label:'导入与批量处理',onSelect:()=>setTools({})},{label:'失败文档与重试',onSelect:()=>{const next=new URLSearchParams(params);next.set('kind','document');next.set('status','failed');setParams(next);}}]}/>
  </div></header>
  {error&&<p className="kp-error" role="alert">{error}</p>}
  {!kind&&<div className="kp-tabs library-kind-tabs" aria-label="知识类型">{[['all','全部'],['document','文档'],['wiki','Wiki'],['faq','FAQ']].map(([value,label])=><button key={value} aria-pressed={type===value} className={type===value?'active':''} onClick={()=>{const next=new URLSearchParams(params);if(value==='all')next.delete('kind');else next.set('kind',value!);next.delete('read');setParams(next);}}>{label}<small>{sources.filter(s=>value==='all'||s.kind===value).length}</small></button>)}</div>}
  <div className={'library-layout'+(!foldersOpen?' folders-collapsed':'')}>
   {foldersOpen&&<aside className="directory-panel" aria-label="知识目录"><h2>知识目录</h2><button className={folder==='all'?'active':''} onClick={()=>setFolder('all')}>全部知识</button><button className={folder==='root'?'active':''} onClick={()=>setFolder('root')}>未分类</button>{folders.map(f=><button key={f.id} className={folder===f.id?'active':''} style={{paddingLeft:f.parentId?24:12}} onClick={()=>setFolder(f.id)}>{f.parentId?'↳ ':''}{f.name}<small>{f.visibility==='private'?'个人':'课题组'}</small></button>)}<Button variant="ghost" className="directory-add" onClick={()=>setCreateFolder(true)}>＋ 新建目录</Button></aside>}
   <div className="library-list"><div className="kp-filterbar library-searchbar"><Button size="small" aria-expanded={foldersOpen} onClick={()=>setFoldersOpen(v=>!v)}>目录</Button><input aria-label="搜索知识标题" placeholder="搜索资料标题…" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="可见范围" value={visibility} onChange={e=>setVisibility(e.target.value)}><option value="all">全部可见范围</option><option value="workspace">课题组共享</option><option value="private">个人私有</option></select><IconButton icon="refresh" label="刷新知识库" disabled={busy} onClick={()=>void load()}/></div>
    <div className="library-result-count" role="status">{busy?'正在读取知识库…':`${visible.length} 项资料`}</div>
    {!busy&&!visible.length&&<div className="kp-empty"><h2>{query?'没有匹配的资料':'这里还没有资料'}</h2><p>{query?'调整搜索词或目录筛选后重试。':'导入论文、制度文件，或创建 Wiki 与 FAQ。'}</p>{can('material.upload')&&<Button variant="primary" onClick={()=>setImporting(true)}>导入第一份资料</Button>}</div>}
    {visible.map(s=><article className="knowledge-row" id={'knowledge-source-'+s.id} key={s.id}>
     <button className="knowledge-row-title" onClick={()=>setSelection({sourceId:s.id})}><span className={'source-type '+s.kind}>{kindLabel[s.kind]}</span><div><h2>{s.title}</h2><p>版本 {s.revision} · {s.visibility==='private'?'个人私有':'课题组共享'} · {new Date(s.updatedAt).toLocaleDateString('zh-CN')}</p></div></button>
     <div className="knowledge-row-state"><span className={'status-pill '+s.indexState}>{s.grounded?indexLabel[s.indexState]:s.state==='withdrawn'?'已撤回':'待复核 / 未就绪'}</span><Link className="btn library-ask" to={'/workbench?mode=deep&from=library&q='+encodeURIComponent('请分析《'+s.title+'》的主要内容、适用条件和限制。')}>提问</Link><ActionMenu compact ariaLabel={'更多操作：'+s.title} items={rowActions(s)}/></div>
    </article>)}
   </div>
  </div>
 </section><SourceReader selection={selection} docked={docked} onClose={closeReader} onOpen={setSelection}/>
 {importing&&<DocumentsPage embedded uploadOnly onUploadClose={()=>setImporting(false)}/>}
 {tools&&<Modal open wide title={tools.focusId?'管理此文档':'导入与批量处理'} className="document-tools-dialog" onClose={closeTools} footer={<Button onClick={closeTools}>返回知识库</Button>}><DocumentsPage embedded {...(tools.focusId?{focusId:tools.focusId}:{})} onOpenSource={id=>{closeTools();setSelection({sourceId:id});}}/></Modal>}
 {parsing&&<DocumentParsePanel sourceId={parsing} onClose={()=>setParsing(undefined)} onConfirmed={()=>void load()}/>}
 {generation&&<GenerationDialog kind={generation} question={generation==='faq'?'整理所选资料中常见问题、适用条件与反例':'按主题整理所选资料的关键知识、方法、条件及限制'} sources={sources} onClose={()=>setGeneration(undefined)} onQueued={()=>navigate('/tasks')}/>}
 {createFolder&&<Modal open title="新建知识目录" onClose={()=>setCreateFolder(false)}><label className="kp-field">目录名<input value={folderName} maxLength={100} onChange={e=>setFolderName(e.target.value)}/></label>{user?.role!=='member'&&<label className="kp-check"><input type="checkbox" checked={folderShared} onChange={e=>setFolderShared(e.target.checked)}/>课题组共享目录</label>}<Button variant="primary" disabled={!folderName.trim()||actionBusy} onClick={()=>void addFolder()}>创建目录</Button></Modal>}
 {sharing&&<SourceSharing source={sharing} onClose={()=>setSharing(undefined)} onChanged={()=>void load()}/>}
 {moving&&<Modal open title="移动知识目录" onClose={()=>setMoving(undefined)}><p>{moving.title}</p><label className="kp-field">目标目录<select aria-label="目标目录" defaultValue={moving.directoryId??''} disabled={actionBusy} onChange={e=>{const id=e.target.value;setActionBusy(true);void apiPatch('/api/v2/sources/'+moving.id+'/directory',{directoryId:id||null,expectedRevision:moving.organizationRevision??1}).then(()=>{setMoving(undefined);return load();}).catch(e=>setError(e.message)).finally(()=>setActionBusy(false));}}><option value="">未分类</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><p className="dim">只改变目录位置，保留原索引和引用。</p></Modal>}
 </div>;
}
