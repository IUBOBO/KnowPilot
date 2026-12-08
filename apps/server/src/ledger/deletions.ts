import { cursorColumn } from '../db/dialect.ts';
import { withWriteTransaction } from '../db/index.ts';
import { randomUUID } from 'node:crypto';
import { AppError, hasPermission, type AuthUser, type LedgerDeletion, type LedgerRecordKind, type ListLedgerDeletionsResponse } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';

// Identifiers come only from this map, never from request input.
const RECORDS = {
  submission: { table: 'submissions', title: 'title', recorder: 'user_id' },
  patent: { table: 'patents', title: 'name', recorder: 'created_by' },
  thesis: { table: 'theses', title: "COALESCE(title, author_name || '的大论文')", recorder: 'created_by' },
} as const;

export async function deleteLedgerRecord(db: Db, kind: LedgerRecordKind, id: string, actor: AuthUser, now: string) {
  const { table, title, recorder } = RECORDS[kind];
  return await withWriteTransaction(db, async () => {
    const row = (await db.prepare(`SELECT ${title} AS title, ${recorder} AS recorder FROM ${table}
      WHERE id = ? AND deleted_at IS NULL`).get(id)) as { title: string; recorder: string | null } | undefined;
    if (row === undefined) throw new AppError('not_found', '没有这条台账记录。');
    if (row.recorder !== actor.id && !hasPermission(actor.role, 'ledger.delete.all')) {
      throw new AppError('permission_denied', '只能删除自己录入的记录。');
    }
    (await db.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ?`).run(now, id));
    (await db.prepare(`INSERT INTO ledger_deletions
      (id, kind, record_id, title, deleted_at, deleted_by, deleted_by_name)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), kind, id, row.title, now, actor.id, actor.displayName));

    return { id, title: row.title };
  });
}

export async function listLedgerDeletions(db: Db, limit: number, before: number | null): Promise<ListLedgerDeletionsResponse> {
  const rows = (await db.prepare(`SELECT ${cursorColumn(db)} AS cursor, id, kind, title, deleted_at AS "deletedAt",
    deleted_by_name AS "deletedByName", restored_at AS "restoredAt" FROM ledger_deletions
    WHERE (CAST(? AS TEXT) IS NULL OR ${cursorColumn(db)} < ?) ORDER BY ${cursorColumn(db)} DESC LIMIT ?`)
    .all(before, before, limit + 1)) as unknown as (LedgerDeletion & { cursor: number })[];
  return {
    items: rows.slice(0, limit).map(({ cursor: _cursor, ...item }) => item),
    nextCursor: rows.length > limit ? rows[limit - 1]!.cursor : null,
  };
}

export async function restoreLedgerRecord(db: Db, deletionId: string, actorId: string, now: string): Promise<void> {
  await withWriteTransaction(db, async () => {
    const row = (await db.prepare('SELECT kind, record_id FROM ledger_deletions WHERE id = ? AND restored_at IS NULL')
      .get(deletionId)) as { kind: LedgerRecordKind; record_id: string } | undefined;
    if (row === undefined || (await db.prepare(`UPDATE ${RECORDS[row.kind].table} SET deleted_at = NULL
      WHERE id = ? AND deleted_at IS NOT NULL`).run(row.record_id)).changes !== 1) {
      throw new AppError('not_found', '这条删除记录已恢复或不存在。');
    }
    (await db.prepare('UPDATE ledger_deletions SET restored_at = ?, restored_by = ? WHERE id = ?').run(now, actorId, deletionId));

  });
}
