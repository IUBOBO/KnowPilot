import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {DocumentSpan} from '@knowpilot/shared';
import './pdf-preview.css';

export interface PdfView {
  page: number | null;
  zoom: number;
}

type PdfModule = typeof import('./pdf-document.ts');
type Ready = { pdf: PDFDocumentProxy; labels: string[] | null; module: PdfModule };
type PageResult = Awaited<ReturnType<PdfModule['renderPdfPage']>>;

// Inline readers scroll vertically in the sidebar and horizontally inside the PDF.
// Standalone readers can scroll both axes inside the PDF viewport.
function readingAnchor(canvas: HTMLCanvasElement) {
  const page = canvas.getBoundingClientRect();
  let vertical: HTMLElement | undefined;
  let horizontal: HTMLElement | undefined;
  let top = 0;
  let left = 0;
  for (let el = canvas.parentElement; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const root = el === document.scrollingElement;
    if (root || /^(auto|scroll)$/.test(style.overflowY)) {
      if (!root) top = Math.max(top, box.top + el.clientTop);
      if (el.scrollTop > 0) vertical ??= el;
    }
    if (root || /^(auto|scroll)$/.test(style.overflowX)) {
      if (!root) left = Math.max(left, box.left + el.clientLeft);
      if (el.scrollLeft > 0) horizontal ??= el;
    }
  }
  return { vertical, horizontal, top, left, x: (left - page.left) / page.width, y: (top - page.top) / page.height };
}

function resizeReadingSurface(canvas: HTMLCanvasElement, width: number, drag: ReturnType<typeof readingAnchor> | null) {
  const old = canvas.getBoundingClientRect();
  if (!canvas.style.width || !old.width || !old.height || Math.abs(old.width - width) < .01) return;
  const frame = readingAnchor(canvas);
  const {vertical, horizontal, x, y} = drag ?? frame;
  canvas.style.width = width + 'px';
  canvas.style.height = (width * old.height / old.width) + 'px';
  const next = canvas.getBoundingClientRect();
  if (horizontal && x > 0 && x < 1) horizontal.scrollLeft += next.left + x * next.width - frame.left;
  if (vertical && y > 0 && y < 1) vertical.scrollTop += next.top + y * next.height - frame.top;
}

