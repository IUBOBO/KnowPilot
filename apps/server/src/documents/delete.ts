import { cursorColumn } from '../db/dialect.ts';
import { PgDatabase } from '../db/pg-database.ts';
import { resolveDocumentSource } from './source-path.ts';
import { lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { AppError, type DocumentDeletionResult } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import { withWriteTransaction, type Db } from '../db/index.ts';
import { isInside } from '../paths.ts';
import { invalidateVectorCache } from './vector.ts';
import { withOriginalTransaction } from './upload.ts';

interface Original { title: string; source_path: string | null }
function conflict(message: string): AppError {
  return new AppError('invalid_argument', message, { httpStatus: 409 });
}

export async function assertDocumentAvailable(db: Db, id: string): Promise<void> {
  if ((await pending(db, id))) throw conflict('这份文档正在删除，请刷新列表。');
}

async function pending(db: Db, id: string): Promise<Original | undefined> {
  return (await db.prepare('SELECT title, source_path FROM document_deletion_requests WHERE document_id = ?').get(id)) as Original | undefined;
}

async function pendingForActor(db: Db, id: string): Promise<Original | undefined> {
  if (!(db instanceof PgDatabase)) return pending(db, id);
  return (await db.postgres.query<Original & Record<string,unknown>>(
    'SELECT title,source_path FROM document_deletion_requests WHERE document_id=$1 AND actor_id=knowpilot.current_user_id()', [id]))[0];
}

function actualPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return path;
    throw error;
  }
}

function originalPath(cfg: AppConfig, source: string | null): string | null {
  if (!source) return null;
  const path = resolveDocumentSource(cfg, source);
  const root = resolve(cfg.uploadDir);
  const unsafe = () => conflict('原件路径不属于知识库上传目录，无法安全删除。');
  // Both supported upload formats (hash and staged UUID) store originals directly in uploadDir.
  if (relative(root, dirname(path)) !== '' || /[:]/u.test(relative(root, path))) throw unsafe();
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw unsafe();
  const real = actualPath(path);
  const protectedDirs = [cfg.dataRoot, join(cfg.repoRoot, 'data/datasets'), join(cfg.repoRoot, 'data/ledger-imports')];
  if (relative(actualPath(root), dirname(real)) !== '' || protectedDirs.some((dir) => isInside(actualPath(dir), real))) throw unsafe();
  return real;
}

export async function getDocumentDeletion(db: Db, id: string): Promise<DocumentDeletionResult | null> {
  const row = await pendingForActor(db, id);
  if (!row) return null;
  const exists = (await db.prepare('SELECT 1 FROM documents WHERE id = ?').get(id));
  return { documentId: id, title: row.title, status: exists ? 'stopping' : 'cleanup' };
}

