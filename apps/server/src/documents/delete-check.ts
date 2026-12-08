import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DocumentDeletionResult, UploadDocumentResponse } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import { openDb, type Db } from '../db/index.ts';
import { deleteDocument, getDocumentDeletion, resumeDocumentDeletions } from './delete.ts';
import { ingestDocument } from './ingest.ts';
import { claimDocumentIngestJob, updateLeasedIngestJob, withDocumentIngestLease } from './ingest-jobs.ts';
import { rankChunksWithVector, saveEmbeddings } from './vector.ts';

export async function verifyDocumentDeletion({ db, config, first, corrupt, call, owner, admin, upload }: {
  db: Db; config: AppConfig; first: UploadDocumentResponse; corrupt: UploadDocumentResponse;
  owner: string; admin: string;
  call: (url: string, cookie?: string, init?: RequestInit) => Promise<Response> | Response;
  upload: (name: string, content: string) => Promise<UploadDocumentResponse>;
}) {
  const id = first.document.id;
  const url = (doc: string) => '/api/v1/documents/' + doc;
  const remove = (doc: string, cookie = admin) => call(url(doc), cookie, { method: 'DELETE' });
  const count = async (sql: string, key: string) => (await db.prepare(sql).get(key))?.n;
  const source = async (doc: string) => String((await db.prepare('SELECT source_path FROM documents WHERE id = ?').get(doc))?.source_path);
  const noRows = async (doc: string) => {
    for (const [table, column] of Object.entries({
      documents: 'id', doc_chunks: 'doc_id', archived_doc_chunks: 'doc_id', document_ingest_jobs: 'document_id',
      document_ingest_receipts: 'document_id', document_ingest_leases: 'document_id', document_deletion_requests: 'document_id',
    })) assert.equal((await count('SELECT count(*) n FROM ' + table + ' WHERE ' + column + ' = ?', doc)), 0, table);
  };
  assert.equal((await remove(id, owner)).status, 403);
  assert.equal((await remove(id, '')).status, 401);
  assert.equal((await remove('missing-id')).status, 404);
  assert.equal((await call(url(id) + '/deletion', owner)).status, 403);
  assert.equal((await call(url(id) + '/file', owner)).status, 200);
  const path = (await source(id));
  const original = resolve(config.repoRoot, path);
  const contents = readFileSync(original);
  const duplicate = 'shared-original';
  (await db.prepare(`INSERT INTO documents(id, material, title, source_path, content_hash, created_at)
    VALUES (?, 'paper', '另一份合成资料', ?, 'fixture', '2026-01-01')`).run(duplicate, path.replace(/[^/]+$/, './$&')));
  const chunk = String((await db.prepare('SELECT id FROM doc_chunks WHERE doc_id = ?').get(id))?.id);
  (await db.prepare(`INSERT INTO archived_doc_chunks(id,doc_id,ordinal,text,index_version,doc_title,material,archived_at)
    VALUES ('previous',?,0,'旧版正文',1,'旧标题','paper','2026-01-01')`).run(id));
  (await saveEmbeddings(db, 'synthetic', [{ chunkId: chunk, vec: new Float32Array([1, 0]) }], 2, '2026-01-01'));
  assert.equal((await rankChunksWithVector(db, 'synthetic', [1, 0], 1))[0]?.chunkId, chunk);
  const fts = 'SELECT count(*) n FROM doc_chunks_fts WHERE doc_chunks_fts MATCH ?';
  assert.equal((await count(fts, 'queuealphaprobe')), 1);
  const success = await remove(id);
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { documentId: id, title: first.document.title, status: 'deleted' });
  (await noRows(id));
  assert.equal((await count(fts, 'queuealphaprobe')), 0);
  assert.equal((await count('SELECT count(*) n FROM chunk_embeddings WHERE chunk_id = ?', chunk)), 0);
  assert.deepEqual((await rankChunksWithVector(db, 'synthetic', [1, 0], 1)), []);
  const search = await call('/api/v1/search?q=queuealphaprobe&mode=keyword', owner);
  assert.equal(search.status, 200);
  assert(!(await search.text()).includes(id));
  assert.equal((await call(url(id) + '/file', owner)).status, 404);
  assert.deepEqual(readFileSync(original), contents);
  assert.equal((await remove(duplicate)).status, 200);
  assert.equal(existsSync(original), false);
  assert.equal((await remove(corrupt.document.id)).status, 200);
  (await noRows(corrupt.document.id));
  console.log('PASS authorization, download/search before and after deletion, FTS, cached vector, archive, failed job and shared original');

  const queued = await upload('queued.txt', '排队中删除');
  assert.equal((await remove(queued.document.id)).status, 200);
  (await noRows(queued.document.id));
  const peer = openDb(config.dbPath).db;
  try {
    for (const stage of ['PROCESSING', 'INDEXING']) {
      const item = await upload(stage + '.txt', stage + ' 验证晚到的索引写入。');
      const doc = item.document.id;
      const job = (await claimDocumentIngestJob(db));
      assert(job && job.documentId === doc);
      const stop = async () => assert.equal((await deleteDocument(peer, config, doc)).status, 'stopping');
      const run = withDocumentIngestLease(job.lease, async () => (await ingestDocument(db, config, doc, undefined, {
        lease: job.lease,
        async indexing() {
          assert.equal(stage, 'INDEXING');
          (await updateLeasedIngestJob(db, doc, job.lease, 'INDEXING'));
          (await stop());
        },
        complete() { assert.fail('Late index write'); },
      })));
      if (stage === 'PROCESSING') (await stop());
      await assert.rejects(run, /失去执行权/);
      assert.equal((await claimDocumentIngestJob(peer)), undefined);
      assert.equal((await call(url(doc) + '/reindex', admin, { method: 'POST' })).status, 409);
      assert.equal((await count('SELECT count(*) n FROM doc_chunks WHERE doc_id = ?', doc)), 0);
      (await resumeDocumentDeletions(peer, config));
      (await noRows(doc));
      await assert.rejects(async () => (await job.lease.validate()), /失去执行权/);
    }
    const crashed = await upload('interrupted.txt', '进程中断时删除');
    const stale = (await claimDocumentIngestJob(peer));
    assert(stale && stale.documentId === crashed.document.id);
    assert.equal((await remove(stale.documentId)).status, 202);
    const progress = await (await call(url(stale.documentId) + '/deletion', admin)).json() as { pending: DocumentDeletionResult };
    assert.equal(progress.pending.status, 'stopping');
    (await db.prepare('UPDATE document_ingest_leases SET expires_at=0 WHERE document_id=?').run(stale.documentId));
    const restarted = openDb(config.dbPath).db;
    try { (await resumeDocumentDeletions(restarted, config)); } finally { (await restarted.close()); }
    (await noRows(stale.documentId));
    await assert.rejects(async () => (await stale.lease.validate()), /失去执行权/);
  } finally { (await peer.close()); }
  console.log('PASS queued cancellation, deletion during real extraction/indexing, expired worker, restart and no late writes');

  const knowledge = await upload('knowledge.txt', '知识撤回保护样本');
  (await db.prepare(`INSERT INTO knowledge_entries(id, kind, status, content, source_type, observed_at, group_id, document_id)
    VALUES ('protected', 'fact', 'active', '受保护的知识', 'manual', '2026-01-01', 'fixture', ?)`).run(knowledge.document.id));
  const protectedResponse = await remove(knowledge.document.id);
  assert.equal(protectedResponse.status, 409);
  assert.match(await protectedResponse.text(), /知识撤回/);
  assert.equal((await db.prepare("SELECT document_id FROM knowledge_entries WHERE status='active' AND id='protected'").get())?.document_id, knowledge.document.id);
  const unsafe = await upload('unsafe.txt', '边界样本');
  for (const dir of [config.dataRoot, join(config.repoRoot, 'data/ledger-imports')]) {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'protected.txt');
    writeFileSync(file, '保留');
    (await db.prepare('UPDATE documents SET source_path = ? WHERE id = ?').run(file, unsafe.document.id));
    assert.equal((await remove(unsafe.document.id)).status, 409);
    assert.equal(readFileSync(file, 'utf8'), '保留');
    assert.equal((await getDocumentDeletion(db, unsafe.document.id)), null);
  }
  const recover = await upload('cleanup.txt', '原件清理恢复');
  (await db.exec("CREATE TEMP TRIGGER pause_cleanup BEFORE DELETE ON document_deletion_requests BEGIN SELECT RAISE(ABORT,'simulated interruption'); END"));
  const partial = await remove(recover.document.id);
  assert.equal(partial.status, 202);
  assert.equal((await partial.json() as DocumentDeletionResult).status, 'cleanup');
  // The search entry is already gone. Repeated filesystem cleanup must not reload
  // the full embedding matrix on searches for unrelated documents.
  const keptChunk = 'cleanup-cache-retained-chunk';
  (await db.prepare("INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg) VALUES(?,?,0,?,'保留')")
    .run(keptChunk, knowledge.document.id, '保留的合成向量'));
  (await saveEmbeddings(db, 'cleanup-cache', [{chunkId:keptChunk, vec:new Float32Array([1,0])}], 2, '2026-01-01'));
  let matrixReads = 0;
  const measured = new Proxy(db,{get(target,key) {
    if(key==='prepare') return (sql:string)=>{
      if (/SELECT chunk_id, dim, vec FROM chunk_embeddings/i.test(sql)) matrixReads++;
      return target.prepare(sql);
    };
    return Reflect.get(target,key);
  }});
  for(let i=0;i<3;i++) {
    assert.equal((await rankChunksWithVector(measured,'cleanup-cache',[1,0],1))[0]?.chunkId,keptChunk);
    (await db.prepare('UPDATE document_deletion_requests SET retry_after=0 WHERE document_id=?').run(recover.document.id));
    (await resumeDocumentDeletions(db,config));
  }
  assert.equal(matrixReads,1,'disk cleanup retries must reuse the vector matrix');
  (await db.exec('DROP TRIGGER pause_cleanup'));
  (await db.prepare('UPDATE document_deletion_requests SET retry_after=0 WHERE document_id=?').run(recover.document.id));
  (await resumeDocumentDeletions(db, config));
  (await noRows(recover.document.id));
  console.log('PASS knowledge withdrawal protection, dataset/ledger originals protected and interrupted cleanup resumed');
}