function PdfPage({ ready, page, width, zoom, quote,regions=[] }: {
  ready: Ready;
  page: number;
  width: number;
  zoom: number;
  quote: string | null;
  regions?:readonly DocumentSpan[];
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [result, setResult] = useState<PageResult | 'error' | null>(null);
  const renderedWidth = useRef(0);
  const dragAnchor = useRef<ReturnType<typeof readingAnchor> | null>(null);
  useEffect(() => {
    const workspace = stage.current?.closest<HTMLElement>('.research-split');
    if (!workspace) return;
    let releaseFrame = 0;
    const fromDivider = (event: PointerEvent) => event.target instanceof Element && event.target.matches('.research-resizer');
    const start = (event: PointerEvent) => {
      if (event.button !== 0 || !fromDivider(event)) return;
      cancelAnimationFrame(releaseFrame);
      const surface = canvas.current;
      dragAnchor.current = surface?.style.width ? readingAnchor(surface) : null;
    };
    const end = (event: PointerEvent) => {
      if (!fromDivider(event)) return;
      // The final pointer move can be delivered before the last ResizeObserver notification.
      releaseFrame = requestAnimationFrame(() => {
        releaseFrame = requestAnimationFrame(() => { dragAnchor.current = null; });
      });
    };
    workspace.addEventListener('pointerdown', start);
    workspace.addEventListener('lostpointercapture', end);
    return () => {
      workspace.removeEventListener('pointerdown', start);
      workspace.removeEventListener('lostpointercapture', end);
      cancelAnimationFrame(releaseFrame);
      dragAnchor.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (canvas.current) resizeReadingSurface(canvas.current, width * zoom / 100, dragAnchor.current);
  }, [width, zoom]);
  useEffect(() => {
    const surface = canvas.current;
    const container = stage.current;
    if (surface === null || container === null) return;
    const controller = new AbortController();
    const draw = async () => {
      try {
        const value = await ready.module.renderPdfPage({
          pdf: ready.pdf, page, width, zoom, quote, canvas: surface, stage: container, signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          renderedWidth.current = width * zoom / 100;
          setResult(value);
        }
      } catch {
        if (!controller.signal.aborted) setResult('error');
      }
    };
    // Scale the existing bitmap during continuous dragging, then repaint sharply.
    const timer = renderedWidth.current ? window.setTimeout(draw, 90) : undefined;
    if (timer === undefined) void draw();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [ready, page, width, zoom, quote]);

  const highlightScale = renderedWidth.current ? width * zoom / (100 * renderedWidth.current) : 1;
  const regionRects = result && result !== 'error' && !result.rects.length
    ? regions.flatMap(({pageIndex, box}) => pageIndex !== page - 1 || !box ? [] : [{
        left: box[0] * 100 + '%', top: box[1] * 100 + '%',
        width: (box[2] - box[0]) * 100 + '%', height: (box[3] - box[1]) * 100 + '%',
      }]) : [];
  return <>
    {regionRects.length>0&&<p className="pdf-preview-label dim" role="status">已定位原文区域。此处为段落或扫描区域，不代表逐字识别已经核实。</p>}
    {result === null && <p role="status">正在绘制 PDF 第 {page} 页…</p>}
    {result === 'error' && <p role="status">无法绘制此页，可核对原文片段或下载原件。</p>}
    {result !== 'error' && result?.message && <p role="status" className="pdf-preview-label dim">{result.message}</p>}
    <div ref={stage} className="pdf-preview-page" aria-hidden={result === null || result === 'error'} hidden={result === 'error'} style={result === null ? { visibility: 'hidden' } : undefined}>
      <canvas ref={canvas} role="img" aria-label={`PDF 第 ${page} 页`} />
      {result !== 'error' && result?.rects.map((rect, index) => <span key={index}
        aria-hidden="true" data-pdf-highlight="" style={{
          left:rect.left * highlightScale, top:rect.top * highlightScale,
          width:rect.width * highlightScale, height:rect.height * highlightScale,
        }} />)}
      {regionRects.map((rect,index)=><span key={'region-'+index} aria-hidden="true" data-pdf-region="" style={rect}/>)}
    </div>
  </>;
}

export function PdfPreview({ fileUrl, citedPage, quote, view, onViewChange, regions=[], onMissingOriginal, onRetry, documentKind='pdf' }: {
  fileUrl: string;
  citedPage: number | null;
  quote: string | null;
  view: PdfView;
  onViewChange: (view: PdfView) => void;
  regions?:readonly DocumentSpan[];
  onMissingOriginal?: () => void;
  onRetry?: () => void;
  documentKind?: 'pdf' | 'word' | 'slides';
}) {
  const [loaded, setLoaded] = useState<Ready | string | null>(null);
  const [width, setWidth] = useState(0);
  const [editedPage, setEditedPage] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void import('./pdf-document.ts').then(async (module) => {
      if (signal.aborted) return;
      try {
        const pdf = await module.openPdf(fileUrl, signal);
        const labels = await pdf.getPageLabels().catch(() => null);
        if (!signal.aborted) setLoaded({ module, pdf, labels });
      } catch (error) {
        if (!signal.aborted) {
          if (error instanceof module.OriginalUnavailable) onMissingOriginal?.();
          setLoaded(module.pdfPreviewErrorMessage(error));
        }
      }
    }, () => {
      if (!signal.aborted) setLoaded('PDF 阅读器未能加载，可核对原文片段或下载原件。');
    });
    return () => controller.abort();
  }, [fileUrl, onMissingOriginal]);
  useEffect(() => {
    const element = scroll.current;
    if (element === null || loaded === null || typeof loaded === 'string') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [loaded]);

  if (loaded === null) return <p role="status">{documentKind==='pdf' ? '正在读取 PDF 原件…' : '正在准备分页预览…'}</p>;
  if (typeof loaded === 'string') return <p role="status" className="evidence-reader-note">{loaded}
    {onRetry && <button type="button" className="link-btn" onClick={onRetry}>重试预览</button>}</p>;

  const { pdf, module, labels } = loaded;
  const target = module.citationPage(citedPage, pdf.numPages);
  const page = module.citationPage(view.page, pdf.numPages) ?? target ?? 1;
  const label = labels?.[page - 1];
  const selectPage = (selected: number) => {
    setEditedPage(null);
    onViewChange({ ...view, page: selected });
    scroll.current?.scrollTo(0, 0);
  };
  return <section aria-label={documentKind==='pdf'?'PDF 原件预览':documentKind==='slides'?'幻灯片预览':'Word 分页预览'}>
    <div className="pdf-preview-controls">
      <button className="link-btn" type="button" aria-disabled={page <= 1} onClick={() => {
        if (page > 1) selectPage(page - 1);
      }}>上一页</button>
      <button className="link-btn" type="button" aria-disabled={page >= pdf.numPages} onClick={() => {
        if (page < pdf.numPages) selectPage(page + 1);
      }}>下一页</button>
      <form onSubmit={(event) => {
        event.preventDefault();
        const value = Number(new FormData(event.currentTarget).get('page'));
        if (module.citationPage(value, pdf.numPages) !== null) selectPage(value);
      }}>
        <input name="page" type="number" required aria-label="跳转到 PDF 物理页"
          value={editedPage ?? page} min={1} max={pdf.numPages} onChange={(event) => setEditedPage(event.currentTarget.value)} />
        <button type="submit" className="link-btn">跳转</button>
      </form>
      <div className="pdf-preview-zoom">
        <button type="button" className="link-btn" aria-disabled={view.zoom <= 50} onClick={() => {
          if (view.zoom > 50) onViewChange({ ...view, zoom: view.zoom - 25 });
        }}>缩小</button>
        <span aria-label="PDF 缩放比例">{view.zoom}%</span>
        <button type="button" className="link-btn" aria-disabled={view.zoom >= 300} onClick={() => {
          if (view.zoom < 300) onViewChange({ ...view, zoom: view.zoom + 25 });
        }}>放大</button>
      </div>
    </div>
    <p className="pdf-preview-label dim" role="status">
      {documentKind==='pdf'?'PDF 物理页':documentKind==='slides'?'幻灯片':'预览页'} {page} / {pdf.numPages}
      {label && label !== String(page) && ` · 印刷页标签 ${label.slice(0, 80)}`}
    </p>
    {target === null && (citedPage!==null || quote!==null) && <p className="evidence-reader-note" role="status">
      {citedPage === null ? '此引用缺少 PDF 物理页码，可手动翻页并核对原文片段。'
        : `引用的 PDF 物理页 ${citedPage} 超出当前原件页数，已保留原文片段。`}
    </p>}
    {target !== null && page === target && quote === null &&
      <p className="pdf-preview-label dim" role="status">当前摘录无法校验，已定位到引用页并保留原文片段。</p>}
    <div className="pdf-preview-scroll" ref={scroll} tabIndex={0} aria-label="PDF 页面滚动区">
      {width > 0 && <PdfPage key={page} ready={loaded} page={page} width={width}
        zoom={view.zoom} quote={page === target ? quote : null} regions={regions} />}
    </div>
  </section>;
}
