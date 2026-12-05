import { resolveDocumentSource } from './source-path.ts';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { AppError, type DocumentIngestJob, type DocumentIngestStatus, type IngestReport, type UploadDocumentResponse } from '@knowpilot/shared';
import { embeddingModelKey, type AppConfig } from '../config.ts';
import { withWriteTransaction, type Db } from '../db/index.ts';
import { assertDocumentAvailable } from './delete.ts';
import { findByContentHash, getDocumentSummary } from './repo.ts';
import { prepareDocumentUpload, type UploadInput } from './upload.ts';

export const DOCUMENT_INGEST_CONCURRENCY = 2;
const LEASE_MS = 30_000;

type JobRow = Omit<DocumentIngestJob, 'ingest'> & { report: string | null };
const SELECT_RECEIPTS = `
  SELECT r.id AS jobId, r.document_id AS documentId, r.file_name AS fileName,
         j.status, j.updated_at AS updatedAt, j.error, j.report_json AS report
    FROM document_ingest_receipts r JOIN document_ingest_jobs j USING (document_id)
   WHERE r.owner_id = ?`;

function jobFromRow({ report, ...job }: JobRow): DocumentIngestJob {
  return { ...job, ingest: report === null ? null : JSON.parse(report) as IngestReport };
}

export function getDocumentIngestJob(db: Db, ownerId: string, jobId: string): DocumentIngestJob {
  const row = db.prepare(SELECT_RECEIPTS + ' AND r.id = ?').get(ownerId, jobId) as JobRow | undefined;
  if (row === undefined) throw new AppError('not_found', '没有这个解析任务。');
  return jobFromRow(row);
}

export function listDocumentIngestJobs(db: Db, ownerId: string): DocumentIngestJob[] {
  const rows = db.prepare(SELECT_RECEIPTS + `
    ORDER BY (j.status IN ('QUEUED','PROCESSING','INDEXING')) DESC, r.created_at DESC, r.id`
  ).all(ownerId) as unknown as JobRow[];
  return rows.map(jobFromRow);
}

export async function enqueueDocumentUpload(
  db: Db, cfg: AppConfig, input: UploadInput & { uploadedBy: string },
): Promise<UploadDocumentResponse> {
  const prepared = await prepareDocumentUpload(cfg, input);
  const model = embeddingModelKey(cfg);
  return withWriteTransaction(db, () => {
    const existing = findByContentHash(db, prepared.contentHash, model);
    const documentId = existing?.id ?? prepared.id;
    assertDocumentAvailable(db, documentId);
    const now = new Date().toISOString();
    if (existing === undefined) {
      prepared.storeOriginal();
      prepared.insert(db);
    } else if (existing.status !== 'ready' &&
        (!existing.source_path || !existsSync(resolveDocumentSource(cfg, existing.source_path))) &&
        db.prepare('SELECT 1 FROM document_ingest_leases WHERE document_id = ? AND expires_at > ?')
          .get(documentId, Date.now()) === undefined) {
      // Re-upload can restore a missing original before the user retries parsing it.
      prepared.storeOriginal();
      db.prepare('UPDATE documents SET source_path = ? WHERE id = ?').run(prepared.sourcePath, documentId);
    }
    db.prepare(`
      INSERT INTO document_ingest_jobs (document_id, status, queued_at, updated_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(document_id) DO NOTHING`
    ).run(documentId, existing?.status === 'ready' ? 'COMPLETED' : 'QUEUED', now, now);
    const receipt = db.prepare(`
      INSERT INTO document_ingest_receipts (id, document_id, owner_id, file_name, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(owner_id, document_id, file_name) DO UPDATE SET file_name = excluded.file_name
      RETURNING id`
    ).get(randomUUID(), documentId, input.uploadedBy, prepared.fileName, now) as { id: string };
    const document = getDocumentSummary(db, documentId, model);
    if (document === null) throw new AppError('internal', '文档刚写入却查不到。');
    return {
      document, duplicated: existing !== undefined, ingest: null,
      job: getDocumentIngestJob(db, input.uploadedBy, receipt.id),
    };
  });
}

