import {useEffect,useRef,useState} from 'react';
import {NOTE_BODY_LIMIT,NOTE_RUN_LIMIT,NOTE_RUN_MODES,NOTE_TITLE_LIMIT,type Citation,type NoteRunInput,type ResearchNote,type ResearchNoteSummary} from '@knowpilot/shared';
import {apiGet,apiPatch,apiPost,isAbort,toApiError,type ApiError} from '../../api.ts';
import {ActionMenu,Button} from '../../components/ui/controls.tsx';
import {Modal} from '../../components/Modal.tsx';
import {ErrorNotice} from '../../components/ErrorNotice.tsx';
import {AnswerBody} from './AnswerMarkdown.tsx';
import type {NoteDraft} from './AskNoteActions.tsx';
import {qualifyNoteCitations} from '../notes/note-citations.ts';
import {isSwitchingWorkspace} from '../../workspace-selection.ts';

interface NotesPage {items:ResearchNoteSummary[];nextOffset:number|null}
export type ResearchRecordRequest=
  |{id:string;contextKey:string;kind:'saved';note:ResearchNote}
  |{id:string;contextKey:string;kind:'append';draft:NoteDraft;title:string};
interface Draft {title:string;body:string;tags:string[];pending:NoteRunInput[];revision:number|null}
interface Editor extends Draft {note:ResearchNote|null;dirty:boolean;loaded:boolean}
const NO_CITATIONS:ReadonlyMap<string,Citation>=new Map();
const noteKey=(context:string)=>context+':note';
const draftKey=(context:string,id:string|null)=>context+':draft:'+(id??'new');
function storedId(context:string):string|null {try{return localStorage.getItem(noteKey(context));}catch{return null;}}
function readDraft(context:string,id:string|null):Draft|null {
  try{
    const value=JSON.parse(sessionStorage.getItem(draftKey(context,id))??'null') as Draft|null;
    if(value&&typeof value.title==='string'&&value.title.length<=NOTE_TITLE_LIMIT&&typeof value.body==='string'&&value.body.length<=NOTE_BODY_LIMIT&&
      Array.isArray(value.tags)&&value.tags.every(t=>typeof t==='string')&&Array.isArray(value.pending)&&value.pending.length<=NOTE_RUN_LIMIT&&
      value.pending.every(r=>typeof r.runId==='string'&&NOTE_RUN_MODES.includes(r.mode))&&
      (value.revision===null||(Number.isInteger(value.revision)&&value.revision>0)))return value;
  }catch{/* Ignore malformed optional browser drafts. */}
  return null;
}
export function hasResearchRecord(context:string):boolean {return storedId(context)!==null||!!readDraft(context,null)?.body.trim();}
function selectStored(context:string,id:string|null){try{if(id)localStorage.setItem(noteKey(context),id);else localStorage.removeItem(noteKey(context));}catch{/* Current selection still works. */}}
const blank=():Editor=>({note:null,title:'研究记录',body:'',tags:[],pending:[],revision:null,dirty:false,loaded:false});
const fromNote=(note:ResearchNote):Editor=>({note,title:note.title,body:note.body,tags:[...note.tags],pending:[],revision:note.revision,dirty:false,loaded:true});
function uniqueRuns(runs:readonly NoteRunInput[]):NoteRunInput[]{return [...new Map(runs.map(run=>[run.runId,{runId:run.runId,mode:run.mode}])).values()];}

