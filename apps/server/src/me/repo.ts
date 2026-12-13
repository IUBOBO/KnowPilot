import {distinctFileSources} from '../knowledge/distinct-file-sources.ts';
/**
 * 首页「今日工作台」的聚合查询（O14）。
 *
 * 与各自列表页的口径刻意不同：
 *   · 超期只数 `patrol_tasks.status = 'open'` —— `dismissed` 是"看过、决定先不管"，
 *     它不是待办；把它算进来，用户会在首页看到一件自己已经处理过的事。
 *   · 草案只数 `created_by = 我 AND status = 'proposed'` —— 可见性规则在
 *     知识沉淀页收口，这里只回答"我这边还有几条没确认"。
 *   · 上传只数 `created_by = 我 AND status = 'pending'` —— `aborted` 是主动放弃，
 *     不该在首页继续催。
 *
 * 三项都**没有权限就不查**，返回 null 由界面说明原因；不要用 0 冒充。
 */
import type { HomeLibraryItem, HomeLibrarySummary, MeKnowledgeSummary, MePendingSummary } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';

export interface MePendingScope {
  canSubmitKnowledge: boolean;
  canUpload: boolean;
}

async function count(db: Db, sql: string, ...params: readonly (string | number)[]): Promise<number> {
  const row = (await db.prepare(sql).get(...params)) as unknown as { n: number };
  return row.n;
}

export async function pendingForUser(db: Db, userId: string, scope: MePendingScope): Promise<MePendingSummary> {
  return {
    overdueSubmissions: (await count(
      db,
      "SELECT COUNT(*) AS n FROM patrol_tasks WHERE owner_id = ? AND status = 'open'",
      userId,
    )),
    proposedKnowledge: scope.canSubmitKnowledge
      ? (await count(
          db,
          "SELECT COUNT(*) AS n FROM knowledge_entries WHERE created_by = ? AND status = 'proposed'",
          userId,
        ))
      : null,
    unfinishedUploads: scope.canUpload
      ? (await count(
          db,
          "SELECT COUNT(*) AS n FROM upload_sessions WHERE created_by = ? AND status = 'pending'",
          userId,
        ))
      : null,
  };
}

/**
 * 知识库概况。这是**全库共享**的一份统计，与"我上传了什么"无关。
 * `embedded` 按当前向量模型去重统计 —— 换模型后旧向量还在表里，
 * 不去重会把它们也算成"已覆盖"。
 */
export async function knowledgeSummary(db: Db, model: string): Promise<MeKnowledgeSummary> {
  return {
    documents: (await count(db, 'SELECT COUNT(*) AS n FROM documents')),
    chunks: (await count(db, 'SELECT COUNT(*) AS n FROM doc_chunks')),
    embedded: (await count(
      db,
      'SELECT COUNT(DISTINCT chunk_id) AS n FROM chunk_embeddings WHERE model = ?',
      model,
    )),
  };
}

