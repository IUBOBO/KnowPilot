import {IconButton} from '../ui/controls.tsx';
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import {
  MATERIAL_LABELS, RECORD_TYPE_LABELS, formatSectionPath,
  type EvidenceOpenRequest, type OpenEvidence,
} from '@knowpilot/shared';
import { Link } from 'react-router-dom';
import { fmtDateTime } from '../../format.ts';
import { Modal } from '../Modal.tsx';
import { loadEvidence, resolveEvidenceSource, supportsEvidence, type EvidenceReaderSources, type LoadedEvidence } from './evidence-reader.ts';
import { PdfPreview, type PdfView } from './PdfPreview.tsx';
import { useReaderDock } from './use-reader-dock.ts';
import './evidence-viewer.css';
import {DocumentContext} from './DocumentContext.tsx';
import {apiDownload,apiGet} from '../../api.ts';
import {SourceReader, type ReaderSelection} from '../knowledge/SourceReader.tsx';
import {hasInlineOriginal, TextOriginal} from '../knowledge/OriginalDocument.tsx';

const readerTitle = '原文阅读';
function sourceGroup(source: Reader['source']){const l=source.request.locator;return l.kind==='knowledge'?'knowledge:'+l.source.workspaceId+':'+l.source.sourceId+':'+l.source.revision+':'+l.source.contentHash:l.kind==='document'?'document:'+l.documentId+':'+l.sourceVersion:'record:'+l.recordType+':'+l.recordId+':'+l.sourceVersion;}
const initialPdfView: PdfView = { page: null, zoom: 100 };

export function openEvidenceLink(event: MouseEvent<HTMLAnchorElement>, open: () => boolean) {
  if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      !event.defaultPrevented && open()) event.preventDefault();
}

interface Selection {
  request: EvidenceOpenRequest;
  scope: string;
  serial: number;
}

/** The caller changes scope when a different answer or search result set becomes active. */
export function useEvidenceViewer(sources: EvidenceReaderSources, scope: string) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const serial = useRef(0);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => setSelection(null), [scope]);
  const active = selection?.scope === scope ? resolveEvidenceSource(sources, selection.request) : undefined;
  function openFrom(request: EvidenceOpenRequest, sourceControl = document.activeElement) {
    const source = resolveEvidenceSource(sources, request);
    if (source === undefined) return false;
    trigger.current = sourceControl instanceof HTMLElement ? sourceControl : null;
    setSelection({ request: source.request, scope, serial: ++serial.current });
    return true;
  }
  const onOpenEvidence: OpenEvidence = (request) => openFrom(request);
  return {
    onOpenEvidence,
    openFrom,
    reader: active === undefined || selection === null ? null : {
      key: selection.serial,
      source: active,
      sources,
      trigger,
      onSelect: (index: number) => {
        const next = sources[index];
        if (next !== undefined && resolveEvidenceSource(sources, next.request) !== undefined) {
          setSelection({ request: next.request, scope, serial: ++serial.current });
        }
      },
      onClose: () => {
        setSelection(null);
        trigger.current?.focus({ preventScroll: true });
      },
    },
  };
}

type Reader = NonNullable<ReturnType<typeof useEvidenceViewer>['reader']>;

function VersionNote({ version }: { version: 'matched' | 'changed' | 'unknown' }) {
  if (version === 'matched') return null;
  return <p className="evidence-reader-note" role="status">
    {version === 'changed' ? '来源版本已变化，以下为当前可读取内容。' : '无法核对来源版本，以下为当前可读取内容。'}
  </p>;
}

interface DocumentPreview {
  view: PdfView | null;
  onViewChange: (view: PdfView | null) => void;
}

function searchPdfQuote(chunkText: string, excerpt: string): string | null {
  const text = chunkText.replace(/\s+/gu, ' ');
  const display = excerpt.replace(/\s+/gu, ' ').trim();
  const target = text.includes(display) ? display : display.replace(/^…|…$/gu, '').trim();
  if (target === '') return null;
  const start = text.indexOf(target);
  if (start < 0 || text.indexOf(target, start + 1) !== -1) return null;

  // The search fallback can clip a word without an ellipsis.
  const wordStart = /^[\p{Script=Latin}\p{Number}\p{Mark}]+/u;
  const wordEnd = /[\p{Script=Latin}\p{Number}\p{Mark}]+$/u;
  const end = start + target.length;
  const leading = wordStart.test(target) ? text.slice(0, start).match(wordEnd)?.[0] ?? '' : '';
  const trailing = wordEnd.test(target) ? text.slice(end).match(wordStart)?.[0] ?? '' : '';
  return leading + target + trailing;
}

