import {QueryMatch} from '../../components/evidence/QueryHighlights.tsx';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Link } from 'react-router-dom';
import { citationEvidenceRequest, evidenceMarker, formatSectionPath, MATERIAL_LABELS, RECORD_TYPE_LABELS,
  type Citation, type OpenEvidence } from '@knowpilot/shared';
import { openEvidenceLink } from '../../components/evidence/EvidenceViewer.tsx';
import { answerEvidenceSources, loadEvidence, supportsEvidence, type LoadedEvidence } from '../../components/evidence/evidence-reader.ts';
import { fmtDateTime } from '../../format.ts';
import { citationPosition, citationTitle, type groupCitationSources } from './citation-sources.ts';

export function AnswerSources({ groups, citationOpen }: {
  groups: ReturnType<typeof groupCitationSources>;
  citationOpen?: CitationOpenContext;
}) {
  return (
    <section className="answer-sources" aria-label="本轮引用来源">
      <p className="dim">选择引用位置，核对对应原文。</p>
      {Array.from(groups, ([key, {title, citations}]) => <details key={key} open={groups.size === 1}>
        <summary>{title}<small>{citations.length} 处引用</small></summary>
        <ul>{citations.map((citation) => <li key={citation.id}><CitationLocation citation={citation} context={citationOpen}/></li>)}</ul>
      </details>)}
    </section>
  );
}

export function sourceHref(citation: Citation): string | undefined {
  if (citation.sourceType === 'knowledge') return `/library?read=${encodeURIComponent(citation.source.sourceId)}&revision=${encodeURIComponent(citation.source.revision)}`;
  if (citation.sourceType === 'document') return `/chunk/${encodeURIComponent(citation.chunkId)}`;
  const id = encodeURIComponent(citation.recordId);
  const title = encodeURIComponent(citation.recordTitle);
  switch (citation.recordType) {
    case 'M-PATENT': return `/patents?q=${title}&focus=${id}`;
    case 'M-SUBMIT': return `/submissions?focus=${id}`;
    case 'M-CODE': return `/datasets?focus=${id}`;
    case 'M-JOURNAL': return `/journals?q=${title}`;
    case 'M-THESIS': return `/theses?focus=${id}`;
    case 'M-PERSON': return `/people?q=${title}&focus=${id}`;
  }
}

export interface CitationOpenContext {
  runId: string;
  onOpenEvidence: OpenEvidence;
}

function openCitation(event: MouseEvent<HTMLAnchorElement>, citation: Citation, context: CitationOpenContext) {
  openEvidenceLink(event, () => {
    const request = citationEvidenceRequest(context.runId, citation);
    return request !== null && context.onOpenEvidence(request);
  });
}

export function renderAnswerCitations(
  text: string, byId: ReadonlyMap<string, Citation>, context?: CitationOpenContext,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  const group = new Map<string, { cite: Citation; href: string }>();
  function finishGroup() {
    const entries = [...group.values()];
    if (entries.length === 1) {
      nodes.push(<CitationMark key={nodes.length} {...entries[0]!} context={context} />);
    } else if (entries.length > 1) {
      nodes.push(<CitationGroup key={nodes.length} entries={entries} context={context} />);
    }
    group.clear();
  }
  for (const match of text.matchAll(evidenceMarker())) {
    const between = text.slice(last, match.index);
    const cite = byId.get('E' + match[1]);
    const href = cite === undefined ? undefined : sourceHref(cite);
    if (!group.size || !href || !/^[\p{Zs}\t]*(?:[,，、][\p{Zs}\t]*)?$/u.test(between)) {
      finishGroup();
      if (between) nodes.push(<QueryMatch key={nodes.length} text={between}/>);
    }
    if (cite !== undefined && href !== undefined) {
      group.set(cite.id, { cite, href });
    } else {
      nodes.push(match[0]);
    }
    last = match.index + match[0].length;
  }
  finishGroup();
  if (last < text.length) nodes.push(<QueryMatch key={nodes.length} text={text.slice(last)}/>);
  return nodes;
}

