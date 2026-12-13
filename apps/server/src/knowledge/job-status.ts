import type { KnowledgeJobV2 } from '@knowpilot/shared';
import { readableAnswer } from '../chat/service.ts';
import type { PgDatabase } from '../db/pg-database.ts';

// The application role's platform_jobs RLS policy requires both active membership in the
// selected workspace and ownership. The same policy applies to lists and ID lookups.
export async function readKnowledgeJobs(db: PgDatabase, options: {id?: string; summary?: boolean}): Promise<KnowledgeJobV2[]> {
  const resultColumn = options.summary
    ? "CASE WHEN kind IN ('wiki','faq') AND result ? 'proposalId' THEN jsonb_build_object('proposalId',result->'proposalId') END"
    : 'result';
  const rows = await db.postgres.query<KnowledgeJobV2>(`
    SELECT id, kind, status, progress, cancel_requested AS "cancelRequested", error_code AS "errorCode",
           created_at AS "createdAt", updated_at AS "updatedAt", ${resultColumn} AS result
      FROM platform_jobs WHERE kind IN ('wiki','faq','answer')
      ${options.id !== undefined ? 'AND id=$1' : 'ORDER BY created_at DESC, id DESC LIMIT 100'}`,
    options.id !== undefined ? [options.id] : []);
  for (const row of rows) {
    if (row.kind === 'answer' && row.result !== null) row.result = await readableAnswer(db, row.result);
  }
  return rows;
}
