import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { searchTerms } from '@knowpilot/shared';
import './query-highlights.css';

const QueryPattern = createContext<RegExp | null>(null);

function buildPattern(question: string) {
  const query = question.trim();
  if (!query) return null;
  const terms = searchTerms(query);
  if (!terms.length && /^[\p{L}\p{N}]$/u.test(query)) terms.push(query);
  if (!terms.length) return null;
  const alternatives = terms.sort((a, b) => b.length - a.length).map(term => {
    const literal = term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    // English identifiers match whole tokens, Chinese terms can occur without spaces.
    return /^[\w]+$/u.test(term) ? `(?<![a-z0-9_])${literal}(?![a-z0-9_])` : literal;
  });
  return new RegExp(alternatives.join('|'), 'giu');
}

export function QueryHighlights({query, children}: {query: string; children: ReactNode}) {
  const pattern = useMemo(() => buildPattern(query), [query]);
  return <QueryPattern.Provider value={pattern}>{children}</QueryPattern.Provider>;
}

export function QueryMatch({text}: {text: string}) {
  const pattern = useContext(QueryPattern);
  if (!pattern) return text;
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index!;
    if (start > end) parts.push(text.slice(end, start));
    parts.push(<mark className="query-match" key={start}>{match[0]}</mark>);
    end = start + match[0].length;
    // A book-length document can repeat a common term thousands of times.
    if (parts.length >= 800) break;
  }
  if (!parts.length) return text;
  if (end < text.length) parts.push(text.slice(end));
  return <>{parts}</>;
}