export async function homeLibrary(db: Db, userId: string): Promise<HomeLibrarySummary> {
  type Row = HomeLibraryItem & { total: number; ingestedAt: string };
  let rows: Row[];
  if (db instanceof PgDatabase) {
    // Sources are RLS-scoped. An upload has only a document row until its first
    // version is staged. Include it in recent activity immediately. The count
    // follows the full library, where it appears once staging completes.
    const visibleSources=distinctFileSources("SELECT * FROM platform_sources WHERE kind='document' AND state<>'deleted'");
    rows = await db.postgres.query<Row>(`
      WITH visible AS (
        SELECT s.id, coalesce(d.created_at::timestamptz, first_version.created_at, s.updated_at) AS added_at,
          'source' AS target
        FROM (${visibleSources}) s
        LEFT JOIN documents d ON d.id = s.id
        LEFT JOIN source_versions first_version ON first_version.source_id = s.id AND first_version.revision = 1
        UNION ALL
        SELECT d.id, d.created_at::timestamptz, 'document' FROM documents d
        WHERE d.uploaded_by = $1 AND NOT EXISTS (SELECT 1 FROM platform_sources s WHERE s.id = d.id)
          AND NOT EXISTS (SELECT 1 FROM document_deletion_requests r WHERE r.document_id = d.id)
      ), recent AS (
        SELECT *, count(*) FILTER (WHERE target = 'source') OVER () AS total
        FROM visible ORDER BY added_at DESC, id LIMIT 3
      )
      SELECT r.total, r.id, r.target, r.added_at AS "ingestedAt", coalesce(s.title, d.title) AS title,
        CASE WHEN s.state = 'withdrawn' THEN 'withdrawn'
          WHEN s.state = 'published' AND active.generation IS NOT NULL THEN
            CASE WHEN knowpilot.source_is_grounded(s.id, s.current_revision) THEN 'ready' ELSE 'review' END
          WHEN ix.status = 'failed' THEN 'failed'
          WHEN s.pending_generation IS NOT NULL THEN 'processing'
          WHEN s.id IS NOT NULL THEN 'unavailable'
          WHEN j.status IN ('QUEUED','PROCESSING','INDEXING') THEN 'processing'
          WHEN j.status = 'FAILED' OR d.status = 'failed' THEN 'failed'
          WHEN j.status = 'COMPLETED' THEN 'review'
          WHEN d.status = 'uploaded' THEN 'processing' ELSE 'unavailable' END AS status,
        CASE WHEN ix.status = 'failed' THEN CASE ix.error_code
          WHEN 'actor_revoked' THEN '发起处理的账号已失去权限。'
          WHEN 'model_unavailable' THEN '处理这份资料所需的模型暂时不可用。'
          WHEN 'retry_exhausted' THEN '多次重试后仍未能完成处理。'
          ELSE '系统未能把这份资料加入检索。' END
          ELSE coalesce(j.error, d.ingest_note) END AS "failureReason"
      FROM recent r
      LEFT JOIN platform_sources s ON r.target = 'source' AND s.id = r.id
      LEFT JOIN index_outbox active ON active.generation = s.active_generation
        AND active.revision = s.current_revision AND active.status = 'completed'
      LEFT JOIN index_outbox ix ON ix.generation = s.pending_generation
      LEFT JOIN documents d ON r.target = 'document' AND d.id = r.id
      LEFT JOIN document_ingest_jobs j ON j.document_id = d.id
      ORDER BY r.added_at DESC, r.id`, [userId]);
  } else {
    // The legacy library shares documents directly and supports keyword search.
    rows = db.prepare(`
      WITH recent AS (
        SELECT d.*, count(*) OVER () AS total FROM documents d
        WHERE NOT EXISTS (SELECT 1 FROM document_deletion_requests r WHERE r.document_id = d.id)
        ORDER BY d.created_at DESC, d.id LIMIT 3
      )
      SELECT d.total, d.id, d.title, d.created_at AS "ingestedAt", 'document' AS target,
        CASE WHEN d.status = 'ready' AND EXISTS (SELECT 1 FROM doc_chunks c WHERE c.doc_id = d.id) THEN 'ready'
          WHEN j.status IN ('QUEUED','PROCESSING','INDEXING') THEN 'processing'
          WHEN j.status = 'FAILED' OR d.status = 'failed' THEN 'failed'
          WHEN d.status = 'uploaded' THEN 'processing' ELSE 'unavailable' END AS status,
        coalesce(CASE WHEN d.uploaded_by = ? THEN j.error END, d.ingest_note) AS failureReason
      FROM recent d LEFT JOIN document_ingest_jobs j ON j.document_id = d.id
      ORDER BY d.created_at DESC, d.id`).all(userId) as unknown as Row[];
  }
  return {
    total: rows[0]?.total ?? 0,
    collection: db instanceof PgDatabase ? 'sources' : 'documents',
    recent: rows.map(({id, title, target, status, ingestedAt, failureReason}) => ({
      id, title, target, status, ingestedAt, failureReason: status === 'failed' ? failureReason : null,
    })),
  };
}