function CitationGroup({ entries, context }: {
  entries: readonly { cite: Citation; href: string }[]; context: CitationOpenContext | undefined;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const openedReader = useRef(false);
  return <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
    <DropdownMenu.Trigger asChild>
      <button ref={trigger} className="cite-mark" type="button"
        data-citation-ids={entries.map(({ cite }) => cite.id).join(' ')}
        aria-label={`查看此处的 ${entries.length} 条引用`}>
        [{entries.length} 处引用]
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="ui-action-menu cite-menu" aria-label="此处引用" align="start" sideOffset={5} collisionPadding={12}
        onCloseAutoFocus={event => {
          if (openedReader.current) event.preventDefault();
          openedReader.current = false;
        }}>
        {entries.map(({ cite, href }) => {
          const position = citationPosition(cite);
          return <DropdownMenu.Item asChild key={cite.id} className="ui-menu-item">
            <Link to={href} onClick={event => {
              if (!context) return;
              openEvidenceLink(event, () => {
                const request = citationEvidenceRequest(context.runId, cite);
                if (!request) return false;
                trigger.current?.focus({ preventScroll: true });
                openedReader.current = context.onOpenEvidence(request);
                if (openedReader.current) setOpen(false);
                return openedReader.current;
              });
            }}>
              <span>[{cite.id.slice(1)}]</span>
              <span>{citationTitle(cite)}{position && ` · ${position}`}</span>
            </Link>
          </DropdownMenu.Item>;
        })}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function CitationMark({ cite, href, context }: { cite: Citation; href: string; context: CitationOpenContext | undefined }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const label = cite.id.slice(1);
  const title = citationTitle(cite);
  return <span className="cite-wrap" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
    <Link className="cite-mark" data-citation-id={cite.id} to={href} aria-label={'来源 ' + label + '：' + title}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={(event) => {
        if (context !== undefined) openCitation(event, cite, context);
        if (event.defaultPrevented) {
          setHovered(false);
          setFocused(false);
        }
      }}>
      [{label}]
    </Link>
    {(hovered || focused) && <span className="cite-pop" role="tooltip">
      <CitationPreview citation={cite} runId={context?.runId}/>
    </span>}
  </span>;
}

/** Short previews use the same authorized reader response as the full evidence pane. */
function CitationPreview({ citation, runId }: {
  citation: Citation;
  runId: string | undefined;
}) {
  const source = useMemo(() => runId === undefined ? undefined : answerEvidenceSources(runId, [citation])[0], [citation, runId]);
  const [loaded, setLoaded] = useState<{ source: (typeof source); evidence: LoadedEvidence } | null>(null);
  const canLoad = source !== undefined && supportsEvidence(source.request);
  useEffect(() => {
    if (!canLoad || source === undefined) return;
    const controller = new AbortController();
    void loadEvidence(source, controller.signal).then((evidence) => {
      if (!controller.signal.aborted) setLoaded({ source, evidence });
    });
    return () => controller.abort();
  }, [canLoad, source]);

  if (!canLoad) return <span className="cite-pop-text">请通过原入口查看此引用。</span>;
  if (loaded === null || loaded.source !== source) return <span className="cite-pop-text">正在核对来源…</span>;
  const { evidence } = loaded;
  if (evidence.kind === 'unavailable') return <span className="cite-pop-text">此证据不可读取。</span>;

  const size = 140;
  if (evidence.kind === 'knowledge') {
    const text = evidence.highlight ? evidence.body.slice(...evidence.highlight) : evidence.body;
    return <>
      <span className="cite-pop-title">{evidence.title}</span>
      <span className="cite-pop-meta">{{document:'原始文档',wiki:'归档资料',faq:'归档资料',record:'业务记录'}[evidence.source.kind]} · 版本 {evidence.source.revision}</span>
      <span className="cite-pop-text">{text.slice(0,size)}{text.length>size?'…':''}</span>
      {evidence.highlight === null && <span className="cite-pop-foot">当前授权片段，未能精确定位摘录。</span>}
    </>;
  }
  if (evidence.kind === 'record') {
    const { hit, version } = evidence;
    return <>
      <span className="cite-pop-title">{hit.recordTitle}</span>
      <span className="cite-pop-meta">{RECORD_TYPE_LABELS[hit.recordType]} · 最近读取 {fmtDateTime(hit.queryTime)}</span>
      <span className="cite-pop-text">
        {hit.fields.slice(0, 3).map((field) => field.label + '：' + field.value).join('；')}
      </span>
      {hit.recordType === 'M-JOURNAL'
        ? <span className="cite-pop-foot">该期现有记录，旧字段修订未保留。</span>
        : version !== 'matched' && <span className="cite-pop-foot">当前登记与引用版本未能匹配。</span>}
    </>;
  }

  const { chunk, document } = evidence.context;
  const text = evidence.highlight === null ? chunk.text : chunk.text.slice(...evidence.highlight);
  const page = chunk.page === null ? '无页码' : '第 ' + chunk.page + ' 页';
  return <>
    <span className="cite-pop-title">{document.title}</span>
    <span className="cite-pop-meta">{MATERIAL_LABELS[document.material]} · {page}
      {chunk.sectionPath.length > 0 && ' · ' + formatSectionPath(chunk.sectionPath)}</span>
    <span className="cite-pop-text">{text.length > size ? text.slice(0, size) + '…' : text}</span>
    {evidence.highlight === null && <span className="cite-pop-foot">当前授权片段，未能精确定位摘录。</span>}
  </>;
}

function CitationLocation({ citation, context }: { citation: Citation; context: CitationOpenContext | undefined }) {
  const href = sourceHref(citation);
  const location = citationPosition(citation);
  const label = '引用 ' + citation.id.slice(1) + (location ? ' · ' + location : '');
  return href === undefined ? <span>{label}</span> : <Link to={href} onClick={event => {
    if (context) openCitation(event, citation, context);
  }}>{label}</Link>;
}
