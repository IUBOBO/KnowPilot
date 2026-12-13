import type { EvidenceReaderSources } from "../../components/evidence/evidence-reader.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {HistoryBody,type HistorySourceActions} from './ChatHistorySidebar.tsx';
import { Modal } from '../../components/Modal.tsx';
import {ActionMenu, Button, UiIcon} from '../../components/ui/controls.tsx';
import type {
  AskResponse,
  EvidenceLocator,
  OpenEvidence,
} from "@knowpilot/shared";
import {
  apiGet,
  apiPatch,
  apiPost,
  ApiError,
  isAbort,
  toApiError,
} from "../../api.ts";
import { ErrorNotice } from "../../components/ErrorNotice.tsx";
interface Topic {
  id: string;
  title: string;
  revision: number;
}
interface Run {
  id: string;
  question: string;
  status: string;
  revision: number;
  error: string | null;
  response: AskResponse | null;
  started_at: string;
}
interface Memory {
  id: string;
  kind: string;
  body: { text: string; conditions?: string[]; sourceRunId?: string };
  dependencies: EvidenceLocator[];
  valid?: boolean;
  level: string;
  revision: number;
  disabled: number;
}
interface Page<T> {
  items: T[];
  nextOffset: number | null;
}
const base = "/api/v1/research-topics";
const memoryLabels:Record<string,string>={goal:'研究目标',constraint:'研究要求',object:'研究对象',claim:'研究结论',query:'查找记录',unresolved:'待解决问题',next_action:'下一步',summary:'自动摘要'};
function summaryText(text:string):string {
  try {
    const parsed:unknown=JSON.parse(text);
    if(Array.isArray(parsed)){
      const lines=parsed.flatMap((entry:unknown)=>{
        if(typeof entry!=='object'||entry===null)return [];
        const body=(entry as {body?:{text?:unknown;conditions?:unknown}}).body;
        if(typeof body?.text!=='string')return [];
        const conditions=Array.isArray(body.conditions)?body.conditions.filter((v:unknown):v is string=>typeof v==='string'):[];
        return [body.text+(conditions.length?'（适用条件：'+conditions.join('；')+'）':'')];
      });
      if(lines.length)return lines.join('\n');
      if(parsed.length===0)return '暂无可整理的内容。';
    }
  }catch{/* Stored summaries are structured data, never show their serialization as prose. */}
  return '自动摘要暂不可读，可重新整理；原始条目仍保留。';
}
/** History and memory live on the server; browsing never resumes a model task. */
export function ResearchTopics({
  owner,
  active,
  selected,
  onSelect,
  onResult,
  onRedacted,
  refresh,
  consent,
  onPending,
  onMemorySources,
  onOpenEvidence,
  toolbarHost, historyHost, onHistorySelected,historyThread,historyActions,
}: {
  owner: string;
  active: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onResult: (response: AskResponse) => void;
  onRedacted: (runId: string) => void;
  refresh: number;
  consent: boolean;
  onPending: (run: Run | null) => void;
  onMemorySources: (sources: EvidenceReaderSources) => void;
  onOpenEvidence: OpenEvidence;
  toolbarHost?: HTMLElement | null;
  historyHost?:HTMLElement|null;
  historyThread?:string;
  historyActions?:HistorySourceActions;
  onHistorySelected?:()=>void;
}) {
  const [creating, setCreating] = useState(false);
  const [showContext, setShowContext] = useState(false);
  useEffect(()=>{if(!active){setCreating(false);setShowContext(false);}},[active]);
  const [topics, setTopics] = useState<Topic[]>([]),
    [topicNext, setTopicNext] = useState<number | null>(null);
  const [title, setTitle] = useState(""),
    [runs, setRuns] = useState<Run[]>([]),
    [historyNext, setHistoryNext] = useState<number | null>(null);
  const [memories, setMemories] = useState<Memory[]>([]),
    [memoryNext, setMemoryNext] = useState<number | null>(null),
    [memoryLoading, setMemoryLoading] = useState(false);
  const [notice,setNotice]=useState('');
  const [preview,setPreview]=useState<Run|null>(null),[otherActive,setOtherActive]=useState<string|null>(null);
  const [detailMemory,setDetailMemory]=useState<string|null>(null);
  const [error, setError] = useState<ApiError | null>(null),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{
    id: string;
    revision: number;
    text: string;
    conditions: string;
  } | null>(null);
  const memoryCatalog = useMemo<EvidenceReaderSources>(
    () =>
      memories.flatMap((memory) =>
        (memory.dependencies ?? []).map((locator) => ({
          request: { version: 1 as const, locator },
          requireMatchingVersion: true,
        })),
      ),
    [memories],
  );
  useEffect(() => {
    onMemorySources(memoryCatalog);
    return () => onMemorySources([]);
  }, [memoryCatalog, onMemorySources]);
  const lastTerminal = useRef<string | null>(null),
    generation = useRef(0);
  const pending = runs.find((r) =>
    ["admitted", "running", "paused", "failed"].includes(r.status),
  );
  const loadTopics = useCallback(async (at = 0) => {
    const p = await apiGet<Page<Topic>>(`${base}?offset=${at}`);
    setTopics((prev) => (at ? [...prev, ...p.items] : p.items));
    setTopicNext(p.nextOffset);
  }, []);
  useEffect(() => {
    if (active) void loadTopics().catch((e) => setError(toApiError(e)));
  }, [active, owner, loadTopics]);
  const load = useCallback(
    async (id: string, at = 0, signal?: AbortSignal) => {
      const stamp = generation.current;
      let page:Page<Run>&{otherActiveRun?:string};
      try{
        page = await apiGet<Page<Run>>(
          `${base}/${id}/history?offset=${at}`+(historyThread?'&thread='+encodeURIComponent(historyThread):''), signal, {cache:"no-store"},
        );
      }catch(e){
        if(signal?.aborted||stamp!==generation.current||isAbort(e))return;
        if(e instanceof ApiError&&(e.status===404||e.status===403)){
          setNotice('该课题已不可用，已切换为未归属课题。');
          onSelect(null);
          return;
        }
        throw e;
      }
      if (stamp !== generation.current) return;
      if(!at)setOtherActive(page.otherActiveRun??null);
      setRuns((prev) =>
        at
          ? [
              ...new Map(
                [...prev, ...page.items].map((r) => [r.id, r]),
              ).values(),
            ]
          : page.items,
      );
      setHistoryNext(page.nextOffset);
      for(const run of page.items){
        if(run.status==='completed' && !run.response){
          onRedacted(run.id);
          setPreview(prev=>prev?.id===run.id?null:prev);
        }
      }
      const latest = page.items[0];
      if (
        !at &&
        latest?.status === "completed" &&
        latest.response &&
        lastTerminal.current !== latest.id
      ) {
        lastTerminal.current = latest.id;
        onResult(latest.response);
      }
      if (!at)
        onPending(
          page.items.find((r) =>
            ["admitted", "running", "paused", "failed"].includes(r.status),
          ) ?? null,
        );
    },
    [onResult, onPending, onRedacted, onSelect,historyThread],
  );
  useEffect(() => {
    generation.current++;
    lastTerminal.current = null;
    setRuns([]);
    setPreview(null);setOtherActive(null);
    setMemories([]);
    setEditing(null);
    setDetailMemory(null);
    setMemoryNext(null);
    setError(null);
    onPending(null);
    if (!selected || !active) return;
    const ac = new AbortController();
    void load(selected, 0, ac.signal).catch((e) => {
      if (!ac.signal.aborted) setError(toApiError(e));
    });
    return () => ac.abort();
  }, [selected, active, owner, load, onPending]);
  useEffect(() => {
    if (selected && active)
      void load(selected).catch((e) => setError(toApiError(e)));
  }, [refresh, selected, active, load]);
  // Poll only while an execution may change. Paused/terminal history is idle.
  useEffect(() => {
    if (
      !selected ||
      !active ||
      !runs.some((r) => ["admitted", "running"].includes(r.status))
    )
      return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible")
        void load(selected, 0, ac.signal).catch((e) => {
          if (!ac.signal.aborted) setError(toApiError(e));
        });
    }, 2000);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [selected, active, runs, load]);
  useEffect(() => {
    if (!selected || !active) return;
    const focus = () => {
      void load(selected).catch((e) => setError(toApiError(e)));
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [selected, active, load]);
  async function mutate(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      if (selected) await load(selected);
      await loadTopics();
    } catch (e) {
      setError(toApiError(e));
    } finally {
      setBusy(false);
    }
  }
  const readMemories=useCallback(async (at = 0,signal?:AbortSignal) => {
    if (!selected) return;
    const stamp=generation.current;
    const p = await apiGet<Page<Memory>>(
      `${base}/${selected}/memories?offset=${at}`,signal,{cache:'no-store'},
    );
    if(stamp!==generation.current||signal?.aborted)return;
    setMemories((prev) => (at ? [...prev, ...p.items] : p.items));
    setMemoryNext(p.nextOffset);
  },[selected]);
  useEffect(()=>{
    if(!showContext||!selected)return;
    let controller:AbortController;
    const refreshMemories=()=>{
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      setMemories([]);setEditing(null);setMemoryNext(null);setMemoryLoading(true);
      void readMemories(0,signal).catch(e=>{if(!signal.aborted&&!isAbort(e))setError(toApiError(e));})
        .finally(()=>{if(!signal.aborted)setMemoryLoading(false);});
    };
    refreshMemories();
    window.addEventListener('focus',refreshMemories);
    return()=>{controller.abort();window.removeEventListener('focus',refreshMemories);};
  },[showContext,selected,readMemories]);
  const pendingStatus = pending && <div className="research-task-status" role="status">
    <strong>{['running','admitted'].includes(pending.status)?'正在运行':pending.status==='paused'?'已暂停':'未完成'}</strong>
    ：{pending.question}
    {pending.error&&<p>{pending.error}</p>}
    {['paused','failed','running'].includes(pending.status)&&<button type="button" disabled={busy||!consent}
      onClick={()=>void mutate(()=>apiPost(`/api/v1/research-runs/${pending.id}/resume`,{
        revision:pending.revision,consentConfirmed:true,
      }))}>继续任务</button>}
    <button type="button" disabled={busy}
      onClick={()=>void mutate(()=>apiPost(`/api/v1/research-runs/${pending.id}/cancel`,{}))}>取消任务</button>
  </div>;

  const renderMemory=(m:Memory)=>{
    const text=m.kind==='summary'?summaryText(m.body.text):m.body.text;
    return <li className="research-memory-item" key={m.id}>
      <div className="research-memory-row">
        <label className="research-memory-option">
          <input type="checkbox" aria-label={'后续分析参考：'+(m.kind==='summary'?'自动摘要':text)}
            checked={!m.disabled&&m.valid!==false} disabled={busy||m.valid===false}
            onChange={e=>{const disabled=!e.target.checked;void mutate(async()=>{
              await apiPatch(base+'/'+selected+'/memories/'+m.id,{revision:m.revision,disabled});
              await readMemories();
            });}}/>
          <span>
            <span className="research-memory-meta">{memoryLabels[m.kind]??'研究信息'}{m.level!=='user_confirmed'&&<span className="dim">待核实</span>}{m.disabled>0&&<span className="dim">未启用</span>}</span>
            <span className="research-memory-text">{text}</span>
            {m.body.conditions?.length?<span className="research-memory-conditions">适用条件：{m.body.conditions.join('；')}</span>:null}
            {m.valid===false&&<span className="research-memory-conditions">来源已变化或不可访问，暂不参与分析。</span>}
          </span>
        </label>
        <ActionMenu compact ariaLabel={'记忆操作：'+(memoryLabels[m.kind]??'研究信息')} items={[
          m.kind==='summary'?{label:'重新整理摘要',disabled:busy,onSelect:()=>void mutate(async()=>{await apiPost(base+'/'+selected+'/compact',{});await readMemories();})}:{label:'修改说明',disabled:busy||m.valid===false,onSelect:()=>setEditing({id:m.id,revision:m.revision,text:m.body.text,conditions:(m.body.conditions??[]).join('\n')})},
          {label:'查看来源与版本',onSelect:()=>setDetailMemory(detailMemory===m.id?null:m.id)},
        ]}/>
      </div>
      {editing?.id===m.id&&<form className="research-memory-editor" onSubmit={e=>{e.preventDefault();void mutate(async()=>{
        const originalConditions = (m.body.conditions ?? []).join('\n');
        await apiPatch(base+'/'+selected+'/memories/'+m.id,{
          revision:editing.revision,text:editing.text,
          ...(editing.conditions === originalConditions ? {} : {conditions: editing.conditions.split('\n').map(line=>line.trim()).filter(Boolean)}),
        });
        setEditing(null);await readMemories();
      });}}>
        <textarea aria-label="修正记忆" value={editing.text} maxLength={8000} onChange={e=>setEditing({...editing,text:e.target.value})}/>
        <label>适用条件（每行一条）
          <textarea value={editing.conditions} onChange={e=>setEditing({...editing,conditions:e.target.value})}/>
        </label>
        <Button type="submit" variant="primary" disabled={busy||!editing.text.trim()}>保存修改</Button>
        <Button onClick={()=>setEditing(null)}>取消</Button>
      </form>}
      {detailMemory===m.id&&<div className="research-memory-details">
        <p className="dim">第 {m.revision} 版 · {m.level==='user_confirmed'?'本人确认':'待核实，尚未确认为事实'}</p>
        {m.dependencies.length===0?<p className="dim">本人输入或尚未关联来源。</p>:<div aria-label="记忆来源">{m.dependencies.map((locator,index)=><Button key={JSON.stringify(locator)} onClick={()=>{if(onOpenEvidence({version:1,locator}))setShowContext(false);}}>来源 {index+1} · 第 {locator.sourceVersion} 版</Button>)}</div>}
      </div>}
    </li>;
  };
  const selector = <div className="research-topic-selector">
        <label>
          课题{" "}
          <span className="research-topic-select"><select
            aria-label="科研主题"
            value={selected ?? ""}
            onChange={(e) => {
              if(e.target.value==='action:new'){setError(null);setCreating(true);return;}
              if(e.target.value==='action:more'){void loadTopics(topicNext!);return;}
              setNotice('');setShowContext(false);onSelect(e.target.value || null);
            }}
          >
            <option value="">未归属课题</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
            {topicNext !== null&&<option value="action:more">加载更多课题…</option>}
            <option value="action:new">＋ 新建研究课题…</option>
          </select><span className="research-topic-chevron"><UiIcon name="down" size={20}/></span></span>
        </label>
        <span className="research-private" title="课题和科研记忆仅本人可见" aria-label="私人会话"><svg aria-hidden="true" width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="4" y="8" width="12" height="9" rx="2"/><path d="M6.5 8V5a3.5 3.5 0 0 1 7 0v3"/></svg></span>
        {selected&&<button type="button" className="link-btn" aria-label="课题上下文" onClick={()=>{setError(null);setShowContext(true);}}>课题上下文</button>}
      </div>;
  return <>
      {toolbarHost?createPortal(selector,toolbarHost):selector}
      {notice&&<p className="research-topic-notice" role="status">{notice}</p>}
      {error&&!creating&&!showContext&&<ErrorNotice error={error}/>}
      {!showContext&&pendingStatus}
      {otherActive&&selected&&<p className="dim">本课题的其他会话有未结束任务。 <Link to={'/workbench?mode=deep&topic='+encodeURIComponent(selected)+'&run='+encodeURIComponent(otherActive)}>打开该会话</Link></p>}
      <Modal open={creating} title="新建研究课题" onClose={()=>setCreating(false)}>
        <form className="research-topic-create"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            void mutate(async () => {
              const t = await apiPost<Topic>(base, { title: title.trim() });
              setTitle("");
              await loadTopics();
              onSelect(t.id);
              setCreating(false);
            });
          }}
        >
          <label className="field">课题名称<input
            aria-label="课题名称"
            placeholder="例如：遥感地块提取"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          /></label>
          <button disabled={busy || !title.trim()}>新建课题</button>
          {error&&<ErrorNotice error={error}/>}
        </form>
      </Modal>
      {selected&&historyHost&&createPortal(<>          <section className="current-conversation-history">
            {preview&&historyActions?<><button className="btn" onClick={()=>setPreview(null)}>返回当前会话</button>
              <HistoryBody detail={{kind:'research',question:preview.question,status:preview.status,response:preview.response}} {...historyActions}/></>:<>
            <p className="dim">{historyThread==='legacy'?'课题旧记录':'当前会话'} · {runs.length} 条已加载记录</p>{runs.length===0&&<p>这次会话还没有提问。</p>}
            <ol>
              {runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    disabled={!r.response}
                    onClick={() => {if(r.response){if(pending&&historyActions)setPreview(r);else{onResult(r.response);setShowContext(false);onHistorySelected?.();}}}}
                  >
                    {r.question}
                  </button>
                  <span className="dim">
                    {" "}
                    ·{" "}
                    {r.status === "completed"
                      ? r.response ? "已完成" : "来源已变化，回答已隐藏"
                      : r.status === "cancelled"
                        ? "已取消"
                        : r.status === "paused"
                          ? "已暂停"
                          : r.status === "failed" ? "未完成" : "处理中"}
                  </span>
                </li>
              ))}
            </ol>
            {historyNext !== null && (
              <button
                type="button"
                onClick={() =>
                  void load(selected, historyNext).catch((e) =>
                    setError(toApiError(e)),
                  )
                }
              >
                加载更早的历史
              </button>
            )}
          </>}</section></>,historyHost)}

      {selected&&<Modal open={showContext} title="课题上下文" onClose={()=>setShowContext(false)}
        footer={<Button onClick={()=>setShowContext(false)}>完成</Button>}>
        <div className="research-memory">
          <p className="research-context-description">勾选后，后续分析可以参考这些信息；不表示内容已核实。仅本人可见。</p>
          {error&&<ErrorNotice error={error}/>}
          <div className="research-memory-heading"><h3>参考信息</h3>
            <ActionMenu label="更多" ariaLabel="课题记忆更多操作" items={[
              {label:'重新整理摘要',disabled:busy||memoryLoading,onSelect:()=>void mutate(async()=>{await apiPost(base+'/'+selected+'/compact',{});await readMemories();})},
            ]}/>
          </div>
          {memoryLoading&&<p className="dim" role="status">正在读取课题信息…</p>}
          {!memoryLoading&&!memories.length&&<p className="dim">还没有课题信息，可以补充需要持续遵守的要求。</p>}
          <ul>{memories.filter(m=>m.kind!=='summary').map(renderMemory)}</ul>
          {memories.some(m=>m.kind==='summary')&&<details className="research-memory-summaries">
            <summary>自动摘要（{memories.filter(m=>m.kind==='summary').length}）</summary>
            <ul>{memories.filter(m=>m.kind==='summary').map(renderMemory)}</ul>
          </details>}
          {memoryNext!==null&&<Button disabled={memoryLoading} onClick={()=>void readMemories(memoryNext).catch(e=>setError(toApiError(e)))}>加载更多信息</Button>}
          <details className="research-memory-add">
            <summary>补充研究要求</summary>
            <form onSubmit={e=>{e.preventDefault();void mutate(async()=>{
              await apiPost(base+'/'+selected+'/memories',{kind:'constraint',text:draft,confirmed:true});
              setDraft('');await readMemories();
            });}}>
              <label className="field">后续分析需要遵守什么？
                <textarea value={draft} onChange={e=>setDraft(e.target.value)} maxLength={8000} placeholder="例如：只比较近五年的实验结果，并注明适用条件。"/>
              </label>
              <Button type="submit" variant="primary" disabled={busy||!draft.trim()}>保存要求</Button>
            </form>
          </details>
          <p className="research-memory-retention">取消勾选后不再参考，历史记录仍保留。</p>
        </div>
      </Modal>}
    </>;
}
