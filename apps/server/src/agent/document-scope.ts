import { createHash } from 'node:crypto';
import { AppError, hasPermission, type AskDocumentScopeV1, type AskScopeDocument, type AuthUser } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';

export async function resolveAskScopeDocuments(
  db: Db, user: AuthUser | null, ids: readonly string[],
): Promise<AskScopeDocument[]> {
  if (user === null || !hasPermission(user.role, 'knowledge.read')) {
    throw new AppError('permission_denied', '当前账号没有资料检索权限。');
  }
  if (ids.length === 0) return [];
  const chunkIds = db instanceof PgDatabase
    ? '(SELECT json_agg(c.id ORDER BY c.ordinal, c.id)::text FROM doc_chunks c WHERE c.doc_id=d.id)'
    : '(SELECT json_group_array(id) FROM (SELECT id FROM doc_chunks c WHERE c.doc_id=d.id ORDER BY ordinal,id))';
  const rows = await db.prepare(
    `SELECT d.id, d.title, d.content_hash, d.index_version, d.created_at, ${chunkIds} AS chunks
     FROM documents d WHERE d.id IN (${ids.map(() => '?').join(',')}) AND d.status='ready'
     AND EXISTS (SELECT 1 FROM doc_chunks c WHERE c.doc_id=d.id)`,
  ).all(...ids) as { id: string; title: string; content_hash: string; index_version: number; created_at: string; chunks: string }[];
  const documents = new Map(rows.map(row => [row.id, {
    id: row.id, title: row.title,
    // Normalize PostgreSQL's array spacing to the historical scope fingerprint.
    version: createHash('sha256').update(JSON.stringify([row.content_hash, row.index_version, row.created_at, JSON.stringify(JSON.parse(row.chunks))])).digest('hex'),
  }]));
  return ids.flatMap((id) => {
    const document = documents.get(id);
    return document === undefined ? [] : [document];
  });
}

export async function requireAskScopeDocuments(db: Db, user: AuthUser | null, scope: AskDocumentScopeV1): Promise<Set<string>> {
  const current = (await resolveAskScopeDocuments(db, user, scope.documents.map((doc) => doc.id)));
  const versions = new Map(current.map((doc) => [doc.id, doc.version]));
  if (scope.documents.length === 0 || scope.documents.some((doc) => versions.get(doc.id) !== doc.version)) {
    throw new AppError('invalid_argument', '选定资料已失效、版本变化或不可检索。请重新选择资料，或主动改为全库检索。');
  }
  return new Set(versions.keys());
}