export function retryDocumentIngestJob(db: Db, ownerId: string, jobId: string): DocumentIngestJob {
  return withWriteTransaction(db, () => {
    const job = getDocumentIngestJob(db, ownerId, jobId);
    assertDocumentAvailable(db, job.documentId);
    if (job.status === 'QUEUED' || job.status === 'PROCESSING' || job.status === 'INDEXING') return job;
    if (job.status !== 'FAILED') {
      throw new AppError('invalid_argument', '只有失败的解析任务可以重试。', { httpStatus: 409 });
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE document_ingest_jobs SET status = 'QUEUED', queued_at = ?, updated_at = ?,
      error = NULL, report_json = NULL WHERE document_id = ?`).run(now, now, job.documentId);
    return getDocumentIngestJob(db, ownerId, jobId);
  });
}

export interface DocumentIngestLease {
  owned(): boolean;
  validate(): void;
  renew(): boolean;
  release(): void;
}

function acquireDocumentLease(db: Db, documentId: string, now: number): DocumentIngestLease | undefined {
  const token = randomUUID();
  const acquired = db.prepare(`
    INSERT INTO document_ingest_leases (document_id, token, expires_at) VALUES (?, ?, ?)
    ON CONFLICT(document_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE expires_at <= ?`
  ).run(documentId, token, now + LEASE_MS, now);
  if (acquired.changes === 0) return undefined;
  const owned = () => db.prepare(`SELECT 1 FROM document_ingest_leases
    WHERE document_id = ? AND token = ? AND expires_at > ?
      AND document_id NOT IN (SELECT document_id FROM document_deletion_requests)`).get(documentId, token, Date.now()) !== undefined;
  return {
    owned,
    validate() {
      if (!owned()) {
        throw new AppError('invalid_argument', '解析任务已失去执行权，请查看后台任务状态。', { httpStatus: 409 });
      }
    },
    renew() {
      const now = Date.now();
      return db.prepare(`UPDATE document_ingest_leases SET expires_at = ?
        WHERE document_id = ? AND token = ? AND expires_at > ?`).run(now + LEASE_MS, documentId, token, now).changes === 1;
    },
    release() {
      db.prepare('DELETE FROM document_ingest_leases WHERE document_id = ? AND token = ?').run(documentId, token);
    },
  };
}

export async function withDocumentIngestLease<T>(lease: DocumentIngestLease, run: () => Promise<T>): Promise<T> {
  const heartbeat = setInterval(() => {
    try {
      if (!lease.renew()) clearInterval(heartbeat);
    } catch (error) {
      console.error('文档解析续约失败', error);
    }
  }, LEASE_MS / 3).unref();
  try {
    return await run();
  } finally {
    clearInterval(heartbeat);
    lease.release();
  }
}

export function acquireDirectIngestLease(db: Db, documentId: string): DocumentIngestLease {
  return withWriteTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM documents WHERE id = ?').get(documentId) === undefined) {
      throw new AppError('not_found', '没有这份文档。');
    }
    assertDocumentAvailable(db, documentId);
    const queued = db.prepare(`SELECT 1 FROM document_ingest_jobs
      WHERE document_id = ? AND status IN ('QUEUED','PROCESSING','INDEXING')`).get(documentId);
    const lease = queued === undefined ? acquireDocumentLease(db, documentId, Date.now()) : undefined;
    if (lease === undefined) {
      throw new AppError('invalid_argument', '这份文档已有排队或正在执行的解析任务。', { httpStatus: 409 });
    }
    return lease;
  });
}

export function claimDocumentIngestJob(db: Db): { documentId: string; lease: DocumentIngestLease } | undefined {
  return withWriteTransaction(db, () => {
    const now = Date.now();
    const active = db.prepare(`SELECT count(*) AS n FROM document_ingest_jobs j
      JOIN document_ingest_leases l USING (document_id)
      WHERE j.status IN ('PROCESSING','INDEXING') AND l.expires_at > ?`).get(now) as { n: number };
    if (active.n >= DOCUMENT_INGEST_CONCURRENCY) return undefined;
    const job = db.prepare(`SELECT j.document_id FROM document_ingest_jobs j
      LEFT JOIN document_ingest_leases l USING (document_id)
      WHERE j.status IN ('QUEUED','PROCESSING','INDEXING') AND coalesce(l.expires_at, 0) <= ?
        AND j.document_id NOT IN (SELECT document_id FROM document_deletion_requests)
      ORDER BY j.queued_at, j.rowid LIMIT 1`).get(now) as { document_id: string } | undefined;
    if (job === undefined) return undefined;
    const documentId = job.document_id;
    const lease = acquireDocumentLease(db, documentId, now);
    if (lease === undefined) return undefined;
    db.prepare("UPDATE document_ingest_jobs SET status = 'PROCESSING', updated_at = ? WHERE document_id = ?")
      .run(new Date(now).toISOString(), documentId);
    return { documentId, lease };
  });
}

export function updateDocumentIngestJob(
  db: Db, documentId: string, status: DocumentIngestStatus, error: string | null = null, ingest: IngestReport | null = null,
): void {
  db.prepare(`UPDATE document_ingest_jobs SET status = ?, updated_at = ?, error = ?, report_json = ?
    WHERE document_id = ?`).run(status, new Date().toISOString(), error, ingest === null ? null : JSON.stringify(ingest), documentId);
}

export function updateLeasedIngestJob(
  db: Db, documentId: string, lease: DocumentIngestLease, status: 'INDEXING' | 'FAILED',
  error: string | null = null, ingest: IngestReport | null = null,
): void {
  withWriteTransaction(db, () => {
    if (lease.owned()) updateDocumentIngestJob(db, documentId, status, error, ingest);
  });
}

export function finishDirectIngestJob(db: Db, documentId: string, report: IngestReport): void {
  if (db.prepare("SELECT 1 FROM document_ingest_jobs WHERE document_id = ? AND status IN ('QUEUED','FAILED')").get(documentId) !== undefined) {
    updateDocumentIngestJob(db, documentId, 'COMPLETED', null, report);
  }
}
