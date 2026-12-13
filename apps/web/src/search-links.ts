import type { QuestionWatchItem, QuickSearchHit } from '@knowpilot/shared';

export function questionWatchLink({id, turnId, historyKind}:Pick<QuestionWatchItem,'id'|'turnId'|'historyKind'>) {
  const params = new URLSearchParams({watch:id});
  if(historyKind==='analysis'){
    params.set('mode','history');
    params.set('history','analysis:'+turnId);
  } else if(historyKind==='research')params.set('run',turnId);
  else params.set('turn',turnId);
  return '/workbench?'+params;
}

export function documentQuestion(title: string, topic?: string) {
  const question = topic?.trim()
    ? `《${title}》中有哪些内容与“${topic.trim()}”有关？`
    : `《${title}》里有哪些要点？`;
  return { question, href: '/workbench?' + new URLSearchParams({ q: question }) };
}

export function searchHitHref(hit: QuickSearchHit): string {
  const focus = encodeURIComponent(hit.id);
  const query = encodeURIComponent(hit.lookup ?? hit.title);
  switch (hit.kind) {
    case 'person': return `/people?q=${query}&focus=${focus}`;
    case 'patent': return `/patents?q=${query}&focus=${focus}`;
    case 'thesis': return `/theses?q=${query}&focus=${focus}`;
    case 'journal': return `/journals?q=${query}`;
    case 'submission': return `/submissions?focus=${focus}`;
    case 'dataset': return `/datasets?focus=${focus}`;
    case 'document':
      return hit.firstChunkId !== null ? `/chunk/${encodeURIComponent(hit.firstChunkId)}`
        : `/docs?material=${hit.material ?? 'paper'}&focus=${focus}`;
  }
}
