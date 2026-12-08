import {
  RETRIEVAL_RECORD_TYPES,
  citationEvidenceRequest,
  sameEvidenceLocator,
  sourceRefKey,
  type SourceRefV2,
  type Citation,
  type ChunkContextResponse,
  type DocumentEvidenceLocator,
  type EvidenceOpenRequest,
  type RecordEvidenceLocator,
  type RecordRetrievalHit,
  type RetrievalResponseV1,
} from '@knowpilot/shared';
import { apiGet, apiPost } from '../../api.ts';
import {exactQuoteRange} from './highlight-text.tsx';

interface EvidenceReaderSource {
  title?: string;
  locationLabel?: string;
  request: EvidenceOpenRequest;
  recordHref?: string;
  sourcePath?: string;
  requireMatchingVersion?: boolean;
  /** Only server-issued text, matched verbatim against the fresh source, can produce a mark. */
  quote?: string;
}

export type EvidenceReaderSources = readonly EvidenceReaderSource[];

export function answerEvidenceSources(
  runId: string, citations: readonly Citation[], recordLink?: (citation: Citation) => string | undefined,
): EvidenceReaderSources {
  return citations.flatMap((citation) => {
    const request = citationEvidenceRequest(runId, citation);
    if (request === null) return [];
    const title=citation.sourceType==='document'?citation.documentTitle:citation.sourceType==='knowledge'?citation.title:citation.recordTitle;
    const page=citation.sourceType==='document'?citation.page:citation.sourceType==='knowledge'&&citation.source.kind==='document'?citation.source.locator.page:null;
    const locationLabel=page?`第 ${page} 页`:`依据 ${citation.id}`;
    if (citation.sourceType !== 'record') return [{ request, title, locationLabel, quote: citation.quote ?? citation.excerpt }];
    const recordHref = citation.sourceType === 'record' ? recordLink?.(citation) : undefined;
    return recordHref === undefined ? [{ request, title, locationLabel }] : [{ request, title, locationLabel, recordHref }];
  });
}

function journalEvidencePath(recordId: string): string | undefined {
  // The final field can contain colons; a plain journal hit has no ranking locator.
  const [id, year, system, ...dimension] = recordId.split(':');
  if (!id || !year || !/^[1-9]\d{3}$/u.test(year) || !system || dimension.length === 0) return undefined;
  const query = new URLSearchParams({ year, system, category: dimension.join(':') });
  return `/api/v1/journals/${encodeURIComponent(id)}/rankings/evidence?${query}`;
}

function exactRecordPath(locator: RecordEvidenceLocator): string | undefined {
  if (locator.recordType === 'M-CODE') return `/api/v1/code-assets/${encodeURIComponent(locator.recordId)}/evidence`;
  if (locator.recordType === 'M-JOURNAL') return journalEvidencePath(locator.recordId);
  return undefined;
}

export function supportsEvidence(request: EvidenceOpenRequest): boolean {
  const locator = request.locator;
  if (locator.kind === 'document' || locator.kind === 'knowledge') return true;
  return exactRecordPath(locator) !== undefined || RETRIEVAL_RECORD_TYPES.some((type) => type === locator.recordType);
}

/** Match the active host catalog before doing any I/O. A historical answer may reuse an evidence ID. */
export function resolveEvidenceSource(sources: EvidenceReaderSources, request: EvidenceOpenRequest) {
  if (request.version !== 1 || !supportsEvidence(request)) return undefined;
  return sources.find((source) =>
    source.request.citation?.runId === request.citation?.runId &&
    source.request.citation?.citationId === request.citation?.citationId &&
    sameEvidenceLocator(source.request.locator, request.locator),
  );
}

type SourceVersion = 'matched' | 'changed' | 'unknown';
export type LoadedEvidence =
  | { kind: 'knowledge'; source: SourceRefV2; title: string; body: string; metadata: Record<string, unknown>; highlight: readonly [number, number] | null }
  | { kind: 'document'; context: ChunkContextResponse; version: SourceVersion; highlight: readonly [number, number] | null }
  | { kind: 'record'; hit: RecordRetrievalHit; version: SourceVersion }
  | { kind: 'unavailable' };

