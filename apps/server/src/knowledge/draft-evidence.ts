import {
  KNOWLEDGE_MAX_EVIDENCE_CHARS, KNOWLEDGE_MIN_INPUT_CHARS,
  type ChunkContextResponse, type KnowledgeDraftEvidencePreview, type KnowledgeEntry,
} from '@knowpilot/shared';
import { documentFactAnchor, excerptContainsFact } from './document-facts.ts';

const contextChars = 200;
const compact = (text: string) => text.replace(/\s/gu,'')
  .replace(/[\uFF01-\uFF5E]/gu,char => String.fromCharCode(char.charCodeAt(0)-0xFEE0));

interface Span { start: number; end: number }

export function previewDraftEvidence(
  context: ChunkContextResponse, entry: Pick<KnowledgeEntry,'kind' | 'content' | 'note'>,
): KnowledgeDraftEvidencePreview {
  const { document, chunk, siblings } = context;
  const page = siblings.map(sibling => sibling.text).join('\n');
  const positions = Array.from(page.matchAll(/\S/g),match => match.index);
  const indexed = compact(page);
  const find = (query: string, ignoreCase = false): Span | undefined => {
    const needle = compact(query);
    if (!needle) return;
    const lowerAscii = (text: string) => text.replace(/[A-Z]/g,char => char.toLowerCase());
    const haystack = ignoreCase ? lowerAscii(indexed) : indexed;
    const search = ignoreCase ? lowerAscii(needle) : needle;
    const first = haystack.indexOf(search);
    if (first < 0 || haystack.indexOf(search,first+1) !== -1) return;
    return {start:positions[first]!,end:positions[first+search.length-1]!+1};
  };
  const usable = (span: Span) => {
    const text = page.slice(span.start,span.end);
    return text.length <= KNOWLEDGE_MAX_EVIDENCE_CHARS && compact(text).length >= KNOWLEDGE_MIN_INPUT_CHARS;
  };

  const details = entry.note?.draftDetails;
  const reviewed = details?.evidenceCheckedByAuthor ? details.evidence : undefined;
  let selection = find(reviewed ?? entry.content);
  const anchor = entry.kind === 'fact' ? documentFactAnchor(entry.content) : undefined;
  if (!selection && anchor && reviewed === undefined) {
    const hit = anchor.kind === 'funding' ? find(`(${anchor.value})`,true) : find(anchor.value);
    if (hit) {
      // Keep the full funding list or contact sentence. PDF front matter can put the next field on the same line.
      const boundary = /[。！？；\n]|(?=收稿日期\s*[:：]|修回日期\s*[:：])/gu;
      const preceding = Array.from(page.slice(0,hit.start).matchAll(boundary)).at(-1);
      const start = preceding ? preceding.index+preceding[0].length : 0;
      const following = boundary.exec(page.slice(hit.end));
      const end = following ? hit.end+following.index+(following[0] === '\n' ? 0 : following[0].length) : page.length;
      if (excerptContainsFact(page.slice(start,end),anchor)) selection = {start,end};
    }
  }

  const meta = {title:document.title,page:chunk.page};
  if (selection && usable(selection)) {
    const { start, end } = selection;
    return {
      ...meta, excerpt:page.slice(start,end).trim(),
      before:(start > contextChars ? '…' : '')+page.slice(Math.max(0,start-contextChars),start),
      after:page.slice(end,end+contextChars)+(page.length > end+contextChars ? '…' : ''),
    };
  }

  return {
    ...meta, excerpt:null,
    before:chunk.text.slice(0,2*contextChars)+(chunk.text.length > 2*contextChars ? '…' : ''), after:'',
  };
}
