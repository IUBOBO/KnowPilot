import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useSearchParams} from 'react-router-dom';
import type {KnowledgeSourcePage,KnowledgeSourceSummary} from '@knowpilot/shared';
import {MATERIALS,MATERIAL_LABELS} from '@knowpilot/shared';
import {apiGet,apiPost,apiPatch,isAbort} from '../api.ts';
import {useAuth} from '../auth.tsx';
import {listenForDesktopFiles} from '../desktop-client.ts';
import {selectedWorkspace} from '../workspace-selection.ts';
import {documentQuestion} from '../search-links.ts';
import {useFocusTarget} from '../use-focus-target.ts';
import {useDocumentUploads} from '../components/DocumentUploads.tsx';
import {useReaderDock} from '../components/evidence/use-reader-dock.ts';
import {SourceReader,type ReaderSelection} from '../components/knowledge/SourceReader.tsx';
import {RulePeriod} from '../components/knowledge/RulePeriod.tsx';
import {SourceSharing} from '../components/knowledge/SourceSharing.tsx';
import {DocumentDeletion} from '../components/DocumentDeletion.tsx';
import {DocumentParsePanel} from '../components/knowledge/DocumentParsePanel.tsx';
import {Modal} from '../components/Modal.tsx';
import {ActionMenu,Button,IconButton,UiIcon,type MenuAction} from '../components/ui/controls.tsx';
import {DocumentsPage} from './DocumentsPage.tsx';
import {PageTitle} from '../components/PageTitle.tsx';
import {NavIcon} from '../nav-icons.tsx';

