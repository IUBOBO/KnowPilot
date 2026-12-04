import { resolveDocumentSource } from './source-path.ts';
import { lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { AppError, type DocumentDeletionResult } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import { withWriteTransaction, type Db } from '../db/index.ts';
import { isInside } from '../paths.ts';
import { invalidateVectorCache } from './vector.ts';

interface Original { title: string; source_path: string | null }
function conflict(message: string): AppError {
  return new AppError('invalid_argument', message, { httpStatus: 409 });
}

export function assertDocumentAvailable(db: Db, id: string): void {
  if (pending(db, id)) throw conflict('这份文档正在删除，请刷新列表。');
}

function pending(db: Db, id: string): Original | undefined {
  return db.prepare('SELECT title, source_path FROM document_deletion_requests WHERE document_id = ?').get(id) as Original | undefined;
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
  const real = actualPath(path);
  const protectedDirs = [cfg.dataRoot, join(cfg.repoRoot, 'data/datasets'), join(cfg.repoRoot, 'data/ledger-imports')];
  if (relative(actualPath(root), dirname(real)) !== '' || protectedDirs.some((dir) => isInside(actualPath(dir), real))) throw unsafe();
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw unsafe();
  return real;
}

export function getDocumentDeletion(db: Db, id: string): DocumentDeletionResult | null {
  const row = pending(db, id);
  if (!row) return null;
  const exists = db.prepare('SELECT 1 FROM documents WHERE id = ?').get(id);
  return { documentId: id, title: row.title, status: exists ? 'stopping' : 'cleanup' };
}

function finishDeletion(db: Db, cfg: AppConfig, id: string, original: Original): DocumentDeletionResult {
  // Commit removal of search data before touching the filesystem. The intent survives a crash in between.
  const stopped = withWriteTransaction(db, () => {
    if (!pending(db, id)) return 'unchanged';
    const running = db.prepare('SELECT 1 FROM document_ingest_leases WHERE document_id = ? AND expires_at > ?').get(id, Date.now());
    if (running) return false;
    if (db.prepare('SELECT 1 FROM knowledge_entries WHERE document_id = ?').get(id)) {
      throw conflict('此文档来自知识沉淀，请通过知识撤回流程处理。');
    }
    return db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes ? 'deleted' : 'unchanged';
  });
  const result = { documentId: id, title: original.title };
  if (!stopped) return { ...result, status: 'stopping' };
  if (stopped === 'deleted') invalidateVectorCache();
  try {
    withWriteTransaction(db, () => {
      if (!pending(db, id)) return;
      const path = originalPath(cfg, original.source_path);
      if (path !== null) {
        const others = db.prepare('SELECT DISTINCT source_path FROM documents WHERE source_path IS NOT NULL').all();
        const shared = others.some(({ source_path }) => typeof source_path === 'string' &&
          relative(path, actualPath(resolveDocumentSource(cfg, source_path))) === '');
        if (!shared) unlinkSync(path);
      }
      db.prepare('DELETE FROM document_deletion_requests WHERE document_id = ?').run(id);
    });
  } catch (error) {
    db.prepare('UPDATE document_deletion_requests SET retry_after = ? WHERE document_id = ?').run(Date.now() + 5000, id);
    console.warn('文档原件清理待重试', id, (error as NodeJS.ErrnoException).code);
    return { ...result, status: 'cleanup' };
  }
  return { ...result, status: 'deleted' };
}

export function deleteDocument(db: Db, cfg: AppConfig, id: string): DocumentDeletionResult {
  const original = withWriteTransaction(db, () => {
    const prior = pending(db, id);
    if (prior) return prior;
    const row = db.prepare('SELECT title, source_path FROM documents WHERE id = ?').get(id) as Original | undefined;
    if (!row) throw new AppError('not_found', '这份文档不存在或已删除。');
    if (db.prepare('SELECT 1 FROM knowledge_entries WHERE document_id = ?').get(id)) {
      throw conflict('此文档来自知识沉淀，请通过知识撤回流程处理。');
    }
    originalPath(cfg, row.source_path);
    db.prepare('INSERT INTO document_deletion_requests(document_id, title, source_path) VALUES (?, ?, ?)').run(id, row.title, row.source_path);
    return row;
  });
  return finishDeletion(db, cfg, id, original);
}

export function resumeDocumentDeletions(db: Db, cfg: AppConfig): void {
  const rows = db.prepare(`SELECT document_id, title, source_path FROM document_deletion_requests
    WHERE retry_after <= ? AND document_id NOT IN (SELECT document_id FROM document_ingest_leases WHERE expires_at > ?)
    ORDER BY rowid LIMIT 10`).all(Date.now(), Date.now()) as unknown as (Original & { document_id: string })[];
  for (const row of rows) {
    try {
      finishDeletion(db, cfg, row.document_id, row);
    } catch (error) {
      // One temporarily blocked deletion must not stall the rest of the ingest queue.
      db.prepare('UPDATE document_deletion_requests SET retry_after = ? WHERE document_id = ?').run(Date.now() + 5000, row.document_id);
      console.warn('文档删除待重试', row.document_id, (error as NodeJS.ErrnoException).code);
    }
  }
}
