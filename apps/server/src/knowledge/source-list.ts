import { AppError, type KnowledgeSourcePage, type KnowledgeSourceSummary, type ListKnowledgeSourcesResponse } from '@knowpilot/shared';
import type { PgDatabase } from '../db/pg-database.ts';

const sourceId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}(?![\s\S])/;
const columns = `s.id, s.workspace_id AS "workspaceId", s.kind, s.title, s.current_revision::text AS revision,
  s.state, s.visibility, s.pending_revision::text AS "pendingRevision",
  CASE WHEN pending.status='failed' THEN 'failed' WHEN s.pending_generation IS NOT NULL THEN 'pending'
    WHEN s.active_generation IS NULL THEN 'unindexed' WHEN jsonb_array_length(active.diagnostics)>0 THEN 'partial'
    ELSE 'ready' END AS "indexState",
  knowpilot.source_is_grounded(s.id,s.current_revision) AS grounded, knowpilot.can_edit_source(s.id) AS "canEdit",
  s.updated_at AS "updatedAt", s.directory_id AS "directoryId", s.organization_revision AS "organizationRevision", s.owner_id AS "ownerId"`;
const indexJoins = `LEFT JOIN index_outbox active ON active.generation=s.active_generation
  LEFT JOIN index_outbox pending ON pending.generation=s.pending_generation`;

export async function listKnowledgeSources(db: PgDatabase, query: Record<string,string>): Promise<KnowledgeSourcePage | ListKnowledgeSourcesResponse> {
  const {kind, state, visibility, directory, focus, q} = query;
  if ((kind !== undefined && !['document','wiki','faq','record'].includes(kind)) ||
      (state !== undefined && !['draft','published','withdrawn'].includes(state)) ||
      (visibility !== undefined && !['private','workspace'].includes(visibility)) ||
      (directory !== undefined && !sourceId.test(directory)) || (focus !== undefined && !sourceId.test(focus)) ||
      q?.includes('\u0000')) throw new AppError('invalid_argument','来源筛选无效。');

  const limit = Number(query['limit'] ?? 200);
  const offset = Number(query['offset'] ?? 0);
  const page = query['page'] === undefined ? undefined : Number(query['page']);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger(offset) || offset < 0 ||
      (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || query['offset'] !== undefined)) ||
      (page === undefined && focus !== undefined)) throw new AppError('invalid_argument','分页参数无效。');

  const bindings = [state ?? null, visibility ?? null, directory ?? null, q ?? '', kind ?? null];
  const filters = `s.state <> 'deleted' AND ($1::text IS NULL OR s.state=$1)
    AND ($2::text IS NULL OR s.visibility=$2)
    AND ($3::text IS NULL OR CASE WHEN $3='root' THEN s.directory_id IS NULL ELSE s.directory_id=$3 END)
    AND ($4::text='' OR strpos(lower(s.title),lower($4))>0)`;
  const kindFilter = '($5::text IS NULL OR s.kind=$5)';

  // Offset is a public v2 contract: a request beyond the end returns no rows.
  if (page === undefined) {
    const where = `${filters} AND ${kindFilter}`;
    const [summary] = await db.postgres.query<{total:number}>(`SELECT count(*)::int AS total FROM platform_sources s WHERE ${where}`, bindings);
    const sources = await db.postgres.query<KnowledgeSourceSummary & Record<string,unknown>>(`
      SELECT ${columns} FROM platform_sources s ${indexJoins}
      WHERE ${where} ORDER BY s.updated_at DESC,s.id LIMIT $6 OFFSET $7`, [...bindings,limit,offset]);
    return {version:2, total:summary!.total, sources};
  }

  // One statement gives the counts, focus position and page the same RLS snapshot.
  // Limit before evaluating citation/edition permissions, which are comparatively expensive.
  const [result] = await db.postgres.query<Omit<KnowledgeSourcePage,'version'>>(`
    WITH visible AS MATERIALIZED (SELECT s.* FROM platform_sources s WHERE ${filters}),
    stats AS (
      SELECT count(*) FILTER (WHERE ${kindFilter})::int AS total, jsonb_build_object(
        'all',count(*), 'document',count(*) FILTER (WHERE kind='document'),
        'wiki',count(*) FILTER (WHERE kind='wiki'), 'faq',count(*) FILTER (WHERE kind='faq'),
        'record',count(*) FILTER (WHERE kind='record')) AS counts FROM visible s
    ), bounds AS (
      SELECT stats.*,
        COALESCE((SELECT 1+(ranked.position-1)/$6::int FROM (
          SELECT s.id,row_number() OVER (ORDER BY s.updated_at DESC,s.id) AS position
          FROM visible s WHERE $8::text IS NOT NULL AND ${kindFilter}
        ) ranked WHERE ranked.id=$8),
        LEAST($7::bigint,1+greatest(total-1,0)/$6::int))::int AS page FROM stats
    ), page_rows AS MATERIALIZED (
      SELECT s.* FROM visible s WHERE ${kindFilter} ORDER BY s.updated_at DESC,s.id
      LIMIT $6 OFFSET (SELECT (page::bigint-1)*$6 FROM bounds)
    )
    SELECT b.total,b.counts,b.page,coalesce((SELECT jsonb_agg(to_jsonb(item) ORDER BY item."updatedAt" DESC,item.id)
      FROM (SELECT ${columns} FROM page_rows s ${indexJoins}) item),'[]'::jsonb) AS sources
    FROM bounds b`, [...bindings,limit,page,focus ?? null]);
  return {version:2, ...result!};
}
