// Synthetic HTTP fixture for both the summary picker and the paginated library.
export function sourceListResponse(rows, params) {
  const term = (params.get('q') ?? '').toLocaleLowerCase();
  const directory = params.get('directory');
  const visible = rows.filter(s =>
    (!params.has('material')||s.material===params.get('material')) &&
    (!term || s.title.toLocaleLowerCase().includes(term)) &&
    (!params.has('state') || params.get('state') === s.state) &&
    (!params.has('visibility') || params.get('visibility') === s.visibility) &&
    (!directory || (directory === 'root' ? !s.directoryId : directory === s.directoryId)));
  const counts = { all: visible.length, document: 0, wiki: 0, faq: 0, record: 0 };
  for (const item of visible) counts[item.kind]++;
  const filtered = visible.filter(s => !params.has('kind') || s.kind === params.get('kind'));
  const limit = Number(params.get('limit') ?? 200);
  const total = filtered.length;
  if (!params.has('page')) {
    const offset = Number(params.get('offset') ?? 0);
    return { version: 2, sources: filtered.slice(offset, offset + limit), total };
  }
  const focusIndex = filtered.findIndex(s => s.id === params.get('focus'));
  const page = focusIndex >= 0 ? 1 + Math.floor(focusIndex / limit)
    : Math.min(Math.max(1, Math.ceil(total / limit)), Number(params.get('page')));
  const offset = (page - 1) * limit;
  return { version: 2, sources: filtered.slice(offset, offset + limit), page, total, counts };
}
