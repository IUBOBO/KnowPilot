import {forPendingActors} from '../db/worker-context.ts';
import {PgDatabase} from '../db/pg-database.ts';
import {workspaceRagProfile} from '../retrieval/profile.ts';
import {processRagIngest} from './parse-jobs.ts';
import { AppError } from '@knowpilot/shared';
import { findUserById, toAuthUser } from '../auth/users.ts';
import { embeddingModelKey, type AppConfig } from '../config.ts';
import type { Db } from '../db/index.ts';
import { recordDocumentDiscovery } from '../knowledge/discovery.ts';
import { resumeDocumentDeletions } from './delete.ts';
import { ingestDocument } from './ingest.ts';
import {
  claimDocumentIngestJob, DOCUMENT_INGEST_CONCURRENCY, updateDocumentIngestJob,
  updateLeasedIngestJob, withDocumentIngestLease,
} from './ingest-jobs.ts';
import { getDocumentSummary } from './repo.ts';

export function startDocumentIngestWorker(db: Db, cfg: AppConfig): () => Promise<void> {
  const running = new Set<Promise<void>>();
  const model = embeddingModelKey(cfg);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;

  async function poll() {
    if (stopped) return;
    try {
      await forPendingActors(db,'documents',async()=>{
      (await resumeDocumentDeletions(db, cfg));
      while (running.size < DOCUMENT_INGEST_CONCURRENCY) {
        const job = (await claimDocumentIngestJob(db));
        if (job === undefined) break;
        const { documentId, lease } = job;
        const pending = withDocumentIngestLease(lease, async () => {
          try {
            const explicitRag=db instanceof PgDatabase&&(await db.postgres.query<{rag_request_id:string|null}>('SELECT rag_request_id FROM document_ingest_jobs WHERE document_id=$1',[documentId]))[0]?.rag_request_id;
            if(db instanceof PgDatabase&&(explicitRag||(await workspaceRagProfile(db))==='rag-v2')){
              await processRagIngest(db,cfg,documentId,lease);return;
            }
            const report = await ingestDocument(db, cfg, documentId, undefined, {
              lease,
              indexing: async () => (await updateLeasedIngestJob(db, documentId, lease, 'INDEXING')),
              complete: async (result) => (await updateDocumentIngestJob(db, documentId, 'COMPLETED', null, result)),
            });
            if (report.chunkCount === 0) {
              const message = report.warnings[0] ?? '这份文件没有可检索的正文。';
              (await updateLeasedIngestJob(db, documentId, lease, 'FAILED', message, report));
              return;
            }
          } catch (error) {
            const message = error instanceof AppError ? error.message : '解析或索引失败，请重试。';
            console.error('文档解析失败', documentId, error);
            (await updateLeasedIngestJob(db, documentId, lease, 'FAILED', message));
            return;
          }

          try {
            const row = (await db.prepare('SELECT uploaded_by FROM documents WHERE id = ?').get(documentId));
            const owner = typeof row?.uploaded_by === 'string' ? (await findUserById(db, row.uploaded_by)) : undefined;
            const document = (await getDocumentSummary(db, documentId, model));
            if (owner?.status === 'active' && document?.firstChunkId != null) {
              (await recordDocumentDiscovery(db, toAuthUser(owner), documentId, document.firstChunkId, document.indexVersion));
            }
          } catch (error) {
            console.warn('文档发现记录失败', error);
          }
        }).catch((error: unknown) => console.error('文档解析任务未能更新', documentId, error))
          .finally(() => running.delete(pending));
        running.add(pending);
      }
      });
    } catch (error) {
      console.error('文档解析任务领取失败', error);
    } finally {
      timer = setTimeout(poll, 500).unref();
    }
  }

  timer = setTimeout(poll, 0).unref();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await Promise.all(running);
  };
}