/** Reuses private-note writes, version checks and source associations. Browser drafts are scoped by owner/workspace/topic. */
export function ResearchNotesPanel({contextKey,ownerId,request,onAvailable}:{
  contextKey:string;ownerId:string;request:ResearchRecordRequest|null;onAvailable:(available:boolean)=>void;
}){
  const [selected,setSelected]=useState<string|null>(()=>{
    let unhandled=true;try{unhandled=sessionStorage.getItem(contextKey+':handled')!==request?.id;}catch{/* Optional request cursor. */}
    return unhandled&&request?.contextKey===contextKey&&request.kind==='saved'?request.note.id:storedId(contextKey);
  });
  const [editor,setEditor]=useState<Editor>(blank);
  const [error,setError]=useState<ApiError|null>(null),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
  const [notice,setNotice]=useState(''),[conflict,setConflict]=useState<ResearchNote|null>(null),[preview,setPreview]=useState(false);
  const [choosing,setChoosing]=useState(false),[list,setList]=useState<NotesPage|null>(null),[offset,setOffset]=useState(0),[listError,setListError]=useState<ApiError|null>(null);
  const bodyRef=useRef<HTMLTextAreaElement>(null),handled=useRef<string|null>(null),generation=useRef(0);
  useEffect(()=>()=>{generation.current++;},[]);
  useEffect(()=>{
    try{handled.current=sessionStorage.getItem(contextKey+':handled');}catch{/* Optional request cursor. */}
  },[contextKey]);
  useEffect(()=>{
    const ac=new AbortController(),stamp=++generation.current;
    setEditor(previous=>({...previous,loaded:false}));setError(null);setConflict(null);
    const cached=readDraft(contextKey,selected);
    if(!selected){
      setEditor({...blank(),...(cached??{}),dirty:cached!==null,loaded:true});
      return()=>ac.abort();
    }
    void apiGet<ResearchNote>('/api/v1/research-notes/'+encodeURIComponent(selected),ac.signal,{cache:'no-store'}).then(note=>{
      if(ac.signal.aborted||stamp!==generation.current)return;
      setEditor(cached?{...cached,note,dirty:true,loaded:true}:fromNote(note));
      if(cached&&cached.revision!==note.revision)setConflict(note);
    }).catch(e=>{if(!isAbort(e)&&!ac.signal.aborted)setError(toApiError(e));});
    return()=>ac.abort();
  },[contextKey,selected,attempt]);
  useEffect(()=>{
    if(!editor.loaded)return;
    try{
      if(editor.dirty)sessionStorage.setItem(draftKey(contextKey,selected),JSON.stringify({title:editor.title,body:editor.body,tags:editor.tags,pending:editor.pending,revision:editor.revision}));
      else sessionStorage.removeItem(draftKey(contextKey,selected));
    }catch{setNotice('浏览器暂时无法保留草稿，请在关闭前保存记录。');}
    onAvailable(selected!==null||editor.body.trim()!=='');
  },[contextKey,selected,editor,onAvailable]);
  useEffect(()=>{
    if(!editor.dirty)return;
    // Workspace changes already retain the scoped browser draft and must finish their full-page transition.
    const warn=(e:BeforeUnloadEvent)=>{if(isSwitchingWorkspace())return;e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
  },[editor.dirty]);
  useEffect(()=>{
    if(!request||request.contextKey!==contextKey||handled.current===request.id||!editor.loaded||error)return;
    handled.current=request.id;
    try{sessionStorage.setItem(contextKey+':handled',request.id);}catch{/* In-memory cursor remains available. */}
    if(request.kind==='saved'){
      selectStored(contextKey,request.note.id);
      if(selected===request.note.id)setAttempt(n=>n+1);
      else{setEditor({...blank(),loaded:false});setSelected(request.note.id);}
      return;
    }
    if(request.draft.ownerId!==ownerId)return;
    const runs=uniqueRuns([...(editor.note?.runs??[]),...editor.pending,request.draft.run]);
    if(runs.length>NOTE_RUN_LIMIT){setNotice('这份记录已关联20轮问答，请新建一份记录继续摘录。');return;}
    const round=runs.findIndex(r=>r.runId===request.draft.run.runId)+1;
    const excerpt=qualifyNoteCitations(request.draft.body,round,request.draft.citationIds,request.draft.run.mode);
    const body=[editor.body,excerpt].filter(Boolean).join('\n\n');
    if(body.length>NOTE_BODY_LIMIT){setNotice('加入后超过记录长度上限，请缩短选段或新建记录。');return;}
    setEditor(current=>({...current,title:!selected&&!current.body.trim()?request.title.slice(0,NOTE_TITLE_LIMIT):current.title,body,
      pending:uniqueRuns([...current.pending,request.draft.run]),dirty:true}));
    setNotice('已加入草稿，保存后会关联原问答。');
  },[request,contextKey,ownerId,editor,selected,error]);
  useEffect(()=>{
    if(!choosing)return;
    const ac=new AbortController();setList(null);setListError(null);
    void apiGet<NotesPage>('/api/v1/research-notes?q=&offset='+offset,ac.signal,{cache:'no-store'}).then(setList).catch(e=>{if(!isAbort(e))setListError(toApiError(e));});
    return()=>ac.abort();
  },[choosing,offset]);
  function choose(id:string|null){
    if(busy)return;
    setChoosing(false);setNotice('');setPreview(false);selectStored(contextKey,id);
    if(id===selected){bodyRef.current?.focus();return;}
    setEditor({...blank(),loaded:false});setSelected(id);
  }
  async function save(asCopy=false){
    if(busy||!editor.loaded||!editor.title.trim()||(!asCopy&&conflict))return;
    setBusy(true);setError(null);setNotice('');
    const stamp=generation.current,oldKey=draftKey(contextKey,selected);
    try{
      const runs=uniqueRuns([...(editor.note?.runs??[]),...editor.pending]);
      if(runs.length>NOTE_RUN_LIMIT){setNotice('关联问答数量超过上限，请减少关联后再保存。');return;}
      const item=selected&&!asCopy
        ?await apiPatch<ResearchNote>('/api/v1/research-notes/'+encodeURIComponent(selected),{revision:editor.revision,title:editor.title,body:editor.body,tags:editor.tags,...(editor.pending.length?{appendRuns:editor.pending}:{})})
        :await apiPost<ResearchNote>('/api/v1/research-notes',{title:editor.title,body:editor.body,tags:editor.tags,runs});
      try{sessionStorage.removeItem(oldKey);}catch{/* Saved server copy is authoritative. */}
      selectStored(contextKey,item.id);
      if(stamp!==generation.current)return;
      setSelected(item.id);setEditor(fromNote(item));setConflict(null);
      setNotice('研究记录已保存 ✓');onAvailable(true);
    }catch(e){
      if(stamp!==generation.current)return;
      const apiError=toApiError(e);setError(apiError);
      if(apiError.status===409&&selected){
        try{const remote=await apiGet<ResearchNote>('/api/v1/research-notes/'+encodeURIComponent(selected),undefined,{cache:'no-store'});if(stamp===generation.current)setConflict(remote);}
        catch(readError){if(stamp===generation.current)setError(toApiError(readError));}
      }
    }finally{setBusy(false);}
  }
  return <div className="research-record-panel">
    <div className="research-record-topline"><span className="dim">仅自己可见</span>
      <ActionMenu ariaLabel="研究记录更多操作" label="更多" items={[
        {label:'选择已有记录',disabled:busy,onSelect:()=>{setOffset(0);setChoosing(true);}},
        {label:'新建研究记录',disabled:busy,onSelect:()=>choose(null)},
        {label:preview?'继续编辑':'预览记录',disabled:!editor.loaded,onSelect:()=>setPreview(value=>!value)},
        {label:'编辑与管理笔记 ↗',href:selected?'/knowledge/notes?note='+encodeURIComponent(selected):'/knowledge/notes'},
      ]}/>
    </div>
    {editor.loaded&&<form className="research-record-form" onSubmit={e=>{e.preventDefault();void save();}}>
      <label className="field"><span>记录标题</span><input aria-label="研究记录标题" value={editor.title} maxLength={NOTE_TITLE_LIMIT} readOnly={busy} onChange={e=>{setNotice('');setEditor({...editor,title:e.target.value,dirty:true});}}/></label>
      {preview?<section className="research-record-preview" aria-label="研究记录预览"><AnswerBody text={editor.body} byId={NO_CITATIONS}/></section>
        :<label className="field research-record-body"><span>研究记录</span><textarea ref={bodyRef} aria-label="研究记录正文" value={editor.body} maxLength={NOTE_BODY_LIMIT} readOnly={busy} placeholder="记录你的发现、疑问和下一步。也可以选中回答，将内容加入这份记录。" onChange={e=>{setNotice('');setEditor({...editor,body:e.target.value,dirty:true});}}/></label>}
      <div className="research-record-savebar"><Button type="submit" variant="primary" disabled={busy||!editor.title.trim()||!editor.dirty||conflict!==null}>{busy?'正在保存…':'保存记录'}</Button>
        <span className="dim">{editor.dirty?'草稿未保存':selected?'已保存':'尚未创建'}</span>
      </div>
      {(editor.note?.runs.length??0)+editor.pending.length>0&&<p className="dim research-record-provenance">问答来源随记录保留，可在“更多 → 编辑与管理”中查看。</p>}
    </form>}
    {!editor.loaded&&!error&&<p role="status">正在读取研究记录…</p>}
    {conflict&&<section className="research-record-conflict" aria-label="记录保存冲突">
      <strong>原记录已有更新，你的草稿仍保留。</strong>
      <details><summary>查看服务器版本</summary><h3>{conflict.title}</h3><p>{conflict.body}</p></details>
      <p>可在完整管理中核对合并，或将当前草稿另存为一份私人记录。</p>
      <Button disabled={busy} onClick={()=>void save(true)}>另存为新记录</Button>
    </section>}
    {notice&&<p role="status" className="research-record-notice">{notice}</p>}
    {error&&!conflict&&<ErrorNotice error={error} onRetry={()=>editor.loaded?void save():setAttempt(n=>n+1)}/>}
    <Modal open={choosing} title="选择研究记录" onClose={()=>setChoosing(false)}>
      {listError&&<ErrorNotice error={listError}/>}
      {!list&&!listError&&<p role="status">正在读取记录…</p>}
      {list?.items.length===0&&<p className="dim">还没有已保存的记录，可以先在右侧编辑并保存。</p>}
      <ul className="research-record-picker">{list?.items.map(item=><li key={item.id}><Button onClick={()=>choose(item.id)}>{item.title}</Button></li>)}</ul>
      {list&&<div className="research-panel-actions"><Button disabled={offset===0} onClick={()=>setOffset(value=>Math.max(0,value-40))}>上一页</Button><Button disabled={list.nextOffset===null} onClick={()=>{if(list.nextOffset!==null)setOffset(list.nextOffset);}}>下一页</Button></div>}
    </Modal>
  </div>;
}