const PAGE_SIZE = 40;
type Folder={id:string;parentId:string|null;name:string;visibility:string};
export const indexLabel:Record<string,string>={ready:'可检索',pending:'索引处理中',failed:'索引失败',partial:'关键词可用',unindexed:'等待索引'};
function audienceLabel(source:KnowledgeSourceSummary,userId?:string){
 if(source.state==='withdrawn'||source.state==='draft')return '仅本人可见';
 if(selectedWorkspace()&&source.workspaceId!==selectedWorkspace())return '授权可读';
 if(source.visibility==='workspace')return '全员共享';
 return source.ownerId&&source.ownerId!==userId?'单独授权':'个人私有';
}
export function KnowledgeLibrary(){
 const {user,can}=useAuth();const [params,setParams]=useSearchParams();const location=useLocation();
 const {documentListRevision,refreshDocuments}=useDocumentUploads();const {workspaceRef,docked}=useReaderDock();
 const [folders,setFolders]=useState<Folder[]>([]);
 const [error,setError]=useState('');const [actionBusy,setActionBusy]=useState(false);
 const query=params.get('q')??'',folder=params.get('directory')||'all';
 const scope=params.get('visibility');
 const visibility=scope==='private'||scope==='workspace'?scope:'all';
 const material=MATERIALS.find(value=>value===params.get('material'));
 const [selection,setSelection]=useState<ReaderSelection|null>(null);const [sharing,setSharing]=useState<KnowledgeSourceSummary>();const [moving,setMoving]=useState<KnowledgeSourceSummary>();
 const [deleteTarget,setDeleteTarget]=useState<KnowledgeSourceSummary|null>(null);
 const [deleting,setDeleting]=useState(false);
 const [queuedSource,setQueuedSource]=useState('');
 const [rule,setRule]=useState<KnowledgeSourceSummary>();
 const [createFolder,setCreateFolder]=useState(false);const [folderName,setFolderName]=useState('');const [folderShared,setFolderShared]=useState(false);const [foldersOpen,setFoldersOpen]=useState(()=>window.matchMedia('(min-width:1200px)').matches);
 const [importFiles,setImportFiles]=useState<File[]|null>(null);
 const desktopContext=user&&can('material.upload')?JSON.stringify([user.id,selectedWorkspace()]):null;
 useEffect(()=>{
  if(!desktopContext)return;
  return listenForDesktopFiles(desktopContext, files=>{
   if(files.length)setImportFiles(current=>[...(current??[]),...files]);
  });
 },[desktopContext]);
 const [tools,setTools]=useState<{focusId?:string;source?:KnowledgeSourceSummary}|null>(null);
 const parsing=params.get('parse');
 function setParsing(id?:string){
  const next=new URLSearchParams(params);
  if(id)next.set('parse',id);else next.delete('parse');
  setParams(next,{replace:true,preventScrollReset:true});
 }
 const focus=params.get('focus');
 const rawPage=Number(params.get('page'));
 const requestedPage=Number.isSafeInteger(rawPage)&&rawPage>0?rawPage:1;
 const request=new URLSearchParams({page:String(requestedPage),limit:String(PAGE_SIZE)});
 if(query)request.set('q',query);
 request.set('kind','document');
 if(material)request.set('material',material);
 if(folder!=='all')request.set('directory',folder);
 if(visibility!=='all')request.set('visibility',visibility);
 if(focus)request.set('focus',focus);
 const path='/api/v2/sources?'+request;
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  const refreshVisible=()=>{if(document.visibilityState==='visible')setRevision(v=>v+1);};
  window.addEventListener('focus',refreshVisible);
  return ()=>window.removeEventListener('focus',refreshVisible);
 },[]);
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
 const filtered=!!query||folder!=='all'||visibility!=='all'||!!material;
 useEffect(()=>{setSelection(null);},[material]);
 const readId=params.get('read'), objectionId=params.get('objection');
 useEffect(()=>{
  if(!readId){setSelection(null);return;}
  const state=location.state as {sourceReading?:{excerpt?:unknown}}|null;
  const quote=state?.sourceReading?.excerpt;
  setSelection({sourceId:readId,...(objectionId?{objectionId,view:'objections'}:{}),
    ...(typeof quote==='string'&&quote.length<=8000?{excerpt:quote}:{})});
 },[readId,objectionId,location.state]);
 useEffect(()=>{if(params.has('status')||params.get('view')==='tools')setTools(params.get('focus')?{focusId:params.get('focus')!}:{});},[params.get('status'),params.get('material'),params.get('view')]);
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
  if(name==='material')next.delete('read');
  next.delete('page');next.delete('focus');
  setParams(next,{replace,preventScrollReset:true});
 }
 function clearFilters(){
  const next=new URLSearchParams(params);
  for(const name of ['kind','material','q','directory','visibility','page','focus'])next.delete(name);
  setParams(next,{preventScrollReset:true});
 }
 function changePage(number:number){
  const next=new URLSearchParams(params);
  next.delete('focus');next.set('page',String(number));
  focusAfterPaging.current=true;
  setParams(next);
 }
 function closeTools(){setTools(null);const next=new URLSearchParams(params);for(const key of ['status','offset','view'])next.delete(key);setParams(next,{replace:true});load();}
 function closeReader(){setSelection(null);if(params.has('read')){const next=new URLSearchParams(params);next.delete('read');next.delete('objection');setParams(next,{replace:true});}}
 async function addFolder(){setActionBusy(true);try{await apiPost('/api/v2/directories',{name:folderName,parentId:folder==='all'||folder==='root'?null:folder,visibility:folderShared?'workspace':'private'});setCreateFolder(false);setFolderName('');load();}catch(e){setError((e as Error).message);}finally{setActionBusy(false);}}
 async function withdraw(source:KnowledgeSourceSummary){
  if(!window.confirm('撤回后，仅所有者可读取这份文档。文档及依赖它的内容将退出检索，上传原件保留。确认停止检索？'))return;
  setActionBusy(true);
  try{
   await apiPost('/api/v2/sources/'+source.id+'/withdraw',{expectedRevision:Number(source.revision)});
   closeTools();
   setQueuedSource(source.id);
  }catch(e){setError((e as Error).message);}finally{setActionBusy(false);}
 }
 async function rebuildIndex(source:KnowledgeSourceSummary){
  setActionBusy(true);
  try{
   await apiPost('/api/v2/sources/'+source.id+'/rebuild-index',{expectedRevision:Number(source.revision)});
   closeTools();
   setQueuedSource(source.id);
  }catch(e){setError((e as Error).message);}finally{setActionBusy(false);}
 }
 function rowActions(source:KnowledgeSourceSummary):MenuAction[]{
  const actions:MenuAction[]=[];
  if(source.material==='rule')actions.push({label:'制度有效期与适用范围',onSelect:()=>setRule(source)});
  if(source.canEdit){
   actions.push({label:'移动目录',onSelect:()=>setMoving(source)});
   if(source.state==='published')actions.push({label:'共享与授权',onSelect:()=>setSharing(source)});
   if(source.state==='published'||can('material.manage'))actions.push({label:'文档维护',onSelect:()=>{setError('');setTools({focusId:source.id,source});}});
   if(can('material.manage')&&source.canDelete)actions.push({label:'删除文档',danger:true,disabled:deleting,onSelect:()=>setDeleteTarget(source)});
  }
  return actions;
 }
 const managed=tools?.source;
 return <div className={'knowledge-workspace library-workspace'+(selection&&docked?' has-reader':'')} ref={workspaceRef}><section className="knowledge-main">
  <header className="kp-page-heading"><div><PageTitle icon="docs">资料库</PageTitle><p>浏览自己的文档、全员共享资料，以及单独授权给你的资料。</p></div><div className="kp-actions">
   {can('material.upload')&&<Button variant="primary" onClick={()=>setImportFiles([])}><UiIcon name="upload"/>导入资料</Button>}
   <ActionMenu compact ariaLabel="资料库更多操作" items={[{label:'方法与经验',href:'/drafts'},{label:'数据资源',href:'/datasets'},null,{label:'导入与批量处理',onSelect:()=>setTools({})},{label:'失败文档与重试',onSelect:()=>{const next=new URLSearchParams(params);next.set('kind','document');next.set('status','failed');setParams(next);}}]}/>
  </div></header>
  <DocumentDeletion target={deleteTarget} onClose={()=>setDeleteTarget(null)} onBusy={setDeleting} refresh={refreshDocuments}/>
  {queuedSource&&<p className="notice ok" role="status">索引任务已提交。<Link to={'/tasks?tab=indexing&source='+encodeURIComponent(queuedSource)}>查看任务进度</Link></p>}
  {(loadError||directoryError||error)&&<p className="kp-error" role="alert">{loadError?'资料库读取失败。'+loadError:directoryError?'目录读取失败。'+directoryError:error}</p>}
  <nav className="kp-tabs library-kind-tabs" aria-label="资料类型">
    <button aria-pressed={!material} className={!material?'active':''} onClick={()=>updateFilter('material','')}>全部</button>
    {MATERIALS.map(value=><button key={value} aria-pressed={material===value} className={material===value?'active':''} onClick={()=>updateFilter('material',value)}>{MATERIAL_LABELS[value]}</button>)}
  </nav>
  <div className={'library-layout'+(!foldersOpen?' folders-collapsed':'')}>
   {foldersOpen&&<aside id="knowledge-directory" className="directory-panel" aria-label="资料目录"><h2>资料目录</h2><button aria-pressed={folder==='all'} className={folder==='all'?'active':''} onClick={()=>updateFilter('directory','')}>全部资料</button><button aria-pressed={folder==='root'} className={folder==='root'?'active':''} onClick={()=>updateFilter('directory','root')}>未分类</button>{folders.map(f=><button key={f.id} aria-pressed={folder===f.id} className={folder===f.id?'active':''} style={{paddingLeft:f.parentId?24:12}} onClick={()=>updateFilter('directory',f.id)}>{f.parentId?'↳ ':''}{f.name}<small>{f.visibility==='private'?'个人':'共享'}</small></button>)}<Button variant="ghost" className="directory-add" onClick={()=>setCreateFolder(true)}>＋ 新建目录</Button></aside>}
   <div className="library-list"><div className="kp-filterbar library-searchbar"><Button size="small" aria-expanded={foldersOpen} aria-controls={foldersOpen?'knowledge-directory':undefined} onClick={()=>setFoldersOpen(v=>!v)}>{foldersOpen?'收起目录':'展开目录'}</Button><input aria-label="搜索知识标题" placeholder="搜索资料标题…" value={query} onChange={e=>updateFilter('q',e.target.value,true)}
     onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
     onKeyDown={e=>{if(e.key==='Enter'&&!composing&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();setSettledQuery(query);}}}/><select aria-label="可见范围" value={visibility} onChange={e=>updateFilter('visibility',e.target.value==='all'?'':e.target.value)}><option value="all">全部可见范围</option><option value="workspace">全员共享</option><option value="private">私有及单独授权</option></select>{filtered&&<Button size="small" onClick={clearFilters}>清除筛选</Button>}<IconButton icon="refresh" label="刷新资料库" disabled={busy} onClick={()=>void load()}/></div>
    {(!loadError||busy)&&<div className="library-result-count" role="status">{busy?'正在读取资料库…':pages>1?`共 ${total} 项资料，显示第 ${offset+1}–${Math.min(offset+PAGE_SIZE,total)} 项`:`${total} 项资料`}</div>}
    {data&&focus&&!foundFocus&&!tools&&<p className="dim" role="status">当前列表中找不到链接指向的资料。</p>}
    {!busy&&!loadError&&!visible.length&&<div className="kp-empty"><h2>{filtered?'没有匹配的资料':'这里还没有资料'}</h2><p>{filtered?'调整搜索词或筛选条件后重试。':'上传论文或制度文件，解析后即可提问。'}</p>{!filtered&&can('material.upload')&&<Button variant="primary" onClick={()=>setImportFiles([])}>导入第一份资料</Button>}</div>}
    {visible.map((s,i)=>{
     const actions=rowActions(s);
     const searchable=s.grounded&&(s.hasSearchIndex??(s.indexState==='ready'||s.indexState==='partial'));
     const indexStatus=searchable&&s.indexState==='pending'?'当前版本可检索 · 更新中'
       :searchable&&s.indexState==='failed'?'当前版本可检索 · 更新失败':indexLabel[s.indexState];
     return <article className="knowledge-row" id={'knowledge-source-'+s.id} key={s.id} data-selected={selection?.sourceId === s.id || undefined}>
     <div className="library-identity">
       <span className={'library-file '+s.kind} aria-hidden="true"><NavIcon name="docs"/></span>
       <div>
         <h2><button ref={i===0?firstTitle:undefined} className="knowledge-row-title" onClick={()=>setSelection({sourceId:s.id})}>{s.title}</button></h2>
         <p><span>{s.material?MATERIAL_LABELS[s.material]:'文档'}</span><span>版本 {s.revision}</span><span>{audienceLabel(s,user?.id)}</span>
           <time dateTime={s.updatedAt}>{new Date(s.updatedAt).toLocaleDateString('zh-CN')}</time></p>
       </div>
     </div>
     <div className="knowledge-row-state"><span className={'status-pill '+(s.grounded?s.indexState:s.state==='withdrawn'?'withdrawn':'pending')}>{s.grounded?indexStatus:s.state==='withdrawn'?'已撤回':'待复核 / 未就绪'}</span>{searchable&&<Link className="btn library-ask" to={documentQuestion(s.title).href}>提问</Link>}{actions.length>0&&<ActionMenu compact ariaLabel={'更多操作：'+s.title} items={actions}/>}</div>
    </article>;})}
    {pages>1&&<nav className="ask-history-pagination" aria-label="资料列表分页">
     <Button size="small" disabled={page===1} onClick={()=>changePage(page-1)}>上一页</Button>
     <span>第 {page} / {pages} 页</span>
     <Button size="small" disabled={page===pages} onClick={()=>changePage(page+1)}>下一页</Button>
    </nav>}
   </div>
  </div>
 </section><SourceReader selection={selection} docked={docked} onClose={closeReader} onOpen={setSelection}/>
 {importFiles&&<DocumentsPage embedded uploadOnly initialFiles={importFiles} onUploadClose={()=>setImportFiles(null)}/>}
 {tools&&<Modal open wide title={tools.focusId?'文档维护':'导入与批量处理'} className="document-tools-dialog" onClose={closeTools} footer={<Button onClick={closeTools}>返回资料库</Button>}>
  {managed&&<section><h3>{managed.title}</h3>
   {error&&<p className="kp-error" role="alert">{error}</p>}
   <div className="kp-actions">
    {managed.state==='published'&&<Button disabled={actionBusy} onClick={()=>{setTools(null);setParsing(managed.id);}}>解析与分块</Button>}
    {managed.state==='published'&&managed.indexState==='partial'&&!managed.pendingRevision&&<Button disabled={actionBusy} onClick={()=>void rebuildIndex(managed)}>补建语义索引</Button>}
    {managed.state==='published'&&<Button disabled={actionBusy} onClick={()=>void withdraw(managed)}>停止检索</Button>}
   </div>
  </section>}
  {(!managed||can('material.manage'))&&<DocumentsPage embedded {...(tools.focusId?{focusId:tools.focusId}:{})} onOpenSource={id=>{closeTools();setSelection({sourceId:id});}}/>}
 </Modal>}
 {parsing&&<DocumentParsePanel key={parsing} sourceId={parsing} onClose={()=>setParsing()} onConfirmed={()=>{setQueuedSource(parsing);load();}}/>}
 {createFolder&&<Modal open title="新建资料目录" onClose={()=>setCreateFolder(false)}><label className="kp-field">目录名<input value={folderName} maxLength={100} onChange={e=>setFolderName(e.target.value)}/></label>{user?.role!=='member'&&<label className="kp-check"><input type="checkbox" checked={folderShared} onChange={e=>setFolderShared(e.target.checked)}/>全员共享目录</label>}<Button variant="primary" disabled={!folderName.trim()||actionBusy} onClick={()=>void addFolder()}>创建目录</Button></Modal>}
 {rule&&<RulePeriod source={rule} onClose={()=>setRule(undefined)}/>}
 {sharing&&<SourceSharing source={sharing} onClose={()=>setSharing(undefined)} onChanged={()=>void load()}/>}
 {moving&&<Modal open title="移动资料目录" onClose={()=>setMoving(undefined)}><p>{moving.title}</p><label className="kp-field">目标目录<select aria-label="目标目录" defaultValue={moving.directoryId??''} disabled={actionBusy} onChange={e=>{const id=e.target.value;setActionBusy(true);void apiPatch('/api/v2/sources/'+moving.id+'/directory',{directoryId:id||null,expectedRevision:moving.organizationRevision??1}).then(()=>{setMoving(undefined);return load();}).catch(e=>setError(e.message)).finally(()=>setActionBusy(false));}}><option value="">未分类</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><p className="dim">只改变目录位置，保留原索引和引用。</p></Modal>}
 </div>;
}
