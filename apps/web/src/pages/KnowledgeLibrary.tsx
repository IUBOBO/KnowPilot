import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import type {KnowledgeSourcePage,KnowledgeSourceSummary} from '@knowpilot/shared';
import {listKnowledgeSources} from '../components/knowledge/list-knowledge-sources.ts';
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
import {PageTitle} from '../components/PageTitle.tsx';
import {NavIcon} from '../nav-icons.tsx';

const PAGE_SIZE = 40;
const libraryTabs = [['all','全部'],['document','文档'],['wiki','Wiki'],['faq','FAQ']] as const;
type Folder={id:string;parentId:string|null;name:string;visibility:string};
const kindLabel:Record<string,string>={document:'文档',wiki:'Wiki 手册',faq:'FAQ',record:'业务记录'};
const kindIcon = {document:'docs', wiki:'journals', faq:'ask', record:'history'} as const;
export const indexLabel:Record<string,string>={ready:'可检索',pending:'新版本处理中',failed:'处理失败',partial:'关键词可用',unindexed:'等待索引'};
export function KnowledgeLibrary({kind}:{kind?:'wiki'|'faq'}){
 const {user,can}=useAuth();const [params,setParams]=useSearchParams();const location=useLocation();const navigate=useNavigate();const routeKind=params.get('kind');
 const {documentListRevision}=useDocumentUploads();const {workspaceRef,docked}=useReaderDock();
 const [folders,setFolders]=useState<Folder[]>([]);
 const [error,setError]=useState('');const [actionBusy,setActionBusy]=useState(false);
 const query=params.get('q')??'',folder=params.get('directory')||'all';
 const scope=params.get('visibility');
 const visibility=scope==='private'||scope==='workspace'?scope:'all';
 const type=kind??(['document','wiki','faq'].includes(routeKind??'')?routeKind!:'all');
 const [selection,setSelection]=useState<ReaderSelection|null>(null);const [sharing,setSharing]=useState<KnowledgeSourceSummary>();const [moving,setMoving]=useState<KnowledgeSourceSummary>();
 const [createFolder,setCreateFolder]=useState(false);const [folderName,setFolderName]=useState('');const [folderShared,setFolderShared]=useState(false);const [foldersOpen,setFoldersOpen]=useState(()=>window.matchMedia('(min-width:1200px)').matches);
 const [importing,setImporting]=useState(false);const [tools,setTools]=useState<{focusId?:string}|null>(null);const [parsing,setParsing]=useState<string>();const [generation,setGeneration]=useState<'wiki'|'faq'>();
 const focus=params.get('focus');
 const rawPage=Number(params.get('page'));
 const requestedPage=Number.isSafeInteger(rawPage)&&rawPage>0?rawPage:1;
 const request=new URLSearchParams({page:String(requestedPage),limit:String(PAGE_SIZE)});
 if(query)request.set('q',query);
 if(type!=='all')request.set('kind',type);
 if(folder!=='all')request.set('directory',folder);
 if(visibility!=='all')request.set('visibility',visibility);
 if(focus)request.set('focus',focus);
 const path='/api/v2/sources?'+request;
 const [revision,setRevision]=useState(0);
 const load=()=>{setError('');setRevision(v=>v+1);};
 const key=JSON.stringify([path,revision,documentListRevision]);
 const [result,setResult]=useState<{key:string;page?:KnowledgeSourcePage;error?:string}>();
 const [settledQuery,setSettledQuery]=useState(query);
 const [composing,setComposing]=useState(false);
 useEffect(()=>{
  if(composing||query===settledQuery)return;
  if(!query){setSettledQuery(query);return;}
  const timer=setTimeout(()=>setSettledQuery(query),180);
  return()=>clearTimeout(timer);
 },[query,settledQuery,composing]);

 const typing=query!==settledQuery;
 useEffect(()=>{
  if(typing)return;
  const controller=new AbortController();
  void apiGet<KnowledgeSourcePage>(path,controller.signal).then(page=>{
   if(!controller.signal.aborted)setResult({key,page});
  }).catch(e=>{
   if(!controller.signal.aborted&&!isAbort(e))setResult({key,error:(e as Error).message});
  });
  return()=>controller.abort();
 },[key,path,typing]);
 const [directoryError,setDirectoryError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  void apiGet<{directories:Folder[]}>('/api/v2/directories',controller.signal).then(data=>{
   if(!controller.signal.aborted){setFolders(data.directories);setDirectoryError('');}
  }).catch(e=>{
   if(!controller.signal.aborted&&!isAbort(e)){setFolders([]);setDirectoryError((e as Error).message);}
  });
  return()=>controller.abort();
 },[revision,documentListRevision]);
 const current=result?.key===key&&!typing?result:undefined;
 const data=current?.page,loadError=current?.error,busy=!current;
 const total=data?.total??0, page=data?.page??1;
 const pages=Math.max(1,Math.ceil(total/PAGE_SIZE)),offset=(page-1)*PAGE_SIZE;
 const visible=data?.sources??[];
 const filtered=!!query||folder!=='all'||visibility!=='all'||type!=='all';
 useEffect(()=>{setSelection(null);},[type]);
 useEffect(()=>{const id=params.get('read');if(!id)return;const state=location.state as {sourceReading?:{excerpt?:unknown}}|null;const quote=state?.sourceReading?.excerpt;setSelection({sourceId:id,...(typeof quote==='string'&&quote.length<=8000?{excerpt:quote}:{})});},[params.get('read'),location.state]);
 useEffect(()=>{if(params.has('status')||params.has('material')||params.get('view')==='tools')setTools(params.get('focus')?{focusId:params.get('focus')!}:{});},[params.get('status'),params.get('material'),params.get('view')]);
 const foundFocus=!!focus&&visible.some(s=>s.id===focus);
 useFocusTarget('knowledge-source-',foundFocus);
 const firstTitle=useRef<HTMLButtonElement>(null);
 const focusAfterPaging=useRef(false);
 useEffect(()=>{
  if(data&&focusAfterPaging.current){focusAfterPaging.current=false;firstTitle.current?.focus();}
 },[data]);
 function updateFilter(name:string,value:string,replace=false){
  focusAfterPaging.current=false;
  const next=new URLSearchParams(params);
  if(value)next.set(name,value);else next.delete(name);
  if(name==='kind')next.delete('read');
  next.delete('page');next.delete('focus');
  setParams(next,{replace,preventScrollReset:true});
 }
 function clearFilters(){
  const next=new URLSearchParams(params);
  for(const name of ['kind','q','directory','visibility','page','focus'])next.delete(name);
  setParams(next,{preventScrollReset:true});
 }
 function changePage(number:number){
  const next=new URLSearchParams(params);
  next.delete('focus');next.set('page',String(number));
  focusAfterPaging.current=true;
  setParams(next);
 }
 function closeTools(){setTools(null);const next=new URLSearchParams(params);for(const key of ['status','material','offset','view'])next.delete(key);setParams(next,{replace:true});load();}
 function closeReader(){setSelection(null);if(params.has('read')){const next=new URLSearchParams(params);next.delete('read');setParams(next,{replace:true});}}
 async function addFolder(){setActionBusy(true);try{await apiPost('/api/v2/directories',{name:folderName,parentId:folder==='all'||folder==='root'?null:folder,visibility:folderShared?'workspace':'private'});setCreateFolder(false);setFolderName('');load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 async function changeVisibility(s:KnowledgeSourceSummary){setActionBusy(true);try{await apiPost('/api/v2/sources/'+s.id+'/visibility',{visibility:s.visibility==='private'?'workspace':'private',expectedRevision:Number(s.revision),expectedOrganizationRevision:s.organizationRevision??1});load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 async function withdraw(s:KnowledgeSourceSummary){if(!window.confirm('撤回后将立即停止此知识及其依赖内容的检索。确认撤回？'))return;setActionBusy(true);try{await apiPost('/api/v2/sources/'+s.id+'/withdraw',{expectedRevision:Number(s.revision)});load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 function rowActions(s:KnowledgeSourceSummary):(MenuAction|null)[]{return [
  {label:'打开资料',onSelect:()=>setSelection({sourceId:s.id})},
  s.grounded?{label:'仅围绕此资料提问',href:'/workbench?source='+encodeURIComponent(s.id)}:null,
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
  <header className="kp-page-heading"><div><PageTitle icon="docs">知识库</PageTitle><p>整理资料、手册与标准问答，随时用于研究分析。</p></div><div className="kp-actions">
   {can('material.upload')&&<Button variant="primary" onClick={()=>setImporting(true)}><UiIcon name="upload"/>导入资料</Button>}
   <ActionMenu label="新建知识" items={[{label:'新建 Wiki 手册',href:'/drafts?new=wiki'},{label:'新建 FAQ',href:'/drafts?new=faq'},null,{label:'从资料生成 Wiki 提案',onSelect:()=>setGeneration('wiki')},{label:'从资料生成 FAQ 候选',onSelect:()=>setGeneration('faq')},null,{label:'导入 CSV / XLSX 问答表',href:'/drafts?import=faq'}]}/>
   <ActionMenu compact ariaLabel="知识库更多操作" items={[{label:'导入与批量处理',onSelect:()=>setTools({})},{label:'失败文档与重试',onSelect:()=>{const next=new URLSearchParams(params);next.set('kind','document');next.set('status','failed');setParams(next);}}]}/>
  </div></header>
  {(loadError||directoryError||error)&&<p className="kp-error" role="alert">{loadError?'知识库读取失败。'+loadError:directoryError?'目录读取失败。'+directoryError:error}</p>}
  {!kind&&<div className="kp-tabs library-kind-tabs" aria-label="知识类型">{libraryTabs.map(([value,label])=><button key={value} aria-pressed={type===value} className={type===value?'active':''} onClick={()=>updateFilter('kind',value==='all'?'':value)}>{label}{data&&<small>{data.counts[value]}</small>}</button>)}</div>}
  <div className={'library-layout'+(!foldersOpen?' folders-collapsed':'')}>
   {foldersOpen&&<aside id="knowledge-directory" className="directory-panel" aria-label="知识目录"><h2>知识目录</h2><button aria-pressed={folder==='all'} className={folder==='all'?'active':''} onClick={()=>updateFilter('directory','')}>全部知识</button><button aria-pressed={folder==='root'} className={folder==='root'?'active':''} onClick={()=>updateFilter('directory','root')}>未分类</button>{folders.map(f=><button key={f.id} aria-pressed={folder===f.id} className={folder===f.id?'active':''} style={{paddingLeft:f.parentId?24:12}} onClick={()=>updateFilter('directory',f.id)}>{f.parentId?'↳ ':''}{f.name}<small>{f.visibility==='private'?'个人':'课题组'}</small></button>)}<Button variant="ghost" className="directory-add" onClick={()=>setCreateFolder(true)}>＋ 新建目录</Button></aside>}
   <div className="library-list"><div className="kp-filterbar library-searchbar"><Button size="small" aria-expanded={foldersOpen} aria-controls={foldersOpen?'knowledge-directory':undefined} onClick={()=>setFoldersOpen(v=>!v)}>{foldersOpen?'收起目录':'展开目录'}</Button><input aria-label="搜索知识标题" placeholder="搜索资料标题…" value={query} onChange={e=>updateFilter('q',e.target.value,true)}
     onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
     onKeyDown={e=>{if(e.key==='Enter'&&!composing&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();setSettledQuery(query);}}}/><select aria-label="可见范围" value={visibility} onChange={e=>updateFilter('visibility',e.target.value==='all'?'':e.target.value)}><option value="all">全部可见范围</option><option value="workspace">课题组共享</option><option value="private">个人私有</option></select>{filtered&&<Button size="small" onClick={clearFilters}>清除筛选</Button>}<IconButton icon="refresh" label="刷新知识库" disabled={busy} onClick={()=>void load()}/></div>
    {(!loadError||busy)&&<div className="library-result-count" role="status">{busy?'正在读取知识库…':pages>1?`共 ${total} 项资料，显示第 ${offset+1}–${Math.min(offset+PAGE_SIZE,total)} 项`:`${total} 项资料`}</div>}
    {data&&focus&&!foundFocus&&!tools&&<p className="dim" role="status">当前列表中找不到链接指向的资料。</p>}
    {!busy&&!loadError&&!visible.length&&<div className="kp-empty"><h2>{filtered?'没有匹配的资料':'这里还没有资料'}</h2><p>{filtered?'调整搜索词或筛选条件后重试。':'导入论文、制度文件，或创建 Wiki 与 FAQ。'}</p>{!filtered&&can('material.upload')&&<Button variant="primary" onClick={()=>setImporting(true)}>导入第一份资料</Button>}</div>}
    {visible.map((s,i)=><article className="knowledge-row" id={'knowledge-source-'+s.id} key={s.id} data-selected={selection?.sourceId === s.id || undefined}>
     <div className="library-identity">
       <span className={'library-file '+s.kind} aria-hidden="true"><NavIcon name={kindIcon[s.kind]}/></span>
       <div>
         <h2><button ref={i===0?firstTitle:undefined} className="knowledge-row-title" onClick={()=>setSelection({sourceId:s.id})}>{s.title}</button></h2>
         <p><span>{kindLabel[s.kind]}</span><span>版本 {s.revision}</span><span>{s.visibility==='private'?'个人私有':'课题组共享'}</span>
           <time dateTime={s.updatedAt}>{new Date(s.updatedAt).toLocaleDateString('zh-CN')}</time></p>
       </div>
     </div>
     <div className="knowledge-row-state"><span className={'status-pill '+(s.grounded?s.indexState:s.state==='withdrawn'?'withdrawn':'pending')}>{s.grounded?indexLabel[s.indexState]:s.state==='withdrawn'?'已撤回':'待复核 / 未就绪'}</span>{s.grounded&&<Link className="btn library-ask" to={'/workbench?mode=deep&from=library&q='+encodeURIComponent('请分析《'+s.title+'》的主要内容、适用条件和限制。')}>提问</Link>}<ActionMenu compact ariaLabel={'更多操作：'+s.title} items={rowActions(s)}/></div>
    </article>)}
    {pages>1&&<nav className="ask-history-pagination" aria-label="资料列表分页">
     <Button size="small" disabled={page===1} onClick={()=>changePage(page-1)}>上一页</Button>
     <span>第 {page} / {pages} 页</span>
     <Button size="small" disabled={page===pages} onClick={()=>changePage(page+1)}>下一页</Button>
    </nav>}
   </div>
  </div>
 </section><SourceReader selection={selection} docked={docked} onClose={closeReader} onOpen={setSelection}/>
 {importing&&<DocumentsPage embedded uploadOnly onUploadClose={()=>setImporting(false)}/>}
 {tools&&<Modal open wide title={tools.focusId?'管理此文档':'导入与批量处理'} className="document-tools-dialog" onClose={closeTools} footer={<Button onClick={closeTools}>返回知识库</Button>}><DocumentsPage embedded {...(tools.focusId?{focusId:tools.focusId}:{})} onOpenSource={id=>{closeTools();setSelection({sourceId:id});}}/></Modal>}
 {parsing&&<DocumentParsePanel sourceId={parsing} onClose={()=>setParsing(undefined)} onConfirmed={()=>void load()}/>}
 {generation&&<LibraryGeneration kind={generation} onClose={()=>setGeneration(undefined)} onQueued={jobId=>navigate('/tasks?job='+encodeURIComponent(jobId))}/>}
 {createFolder&&<Modal open title="新建知识目录" onClose={()=>setCreateFolder(false)}><label className="kp-field">目录名<input value={folderName} maxLength={100} onChange={e=>setFolderName(e.target.value)}/></label>{user?.role!=='member'&&<label className="kp-check"><input type="checkbox" checked={folderShared} onChange={e=>setFolderShared(e.target.checked)}/>课题组共享目录</label>}<Button variant="primary" disabled={!folderName.trim()||actionBusy} onClick={()=>void addFolder()}>创建目录</Button></Modal>}
 {sharing&&<SourceSharing source={sharing} onClose={()=>setSharing(undefined)} onChanged={()=>void load()}/>}
 {moving&&<Modal open title="移动知识目录" onClose={()=>setMoving(undefined)}><p>{moving.title}</p><label className="kp-field">目标目录<select aria-label="目标目录" defaultValue={moving.directoryId??''} disabled={actionBusy} onChange={e=>{const id=e.target.value;setActionBusy(true);void apiPatch('/api/v2/sources/'+moving.id+'/directory',{directoryId:id||null,expectedRevision:moving.organizationRevision??1}).then(()=>{setMoving(undefined);return load();}).catch(e=>setError(e.message)).finally(()=>setActionBusy(false));}}><option value="">未分类</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><p className="dim">只改变目录位置，保留原索引和引用。</p></Modal>}
 </div>;
}

function LibraryGeneration({kind,onClose,onQueued}:{kind:'wiki'|'faq';onClose:()=>void;onQueued:(jobId:string)=>void}){
 const [sources,setSources]=useState<KnowledgeSourceSummary[]>();
 const [error,setError]=useState('');
 const [attempt,setAttempt]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  setError('');
  void listKnowledgeSources(controller.signal,'published').then(items=>{
   if(!controller.signal.aborted)setSources(items);
  }).catch(e=>{if(!controller.signal.aborted&&!isAbort(e))setError((e as Error).message);});
  return()=>controller.abort();
 },[attempt]);
 if(sources)return <GenerationDialog kind={kind}
  question={kind==='faq'?'整理所选资料中常见问题、适用条件与反例':'按主题整理所选资料的关键知识、方法、条件及限制'}
  sources={sources} onClose={onClose} onQueued={onQueued}/>;
 return <Modal open title="选择生成资料" onClose={onClose} closeLabel="关闭">
  {error?<><p role="alert">{error}</p><Button onClick={()=>setAttempt(n=>n+1)}>重试</Button></>:<p role="status">正在读取可选资料…</p>}
 </Modal>;
}
