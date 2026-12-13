import { AppError, MATERIALS, type KnowledgeSourcePage, type KnowledgeSourceSummary, type ListKnowledgeSourcesResponse } from '@knowpilot/shared';
import { distinctFileSources } from './distinct-file-sources.ts';
import type { PgDatabase } from '../db/pg-database.ts';

const sourceId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}(?![\s\S])/;
const columns = `(SELECT doc.material FROM documents doc WHERE doc.id=s.id) AS material, s.id, s.workspace_id AS "workspaceId", s.kind, s.title, s.current_revision::text AS revision,
  s.state, s.visibility, s.pending_revision::text AS "pendingRevision",
  CASE WHEN pending.status='failed' THEN 'failed' WHEN s.pending_generation IS NOT NULL THEN 'pending'
    WHEN active.generation IS NULL THEN 'unindexed' WHEN active.dense_count<active.point_count OR jsonb_array_length(active.diagnostics)>0 THEN 'partial'
    ELSE 'ready' END AS "indexState",
  active.generation IS NOT NULL AS "hasSearchIndex", knowpilot.source_is_grounded(s.id,s.current_revision) AS grounded, knowpilot.can_edit_source(s.id) AS "canEdit",
  (knowpilot.member_role(s.workspace_id)='admin' AND knowpilot.is_member(s.workspace_id)
    AND EXISTS (SELECT 1 FROM documents d WHERE d.id=s.id)
    AND NOT EXISTS (SELECT 1 FROM knowledge_entries k WHERE k.document_id=s.id)) IS TRUE AS "canDelete",
  s.updated_at AS "updatedAt", s.directory_id AS "directoryId", s.organization_revision AS "organizationRevision", s.owner_id AS "ownerId"`;
const indexJoins = `LEFT JOIN index_outbox active ON active.generation=s.active_generation
  AND active.revision=s.current_revision AND active.status='completed'
  AND (active.point_count>0 OR EXISTS(SELECT 1 FROM index_points p WHERE p.generation=active.generation AND p.source_id=s.id))
  LEFT JOIN index_outbox pending ON pending.generation=s.pending_generation`;

export async function listKnowledgeSources(db: PgDatabase, query: Record<string,string>): Promise<KnowledgeSourcePage | ListKnowledgeSourcesResponse> {
  const {kind, state, visibility, directory, focus, q, material} = query;
  if ((kind !== undefined && kind!=='document') ||
      (state !== undefined && !['draft','published','withdrawn'].includes(state)) ||
      (visibility !== undefined && !['private','workspace'].includes(visibility)) ||
      (directory !== undefined && !sourceId.test(directory)) || (focus !== undefined && !sourceId.test(focus)) ||
      (material!==undefined && !MATERIALS.some(m=>m===material)) || q?.includes('\u0000')) throw new AppError('invalid_argument','来源筛选无效。');

  const limit = Number(query['limit'] ?? 200);
  const offset = Number(query['offset'] ?? 0);
  const page = query['page'] === undefined ? undefined : Number(query['page']);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger(offset) || offset < 0 ||
      (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || query['offset'] !== undefined)) ||
      (page === undefined && focus !== undefined)) throw new AppError('invalid_argument','分页参数无效。');

  const bindings = [state ?? null, visibility ?? null, directory ?? null, q ?? '', kind ?? null, material ?? null];
  const filters = `s.kind='document' AND s.state <> 'deleted' AND ($6::text IS NULL OR EXISTS(SELECT 1 FROM documents d WHERE d.id=s.id AND d.material=$6)) AND ($1::text IS NULL OR s.state=$1)
    AND ($2::text IS NULL OR s.visibility=$2)
    AND ($3::text IS NULL OR CASE WHEN $3='root' THEN s.directory_id IS NULL ELSE s.directory_id=$3 END)
    AND ($4::text='' OR strpos(lower(s.title),lower($4))>0)`;
  const eligible = `SELECT s.* FROM platform_sources s WHERE ${filters}`;
  const kindFilter = '($5::text IS NULL OR s.kind=$5)';

  // Offset is a public v2 contract: a request beyond the end returns no rows.
  if (page === undefined) {
    const visible = distinctFileSources(eligible);
    const [summary] = await db.postgres.query<{total:number}>(`SELECT count(*)::int AS total FROM (${visible}) s WHERE ${kindFilter}`, bindings);
    const sources = await db.postgres.query<KnowledgeSourceSummary & Record<string,unknown>>(`
      SELECT ${columns} FROM (${visible}) s ${indexJoins}
      WHERE ${kindFilter} ORDER BY s.updated_at DESC,s.id LIMIT $7 OFFSET $8`, [...bindings,limit,offset]);
    return {version:2, total:summary!.total, sources};
  }

  // One statement gives the counts, focus position and page the same RLS snapshot.
  // Limit before evaluating citation/edition permissions, which are comparatively expensive.
  const [result] = await db.postgres.query<Omit<KnowledgeSourcePage,'version'>>(`
    WITH visible AS MATERIALIZED (${distinctFileSources(eligible,'$9::text')}),
    stats AS (
      SELECT count(*) FILTER (WHERE ${kindFilter})::int AS total, jsonb_build_object(
        'all',count(*), 'document',count(*)) AS counts FROM visible s
    ), bounds AS (
      SELECT stats.*,
        COALESCE((SELECT 1+(ranked.position-1)/$7::int FROM (
          SELECT s.id,row_number() OVER (ORDER BY s.updated_at DESC,s.id) AS position
          FROM visible s WHERE $9::text IS NOT NULL AND ${kindFilter}
        ) ranked WHERE ranked.id=$9),
        LEAST($8::bigint,1+greatest(total-1,0)/$7::int))::int AS page FROM stats
    ), page_rows AS MATERIALIZED (
      SELECT s.* FROM visible s WHERE ${kindFilter} ORDER BY s.updated_at DESC,s.id
      LIMIT $7 OFFSET (SELECT (page::bigint-1)*$7 FROM bounds)
    )
    SELECT b.total,b.counts,b.page,coalesce((SELECT jsonb_agg(to_jsonb(item) ORDER BY item."updatedAt" DESC,item.id)
      FROM (SELECT ${columns} FROM page_rows s ${indexJoins}) item),'[]'::jsonb) AS sources
    FROM bounds b`, [...bindings,limit,page,focus ?? null]);
  return {version:2, ...result!};
}
