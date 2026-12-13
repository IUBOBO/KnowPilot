import type { Citation } from '@knowpilot/shared';

export function citationTitle(citation: Citation) {
  return citation.sourceType === 'knowledge' ? citation.title
    : citation.sourceType === 'document' ? citation.documentTitle : citation.recordTitle;
}

export function citationPosition(citation: Citation) {
  const position = citation.sourceType === 'document' ? citation
    : citation.sourceType === 'knowledge' && citation.source.kind === 'document' ? citation.source.locator : null;
  return [position?.page ? `第 ${position.page} 页` : '', position?.sectionPath.at(-1)].filter(Boolean).join(' · ');
}

export function groupCitationSources(citations: readonly Citation[]) {
  const groups = new Map<string, {title: string; citations: Citation[]}>();
  for (const citation of citations) {
    const identity = citation.sourceType === 'knowledge'
      ? [citation.source.workspaceId, citation.source.kind, citation.source.sourceId]
      : citation.sourceType === 'document' ? ['document', citation.documentId]
        : ['record', citation.recordType, citation.recordId];
    const key = JSON.stringify(identity);
    const group = groups.get(key);
    if (group) group.citations.push(citation);
    else groups.set(key, {title: citationTitle(citation), citations: [citation]});
  }
  return groups;
}