function documentPdfQuote(evidence: Extract<LoadedEvidence, { kind: 'document' }>, source: Reader['source']) {
  const { context: { chunk }, highlight } = evidence;
  if (source.quote === undefined) return chunk.text;
  if (source.request.citation === undefined) return searchPdfQuote(chunk.text, source.quote);
  return highlight === null ? null : chunk.text.slice(...highlight);
}

function EvidenceDownload({url,name,label}:{url:string;name:string;label:string}){
 const [error,setError]=useState('');
 return <><button className="link-btn" onClick={()=>{setError('');void apiDownload(url,name).catch(e=>setError(e.message));}}>{label}</button>{error&&<p role="alert">{error}</p>}</>;
}

function KnowledgeContent({ evidence, quote,request,hideTitle=false,inline=false }: { evidence: Extract<LoadedEvidence, {kind: 'knowledge'}>; quote?: string;request:EvidenceOpenRequest;hideTitle?:boolean;inline?:boolean }) {
  const [selection, setSelection] = useState<ReaderSelection>(() => ({ sourceId: evidence.source.sourceId,
    ...(inline && evidence.source.kind==='document' && hasInlineOriginal(String(evidence.metadata.fileName ?? evidence.title)) ? { view: 'original' as const } : {}),
    reference: evidence.source, ...(quote ? { excerpt: quote } : {}),...(request.evidenceReference?{evidenceReference:request.evidenceReference,history:request.evidenceReference.historical}:{}),...(request.citation?{citation:request.citation}:{}) }));
  return <SourceReader selection={selection} docked embedded contentOnly hideTitle={hideTitle} onClose={() => {}} onOpen={setSelection}/>;
}