async function finishDeletion(db: Db, cfg: AppConfig, id: string, original: Original): Promise<DocumentDeletionResult> {
  // Commit removal of search data before touching the filesystem. The intent survives a crash in between.
  const stopped = (await withWriteTransaction(db, async () => {
    if (!(await pending(db, id))) return 'unchanged';
    const running = (await db.prepare('SELECT 1 FROM document_ingest_leases WHERE document_id = ? AND expires_at > ?').get(id, Date.now()));
    if (running) return false;
    if ((await db.prepare('SELECT 1 FROM knowledge_entries WHERE document_id = ?').get(id))) {
      throw conflict('此文档来自知识沉淀，请通过知识撤回流程处理。');
    }
    if (db instanceof PgDatabase) {
      // Archives have no FK and their RLS predicate still needs the document row during cleanup.
      await db.prepare('DELETE FROM archived_doc_chunks WHERE doc_id = ?').run(id);
    }
    return (await db.prepare('DELETE FROM documents WHERE id = ?').run(id)).changes ? 'deleted' : 'unchanged';
  }));
  const result = { documentId: id, title: original.title };
  if (!stopped) return { ...result, status: 'stopping' };
  if (stopped === 'deleted') invalidateVectorCache();
  try {
    const file = original.source_path ?? id;
    (await withOriginalTransaction(db, basename(file,extname(file)), async () => {
      if (!(await pending(db, id))) return;
      const path = originalPath(cfg, original.source_path);
      if (path !== null) {
        const others = db instanceof PgDatabase ? [] : (await db.prepare('SELECT DISTINCT source_path FROM documents WHERE source_path IS NOT NULL').all());
        const shared = db instanceof PgDatabase
          ? (await db.postgres.query<{used:boolean}>('SELECT knowpilot.original_in_use($1) AS used',[original.source_path]))[0]?.used
          : others.some(({ source_path }) => typeof source_path === 'string' && relative(path, actualPath(resolveDocumentSource(cfg, source_path))) === '');
        if (!shared) unlinkSync(path);
      }
      (await db.prepare('DELETE FROM document_deletion_requests WHERE document_id = ?').run(id));
    }));
  } catch (error) {
    (await db.prepare('UPDATE document_deletion_requests SET retry_after = ? WHERE document_id = ?').run(Date.now() + 5000, id));
    console.warn('文档原件清理待重试', id, (error as NodeJS.ErrnoException).code);
    return { ...result, status: 'cleanup' };
  }
  return { ...result, status: 'deleted' };
}

export async function deleteDocument(db: Db, cfg: AppConfig, id: string): Promise<DocumentDeletionResult> {
  const original = (await withWriteTransaction(db, async () => {
    const prior = await pendingForActor(db, id);
    if (prior) return prior;
    const scope = db instanceof PgDatabase ? 'AND workspace_id=knowpilot.current_workspace_id() FOR UPDATE' : '';
    const row = (await db.prepare(`SELECT title, source_path FROM documents WHERE id = ? ${scope}`).get(id)) as Original | undefined;
    if (!row) throw new AppError('not_found', '这份文档不存在或已删除。');
    if ((await db.prepare('SELECT 1 FROM knowledge_entries WHERE document_id = ?').get(id))) {
      throw conflict('此文档来自知识沉淀，请通过知识撤回流程处理。');
    }
    originalPath(cfg, row.source_path);
    (await db.prepare('INSERT INTO document_deletion_requests(document_id, title, source_path) VALUES (?, ?, ?)').run(id, row.title, row.source_path));
    if(db instanceof PgDatabase){
      const source=(await db.postgres.query<{current_revision:number}>('SELECT current_revision FROM platform_sources WHERE id=$1',[id]))[0];
      if(source)await db.postgres.query('SELECT knowpilot.withdraw_source($1,$2,true)',[id,source.current_revision]);
    }
    return row;
  }));
  return (await finishDeletion(db, cfg, id, original));
}

export async function resumeDocumentDeletions(db: Db, cfg: AppConfig): Promise<void> {
  const actor = db instanceof PgDatabase ? 'AND actor_id=knowpilot.current_user_id()' : '';
  const rows = (await db.prepare(`SELECT document_id, title, source_path FROM document_deletion_requests
    WHERE retry_after <= ? ${actor} AND document_id NOT IN (SELECT document_id FROM document_ingest_leases WHERE expires_at > ?)
    ORDER BY ${cursorColumn(db)} LIMIT 10`).all(Date.now(), Date.now())) as unknown as (Original & { document_id: string })[];
  for (const row of rows) {
    try {
      (await finishDeletion(db, cfg, row.document_id, row));
    } catch (error) {
      // One temporarily blocked deletion must not stall the rest of the ingest queue.
      (await db.prepare('UPDATE document_deletion_requests SET retry_after = ? WHERE document_id = ?').run(Date.now() + 5000, row.document_id));
      console.warn('文档删除待重试', row.document_id, (error as NodeJS.ErrnoException).code);
    }
  }
}