function compareVersion(expected: string, current: string | undefined): SourceVersion {
  if (!expected||!current) return 'unknown';
  return current === expected ? 'matched' : 'changed';
}

function loadDocument(locator: DocumentEvidenceLocator, source: EvidenceReaderSource, signal: AbortSignal): Promise<LoadedEvidence> {
  const path = source.sourcePath ?? `/api/v1/chunks/${encodeURIComponent(locator.chunkId)}`;
  const { quote } = source;
  return apiGet<ChunkContextResponse>(path, signal, { noAuthRedirect: true, cache: 'no-store' })
    .then((context) => {
      if (context.document.id !== locator.documentId || context.chunk.id !== locator.chunkId) {
        return { kind: 'unavailable' };
      }
      const currentVersion = context.sourceVersion ?? context.archivedIndexVersion?.toString();
      const version = compareVersion(locator.sourceVersion, currentVersion);
      if (source.requireMatchingVersion && version !== 'matched') return { kind: 'unavailable' };
      const text = context.chunk.text;
      const highlight=version==='matched'?exactQuoteRange(text,quote):null;
      return { kind: 'document', context, version, highlight };
    });
}

export async function loadEvidence(source: EvidenceReaderSource, signal: AbortSignal): Promise<LoadedEvidence> {
  const { locator } = source.request;
  try {
    if (locator.kind === 'knowledge') {
      if(source.request.evidenceReference){
        const read=await apiPost<{source:SourceRefV2;title:string;body:string;metadata:Record<string,unknown>}>('/api/v3/evidence/resolve',{version:3,source:locator.source,quote:source.quote??'',...(source.request.evidenceReference.historical?{history:true,...source.request.citation}:{})},signal);
        return {kind:'knowledge',...read,highlight:exactQuoteRange(read.body,source.quote)};
      }
      const read = await apiPost<{ source: SourceRefV2; title: string; body: string; metadata: Record<string, unknown> }>(
        '/api/v2/sources/read', { version: 2, source: locator.source }, signal);
      if (locator.sourceVersion !== locator.source.revision || sourceRefKey(read.source) !== sourceRefKey(locator.source)) return { kind: 'unavailable' };
      return { kind: 'knowledge', ...read, highlight: exactQuoteRange(read.body, source.quote) };
    }
    if (locator.kind === 'document') return await loadDocument(locator, source, signal);
    if (!supportsEvidence(source.request)) return { kind: 'unavailable' };

    const opts = { noAuthRedirect: true, cache: 'no-store' } as const;
    const exactPath = source.sourcePath ?? exactRecordPath(locator);
    let hit;
    if (exactPath !== undefined) {
      hit = await apiGet<RecordRetrievalHit>(exactPath, signal, opts);
    } else {
      const query = new URLSearchParams({ contractVersion: '1', recordType: locator.recordType, recordId: locator.recordId });
      const response = await apiGet<RetrievalResponseV1>(`/api/v1/search?${query}`, signal, opts);
      if (response.version !== 1 || response.hits.length !== 1) return { kind: 'unavailable' };
      hit = response.hits[0];
    }
    if (hit?.kind !== 'record' || hit.recordType !== locator.recordType || hit.recordId !== locator.recordId) {
      return { kind: 'unavailable' };
    }
    const version = compareVersion(locator.sourceVersion, hit.sourceVersion);
    if ((source.requireMatchingVersion || hit.recordType === 'M-JOURNAL') && version !== 'matched') return { kind: 'unavailable' };
    return { kind: 'record', hit, version };
  } catch {
    // Neither a revoked source nor an unresolvable historical locator should fall back to cached excerpts.
    return { kind: 'unavailable' };
  }
}