function EvidenceContent({ evidence, readerSource, preview, hideTitle=false, inline=false }: {
  inline?: boolean;
  hideTitle?:boolean;
  evidence: LoadedEvidence;
  readerSource: Reader['source'];
  preview: DocumentPreview;
}) {
  if (evidence.kind === 'unavailable') return <p role="status">此证据不可读取，可能已失效或当前账号无权查看。</p>;
  if (evidence.kind === 'knowledge') return <KnowledgeContent evidence={evidence} hideTitle={hideTitle} inline={inline} request={readerSource.request} {...(readerSource.quote ? { quote: readerSource.quote } : {})}/>;
  if (evidence.kind === 'record') {
    const { hit, version } = evidence;
    const { recordHref } = readerSource;
    return <>
      <h3>{hit.recordTitle}</h3>
      <p className="dim">{RECORD_TYPE_LABELS[hit.recordType]} · 最近读取 {fmtDateTime(hit.queryTime)}</p>
      {hit.recordType === 'M-JOURNAL'
        ? <p className="evidence-reader-note" role="status">显示该期现有分区记录。所引期间可核对，旧字段修订未保留。</p>
        : <VersionNote version={version} />}
      {hit.recordType === 'M-CODE' && <p className="dim">显示数据集登记信息。文件核对结果以数据集页面为准。</p>}
      <dl className="evidence-reader-fields">
        {hit.fields.map((field, i) => <div key={i}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}
      </dl>
      {recordHref !== undefined && <Link className="link-btn" to={recordHref}>查看完整记录</Link>}
    </>;
  }
  const { context, highlight, version } = evidence;
  const { document: source, chunk } = context;
  const fileUrl = readerSource.sourcePath === undefined ? `/api/v1/documents/${encodeURIComponent(source.id)}/file`
    : readerSource.sourcePath + '/file';
  const noteArchive = readerSource.sourcePath !== undefined && context.archivedIndexVersion !== undefined;
  const isPdf = source.fileName === null ? chunk.page !== null : /\.pdf$/iu.test(source.fileName);
  const pageLabel = chunk.page === null ? '无页码' : isPdf ? `PDF 物理页 ${chunk.page}` : `第 ${chunk.page} 页`;
  const canPreview = context.archivedIndexVersion === undefined && version === 'matched';
  const office = /\.(?:docx?|pptx?)$/iu.test(source.fileName ?? '');
  const textOriginal = /\.(?:md|markdown|txt)$/iu.test(source.fileName ?? '');
  const params = new URLSearchParams();
  if (inline && context.sourceVersion) params.set('indexVersion',context.sourceVersion);
  if (office) params.set('preview','pdf');
  const previewUrl = fileUrl + (params.size ? '?' + params : '');
  return <>
    <h3>{source.title}</h3>
    <p className="dim">{MATERIAL_LABELS[source.material]} · {pageLabel}
      {chunk.sectionPath.length > 0 && ` · ${formatSectionPath(chunk.sectionPath)}`}</p>
    {context.archivedIndexVersion !== undefined &&
      <p className="evidence-reader-note" role="status">索引 v{context.archivedIndexVersion} 的历史原文。仅显示当时保留的引用片段。</p>}
    <VersionNote version={version} />
    {inline && canPreview && textOriginal && <TextOriginal url={previewUrl}
      markdown={!/\.txt$/iu.test(source.fileName ?? '')} quote={readerSource.quote??null}/>}
    {(isPdf || (inline && office)) && (canPreview ? <>
      {!inline &&
      <button type="button" className="link-btn" aria-expanded={preview.view !== null} onClick={() =>
        preview.onViewChange(preview.view === null ? initialPdfView : null)}>
        {preview.view === null ? '打开 PDF 预览' : '关闭 PDF 预览'}
      </button>}
      {(inline || preview.view !== null) && <PdfPreview fileUrl={previewUrl} citedPage={chunk.page} quote={documentPdfQuote(evidence, readerSource)}
        documentKind={/\.pptx?$/iu.test(source.fileName ?? '') ? 'slides' : office ? 'word' : 'pdf'}
        view={preview.view ?? initialPdfView} onViewChange={preview.onViewChange} />}
    </> : <p className="dim">{noteArchive ? '此历史引用仅保留原文片段。'
      : '此引用无法核对当前 PDF 的页码。可查看保留片段或下载原件。'}</p>)}
    {highlight === null && <p className="dim">未能精确定位摘录，已显示授权原文片段。</p>}
    {inline && canPreview && (isPdf || office || textOriginal)
      ? <details><summary>引用上下文</summary><DocumentContext context={context} highlight={highlight}/></details>
      : <DocumentContext context={context} highlight={highlight}/>}
    {context.archivedIndexVersion===undefined&&readerSource.sourcePath===undefined&&<Link className="link-btn" to={'/library?read='+encodeURIComponent(source.id)} state={{sourceReading:{excerpt:readerSource.quote}}}>阅读当前全文</Link>}
    {!noteArchive && <EvidenceDownload url={fileUrl} name={source.fileName??source.title} label={context.archivedIndexVersion === undefined ? '下载原件' : '下载当前原件'}/>}
  </>;
}

type RenderDocument = (evidence: Extract<LoadedEvidence, { kind: 'document' }>) => ReactNode;

function EvidencePane({ source, renderDocument, preview, onResolved, hideTitle=false, inline=false }: {
  inline?: boolean;
  onResolved:(source:Reader['source'],evidence:LoadedEvidence)=>void;
  hideTitle?:boolean;
  source: Reader['source'];
  renderDocument?: RenderDocument;
  preview: DocumentPreview;
}) {
  const [loaded, setLoaded] = useState<{ source: Reader['source']; evidence: LoadedEvidence } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadEvidence(source, controller.signal).then((result) => {
      if (!controller.signal.aborted) {setLoaded({ source, evidence: result });onResolved(source,result);}
    });
    return () => controller.abort();
  }, [source,onResolved]);
  return loaded?.source === source
    ? ((loaded.evidence.kind === 'document' ? renderDocument?.(loaded.evidence) : null) ??
      <EvidenceContent evidence={loaded.evidence} readerSource={source} preview={preview} hideTitle={hideTitle} inline={inline} />)
    : <p role="status">正在读取证据…</p>;
}

function DesktopReader({
  titleId, close, onClose, onExpand, children,
}: {
  titleId: string;
  close: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onExpand: () => void;
  children: ReactNode;
}) {
  useEffect(() => { close.current?.focus({ preventScroll: true }); }, [close]);
  return <aside className="evidence-reader-dock card" aria-labelledby={titleId} onKeyDown={(event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  }}>
    <header className="evidence-reader-header">
      <h2 id={titleId}>{readerTitle}</h2>
      <div className="reader-window-actions"><IconButton icon="expand" label="全屏阅读" onClick={onExpand}/><IconButton icon="close" label="关闭阅读器" ref={close} onClick={onClose}/></div>
    </header>
    {children}
  </aside>;
}

