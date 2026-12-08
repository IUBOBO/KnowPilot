import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { DocumentSpan } from '@knowpilot/shared';
import { apiDownload, apiGet, isAbort } from '../../api.ts';
import { workspaceHeaders, workspaceSignal } from '../../workspace-selection.ts';
import { PdfPreview, type PdfView } from '../evidence/PdfPreview.tsx';
import { SourceFullText } from './SourceFullText.tsx';

const SourceMarkdown = lazy(() => import('./SourceMarkdown.tsx'));
const office = /\.(?:docx?|pptx?)$/iu;
type Original = { sourceId: string; revision: number; fileName: string };
export function hasInlineOriginal(fileName: string) {
  return /\.(?:pdf|md|markdown|txt)$/iu.test(fileName) || office.test(fileName);
}

export function TextOriginal({ url, markdown, quote, onMissing, onRetry }: {
  url: string; markdown: boolean; quote: string | null; onMissing?: () => void; onRetry?: () => void;
}) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const [raw, setRaw] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const signal = workspaceSignal(controller.signal);
    async function load() {
      const response = await fetch(url, {
        credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
        headers: workspaceHeaders(url), cache: 'no-store', signal,
      });
      if (onMissing && (response.status === 404 || response.status === 410)) { onMissing(); return; }
      if (!response.ok) throw new Error('原件不可读取，请核对当前访问权限。');
      const bytes = await response.arrayBuffer();
      // Preserve BOM-marked UTF-16 and UTF-8 Markdown without rewriting the source.
      const bom = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
      const encoding = bom[0] === 255 && bom[1] === 254 ? 'utf-16le' :
        bom[0] === 254 && bom[1] === 255 ? 'utf-16be' : 'utf-8';
      if (!signal.aborted) setText(new TextDecoder(encoding).decode(bytes));
    }
    void load().catch(e => { if (!signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [url, onMissing]);

  if (error) return <p role="alert">{error}{onRetry && <button type="button" className="link-btn" onClick={onRetry}>重试预览</button>}</p>;
  if (text === undefined) return <p role="status">正在读取原文…</p>;
  return <div>
    {markdown && <button type="button" className="link-btn" aria-pressed={raw}
      onClick={() => setRaw(value => !value)}>{raw ? '排版阅读' : '查看源文本'}</button>}
    {markdown && !raw
      ? <Suspense fallback={<p role="status">正在排版…</p>}><SourceMarkdown text={text} quote={quote ?? undefined}/></Suspense>
      : <SourceFullText text={text} quote={quote ?? undefined}/>}
  </div>;
}

export function OriginalDocument({ sourceId, revision, fileName, page, quote, regions = [] }: Original & {
  page: number | null; quote: string | null; regions?: readonly DocumentSpan[] | undefined;
}) {
  const base = '/api/v2/sources/' + encodeURIComponent(sourceId);
  const suffix = '?revision=' + revision;
  const original = base + '/original' + suffix;
  const [view, setView] = useState<PdfView>({ page: null, zoom: 100 });
  const [missing, setMissing] = useState(false);
  const [body, setBody] = useState<string>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const onMissing = useCallback(() => setMissing(true), []);
  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    void apiGet<{ source: { revision: number; body: string } }>(base + suffix, controller.signal)
      .then(({ source }) => {
        if (!controller.signal.aborted && source.revision === revision) setBody(source.body);
      }).catch(e => { if (!isAbort(e)) setError('当前账号无法读取此版本。'); });
    return () => controller.abort();
  }, [missing, base, suffix, revision]);

  const isOffice = office.test(fileName);
  const isText = /\.(?:md|markdown|txt)$/iu.test(fileName);
  const isPdf = /\.pdf$/iu.test(fileName);
  const retry = () => { setError(''); setMissing(false); setBody(undefined); setAttempt(n => n + 1); };
  return <div className="source-original">
    {error && <p role="alert">{error}</p>}
    {missing ? <>
      <p className="source-reading-note" role="status">此版本的原件已不可用。{body !== undefined && '以下为该版本留存的正文。'}</p>
      {body !== undefined && <SourceFullText text={body} quote={quote ?? undefined}/>}
    </> : isText ? <TextOriginal key={attempt} url={original} markdown={!/\.txt$/iu.test(fileName)} quote={quote} onMissing={onMissing} onRetry={retry}/>
    : (isOffice || isPdf) ? <PdfPreview key={attempt} fileUrl={isOffice ? base + '/preview' + suffix : original}
      citedPage={page} quote={quote} regions={regions} view={view} onViewChange={setView}
      onMissingOriginal={onMissing} onRetry={retry} documentKind={/\.pptx?$/iu.test(fileName) ? 'slides' : isOffice ? 'word' : 'pdf'}/>
    : <p className="dim">此格式可下载原件查看。</p>}
    <div className="source-original-actions">
      <button type="button" className="link-btn" onClick={() => void apiDownload(original, fileName).catch(e => setError(e.message))}>下载原件</button>
      {missing && <button type="button" className="link-btn" onClick={retry}>重试预览</button>}
    </div>
  </div>;
}
