/** Reproduce #119 through the real deletion service; EBUSY is injected, not a Windows device test. */
import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from '../../db/index.ts';
import { deleteDocument, getDocumentDeletion, resumeDocumentDeletions } from '../../documents/delete.ts';
import { searchDocuments } from '../../documents/search.ts';
import { invalidateVectorCache, rankChunksWithVector, saveEmbeddings } from '../../documents/vector.ts';
import { offlineConfig } from './setup.ts';
import { seedMaterials } from './setup.ts';

export async function checkLegacyDeletion(root: string): Promise<{ issue: number; blockedUnlinks: number; retryIndexReloads: number; status: string }> {
  const cfg = offlineConfig(root);
  mkdirSync(cfg.uploadDir, { recursive: true });
  const file = join(cfg.uploadDir, 'busy.txt');
  const keptFile = join(cfg.uploadDir, 'kept.txt');
  writeFileSync(file, 'Synthetic original');
  writeFileSync(keptFile, 'Keep this original');
  const canonicalFile = realpathSync.native(file);
  const { db } = openDb(cfg.dbPath);
  const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
  const originalUnlink = fs.unlinkSync;
  const originalPrepare = db.prepare.bind(db);
  let blocked = true, blockedUnlinks = 0, indexLoads = 0;
  try {
    (await seedMaterials(db));
    (await db.prepare('UPDATE documents SET source_path=? WHERE id=?').run('uploads/busy.txt', 'D1'));
    (await db.prepare('UPDATE documents SET source_path=? WHERE id=?').run('uploads/kept.txt', 'D2'));
    (await saveEmbeddings(db, 'pi-fixture', [
      { chunkId: 'D1:0', vec: new Float32Array([1, 0]) },
      { chunkId: 'D2:0', vec: new Float32Array([0, 1]) },
    ], 2, '2026-12-04T00:00:00Z'));
    db.prepare = (sql: string) => {
      if (sql === 'SELECT chunk_id, dim, vec FROM chunk_embeddings WHERE model = ?') indexLoads += 1;
      return originalPrepare(sql);
    };
    fs.unlinkSync = (path) => {
      if (String(path) === canonicalFile && blocked) {
        blockedUnlinks += 1;
        throw Object.assign(new Error('Synthetic Windows-like file occupancy'), { code: 'EBUSY' });
      }
      return originalUnlink(path);
    };
    syncBuiltinESMExports();
    invalidateVectorCache();
    const rank = async () => (await rankChunksWithVector(db, 'pi-fixture', [1, 0], 10)).map((hit) => hit.chunkId);
    assert.deepEqual((await rank()), ['D1:0', 'D2:0']);
    assert.equal((await deleteDocument(db, cfg, 'D1')).status, 'cleanup');
    assert.equal((await db.prepare('SELECT id FROM documents WHERE id=?').get('D1')), undefined);
    assert.deepEqual((await rank()), ['D2:0'], 'Deleted source is absent while remaining vector is available');
    const lexical = await searchDocuments(db, cfg, { query: 'SYNTH202601', mode: 'keyword', limit: 8 });
    assert.ok(lexical.hits.length > 0, 'The control source still matches the same query');
    assert.ok(lexical.hits.every((hit) => hit.documentId !== 'D1'), 'Deleted document cannot appear in lexical search');
    const beforeRetries = indexLoads;
    for (let i = 0; i < 2; i += 1) {
      (await db.prepare('UPDATE document_deletion_requests SET retry_after=0 WHERE document_id=?').run('D1'));
      (await resumeDocumentDeletions(db, cfg));
      assert.equal((await getDocumentDeletion(db, 'D1'))?.status, 'cleanup');
      assert.deepEqual((await rank()), ['D2:0']);
    }
    assert.equal(indexLoads - beforeRetries, 0, 'Filesystem retries must not invalidate unchanged vector data');
    blocked = false;
    (await db.prepare('UPDATE document_deletion_requests SET retry_after=0 WHERE document_id=?').run('D1'));
    (await resumeDocumentDeletions(db, cfg));
    assert.equal((await getDocumentDeletion(db, 'D1')), null);
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(keptFile), true);
    assert.deepEqual((await rank()), ['D2:0']);
    assert.equal(indexLoads - beforeRetries, 0);
    assert.equal(blockedUnlinks, 3);
    return { issue: 119, blockedUnlinks, retryIndexReloads: 0, status: 'PASS_INJECTED_EBUSY' };
  } finally {
    fs.unlinkSync = originalUnlink;
    syncBuiltinESMExports();
    db.prepare = originalPrepare;
    invalidateVectorCache();
    (await db.close());
  }
}