export function EvidenceViewer({ reader, children, renderDocument, inline=false }: {
  reader: Reader | null;
  children?: ReactNode;
  renderDocument?: RenderDocument;
  inline?: boolean;
}) {
  const { docked, workspaceRef } = useReaderDock();
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [pdfView, setPdfView] = useState<{ key: number; view: PdfView } | null>(null);
  const [sourceNames,setSourceNames]=useState<Record<string,string|null>>({});
  const onResolved=useCallback((source:Reader['source'],evidence:LoadedEvidence)=>{const title=evidence.kind==='knowledge'?evidence.title:evidence.kind==='document'?evidence.context.document.title:evidence.kind==='record'?evidence.hit.recordTitle:null;setSourceNames(previous=>({...previous,[sourceGroup(source)]:title}));},[]);
  const sourceCatalog=reader?.sources;
  useEffect(()=>{
   if(!sourceCatalog){setSourceNames({});return;}
   const ctrl=new AbortController();
   // Names are permission-checked metadata; saved citation labels cannot replace a fresh source read.
   void apiGet<{sources:{id:string;workspaceId:string;revision:string|number;title:string}[]}>('/api/v2/sources?limit=500',ctrl.signal,{noAuthRedirect:true,cache:'no-store'}).then(data=>{if(ctrl.signal.aborted)return;setSourceNames(previous=>{const names={...previous};for(const source of sourceCatalog){const l=source.request.locator;if(l.kind!=='knowledge')continue;const current=data.sources.find(row=>row.id===l.source.sourceId&&row.workspaceId===l.source.workspaceId&&String(row.revision)===String(l.source.revision));const key=sourceGroup(source);if(current&&!(key in names))names[key]=current.title;}return names;});}).catch(()=>{});
   return()=>ctrl.abort();
  },[sourceCatalog]);
  const opened = reader !== null;
  useEffect(() => {
    if (!opened) {
      setExpanded(false);
      setPdfView(null);
    }
  }, [opened]);
  const dialog = opened && (!docked || expanded);

  function close() {
    setExpanded(false);
    reader?.onClose();
  }

  const related = reader?.sources.map((source, index) => ({ source, index }))
    .filter(({ source }) => supportsEvidence(source.request)) ?? [];
  const active = related.findIndex(({ source }) => source === reader?.source);
  const previous = related[active - 1];
  const next = related[active + 1];

  const content = reader === null ? null : <div className={expanded && docked ? 'evidence-reader-body evidence-reader-expanded' : 'evidence-reader-body'}>
    <nav className="evidence-reader-controls" aria-label="证据切换">
      <IconButton icon="left" label="上一条依据" disabled={previous===undefined} onClick={()=>{if(previous)reader.onSelect(previous.index);}}/>
      <select aria-label="选择资料与引用位置" value={active} onChange={event=>{const option=related[Number(event.currentTarget.value)];if(option)reader.onSelect(option.index);}}>
        {related.map(({source,index},position)=><option key={index} value={position}>{sourceNames[sourceGroup(source)]??('待读取资料 '+(position+1))}{source.locationLabel?' · '+source.locationLabel:''} ({position+1}/{related.length})</option>)}
      </select>
      <IconButton icon="right" label="下一条依据" disabled={next===undefined} onClick={()=>{if(next)reader.onSelect(next.index);}}/>
      {expanded&&docked&&<IconButton icon="expand" label="返回侧栏" onClick={()=>setExpanded(false)}/>}
    </nav>
    <section aria-label="当前依据内容"><EvidencePane key={reader.key} source={reader.source} onResolved={onResolved} inline={inline} hideTitle={!!sourceNames[sourceGroup(reader.source)]} preview={{
      view: pdfView === null ? null : pdfView.key === reader.key ? pdfView.view : initialPdfView,
      onViewChange: (view) => setPdfView(view === null ? null : { key: reader.key, view }),
    }} {...(renderDocument === undefined ? {} : { renderDocument })} /></section>
  </div>;

  if (inline) return <div className="evidence-reader-inline">{content}</div>;
  return <div ref={workspaceRef} className={'evidence-reader-workspace'+(reader !== null && docked ? ' has-evidence-reader' : '')}>
    <div className="evidence-reader-host">{children}</div>
    {reader !== null && docked && !dialog && <DesktopReader titleId={titleId} close={closeButton} onClose={close} onExpand={()=>setExpanded(true)}>
      {content}
    </DesktopReader>}
    {reader !== null && dialog && <Modal open title={readerTitle} className="evidence-reader-dialog" variant={docked ? 'dialog' : 'drawer'}
      returnFocusTo={reader.trigger} initialFocusTo={closeButton} onClose={close}
      footer={<button type="button" ref={closeButton} onClick={close}>关闭阅读器</button>}>
      {content}
    </Modal>}
  </div>;
}
