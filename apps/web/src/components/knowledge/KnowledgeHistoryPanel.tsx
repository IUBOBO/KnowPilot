import {useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import type {AskRecordSource, AskResponse, ChatHistoryResponse, Citation} from '@knowpilot/shared';
import {EvidenceViewer} from '../evidence/EvidenceViewer.tsx';
import {answerEvidenceSources, type EvidenceReaderSources} from '../evidence/evidence-reader.ts';
import {
  formatTime, HistoryArchive, HistoryBody, HistoryPager, HistoryTurnActions, stateLabel, useHistoryPage, type HistorySourceActions,
} from '../../pages/ask/ChatHistorySidebar.tsx';
import {historyUrl, type HistoryDetail} from '../../pages/ask/history-data.ts';
import {sourceHref} from '../../pages/ask/AnswerSources.tsx';
import type {ReaderSelection} from './SourceReader.tsx';

type PanelProps = {
  view: 'current' | 'history';
  threadId?: string | undefined;
  turnId?: string | undefined;
  refresh?: unknown;
  initialId?: string | null | undefined;
  initialQuery?: string | undefined;
  busy: boolean;
  onOpenSource: (selection: ReaderSelection) => void;
  onResumeTurn?: ((turnId: string) => void) | undefined;
};

function CurrentQuickHistory({threadId, turnId, refresh, busy, onResumeTurn, ...actions}:
  Omit<PanelProps,'view'|'initialId'> & HistorySourceActions) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const page = useHistoryPage<ChatHistoryResponse>(
    !selected && threadId ? historyUrl(30, offset, 'thread:' + threadId) : null, refresh,
  );
  const detail = useHistoryPage<HistoryDetail>(selected ? '/api/v2/chat/history/' + encodeURIComponent(selected) : null, retry);
  if (selected) return <section className="history-side" aria-label="当前会话记录">
    <button type="button" className="link-btn history-side-back" onClick={() => setSelected(null)}>← 返回当前会话</button>
    {detail?.error ? <p role="alert">{detail.error} <button className="link-btn" onClick={() => setRetry(n=>n+1)}>重试</button></p>
      : detail?.data ? <>
        <HistoryBody detail={detail.data} {...actions}/>
        <HistoryTurnActions key={selected} id={selected} detail={detail.data} busy={busy} onSelect={setSelected}
          onDeleted={()=>{setSelected(null);setOffset(0);}}/>
        {detail.data.turnId && (!detail.data.status||detail.data.status==='completed') && !busy && (onResumeTurn
          ? <button className="btn" onClick={() => onResumeTurn(detail.data!.turnId!)}>回到此会话继续提问</button>
          : <Link className="btn" to={'/workbench?turn=' + encodeURIComponent(detail.data.turnId)}>回到此会话继续提问</Link>)}
      </> : <p className="dim" role="status">正在读取记录…</p>}
  </section>;
  return <section className="history-side-list quick-current-history" aria-label="当前会话轮次">
    {page?.error && <p role="alert">{page.error}</p>}
    {threadId && !page && <p className="dim" role="status">正在读取会话…</p>}
    {(!threadId || page?.data?.items.length === 0) && <p className="dim">这次会话还没有提问。</p>}
    {page?.data?.items.map(item => <button type="button" key={item.id} className="history-side-item"
      aria-current={item.originalId === turnId ? 'true' : undefined} onClick={() => setSelected(item.id)}>
      <strong>{item.question}</strong><small>{stateLabel(item.status)} · {formatTime(item.createdAt)}</small>
    </button>)}
    <HistoryPager offset={offset} hasMore={page?.data?.hasMore ?? false} onChange={setOffset}/>
  </section>;
}

export function KnowledgeHistoryPanel(props: PanelProps) {
  return <HistoryContent key={JSON.stringify([props.view, props.threadId, props.initialId, props.initialQuery])} {...props}/>;
}

function HistoryContent({view, initialId, initialQuery, threadId, turnId, refresh, busy, onOpenSource, onResumeTurn}: PanelProps) {
  const [legacy, setLegacy] = useState<{sources: EvidenceReaderSources; index: number; key: number} | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const navigate = useNavigate();
  function showLegacy(sources: EvidenceReaderSources, index: number) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLegacy({sources, index, key: performance.now()});
  }
  function openCitation(response: AskResponse, citation: Citation) {
    if (citation.sourceType === 'knowledge') {
      onOpenSource({sourceId:citation.source.sourceId, reference:citation.source, excerpt:citation.quote ?? citation.excerpt,
        history:true, searchQuery:response.question, citation:{runId:response.runId,citationId:citation.id},
        ...(citation.evidenceReference ? {evidenceReference:citation.evidenceReference} : {})});
      return;
    }
    const sources = answerEvidenceSources(response.runId, response.answer.citations, sourceHref);
    const index = sources.findIndex(source => source.request.citation?.citationId === citation.id);
    if (index !== -1) showLegacy(sources, index);
    else {
      const href = sourceHref(citation);
      if (href) void navigate(href);
    }
  }
  function openLegacy(source: AskRecordSource, runId: string) {
    if (source.type !== 'document' || !source.documentId) return false;
    showLegacy([{title:source.title,request:{version:1,locator:{kind:'document',documentId:source.documentId,
      chunkId:source.id,sourceVersion:source.sourceVersion??''},
      ...(source.citationId ? {citation:{runId,citationId:source.citationId}} : {})}}],0);
    return true;
  }
  function close() {
    setLegacy(null);
    requestAnimationFrame(() => trigger.current?.focus({preventScroll:true}));
  }
  const source = legacy?.sources[legacy.index];
  const actions = {onOpenSource, onOpenCitation:openCitation, onOpenLegacy:openLegacy};
  return <>
    <div hidden={!!source}>
      {view === 'current' ? <CurrentQuickHistory key={turnId} threadId={threadId} turnId={turnId} refresh={refresh ?? turnId}
        busy={busy} onResumeTurn={onResumeTurn} {...actions}/> :
        <HistoryArchive busy={busy} initialId={initialId} initialQuery={initialQuery} onResumeTurn={onResumeTurn} {...actions}/>}
    </div>
    {legacy && source && <>
      <button type="button" className="link-btn" onClick={close}>← 返回对话</button>
      <EvidenceViewer inline reader={{...legacy,source,trigger,onClose:close,onSelect:index=>setLegacy({...legacy,index,key:performance.now()})}}/>
    </>}
  </>;
}
