import type { KnowledgeEntry } from '@knowpilot/shared';
import { normalizeKnowledge } from './discovery-classifier.ts';

export interface DocumentFact {
  documentId: string;
  sourceVersion: string;
  key: 'contact' | `funding:${string}`;
}

const contactMarker = /通[信讯](?:联系人|作者)|联系人|联系邮箱|对应作者|corresponding author/iu;
const fundingMarker = /基金|资助|拨款|经费|重大专项|fund(?:ed|ing)|grant/iu;
const exclusiveFunding = /仅|唯一|独家|只(?:获|受|由|有)|除此|以外|\b(?:only|solely|exclusive(?:ly)?)\b/iu;
const emails = /[\w.+'-]+@[\w.-]+\.[a-z]{2,}/giu;

function bracketedGrantIds(text: string): string[] {
  return [...new Set(Array.from(normalizeKnowledge(text).toUpperCase().matchAll(/\(\s*([A-Z\d-]{6,32})\s*\)/gu),
    ([,id]) => id!).filter(id => /[A-Z]/u.test(id) && /\d/u.test(id)))];
}

type DocumentFactAnchor = { kind: 'contact' | 'funding'; value: string };

export function documentFactAnchor(raw: string): DocumentFactAnchor | undefined {
  const content = normalizeKnowledge(raw);
  const addresses = [...new Set(content.match(emails) ?? [])];
  const hasFunding = fundingMarker.test(content);
  const hasContact = contactMarker.test(content);
  if (hasContact && !hasFunding && addresses.length === 1) return {kind:'contact',value:addresses[0]!};
  if (hasFunding && !hasContact && addresses.length === 0 && !exclusiveFunding.test(content)) {
    const ids = bracketedGrantIds(content);
    if (ids.length === 1) return {kind:'funding',value:ids[0]!};
  }
}

export function excerptContainsFact(text: string, anchor: DocumentFactAnchor): boolean {
  return anchor.kind === 'contact'
    ? contactMarker.test(text) && !!normalizeKnowledge(text).match(emails)?.includes(anchor.value)
    : fundingMarker.test(text) && bracketedGrantIds(text).includes(anchor.value);
}

/** Identify only single facts whose distinguishing value also occurs in the saved document evidence. */
export function documentFact(entry: Pick<KnowledgeEntry, 'kind' | 'content' | 'note'>): DocumentFact | undefined {
  const origin = entry.note?.draftSource;
  const details = entry.note?.draftDetails;
  if (entry.kind !== 'fact' || origin?.kind !== 'document' || origin.excerptVerification !== 'matched' ||
      typeof origin.excerpt !== 'string' || typeof origin.version !== 'string' || typeof origin.id !== 'string') return;
  const proof = [origin.excerpt, ...(details?.evidenceCheckedByAuthor && typeof details.evidence === 'string' ? [details.evidence] : [])];
  const anchor = documentFactAnchor(entry.content);
  if (!anchor || !proof.some(text => excerptContainsFact(text,anchor))) return;
  return {
    documentId:origin.id, sourceVersion:origin.version,
    key:anchor.kind === 'contact' ? 'contact' : `funding:${anchor.value}`,
  };
}

export function distinctDocumentFacts(incoming: DocumentFact, existing: DocumentFact | undefined): boolean {
  return existing !== undefined && incoming.documentId === existing.documentId &&
    incoming.sourceVersion === existing.sourceVersion && incoming.key !== existing.key;
}
