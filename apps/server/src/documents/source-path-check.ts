import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../app.ts';
import { createLabModels } from '../agent/models.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { loadConfig } from '../config.ts';
import { openDb } from '../db/index.ts';
import { startDocumentIngestWorker } from './ingest-worker.ts';
import { setTimeout as delay } from 'node:timers/promises';

const root = mkdtempSync(join(tmpdir(), 'kp-source-root-'));
const originalRoot = join(root, 'original');
const uploadDir = join(originalRoot, 'data', 'uploads');
mkdirSync(uploadDir, { recursive: true });
const dbPath = join(root, 'business.sqlite');
let { db, migration } = openDb(dbPath);
const at = new Date().toISOString();
(await db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES('owner','owner','fixture','admin','unused',?,?)").run(at, at));
const cookie = SESSION_COOKIE + '=' + (await createSession(db, { userId: 'owner', now: new Date(), idleDays: 1, maxDays: 1, ip: null, userAgent: null })).token;
const bytes = Buffer.from('%PDF-1.4\nsynthetic original\n%%EOF');
writeFileSync(join(uploadDir, 'legacy.pdf'), bytes);
writeFileSync(join(root, 'outside.pdf'), 'outside boundary');
const insert = db.prepare("INSERT INTO documents(id,material,title,source_path,content_hash,status,created_at,file_name,index_version) VALUES(?,'paper',?, ?,?,'ready',?, 'fixture.pdf',1)");
for (const [id, path] of [['legacy', 'data/uploads/legacy.pdf'], ['absolute', join(uploadDir, 'legacy.pdf')], ['missing', 'data/uploads/missing.pdf'], ['unsafe', join(root, 'outside.pdf')]]) {
  (await insert.run(id!, id!, path!, id!, at));
}
const models = createLabModels();
models.streamSimple = () => { throw new Error('Unexpected model call'); };
models.completeSimple = async () => { throw new Error('Unexpected model call'); };
const configFor = (repoRoot: string) => ({ ...loadConfig(), repoRoot, documentSourceRoot: originalRoot, dbPath, uploadDir,
  dataRoot: join(root, 'datasets'), embedModelDir: join(root, 'no-model'), deepseekApiKey: undefined, ocrEnabled: false, rerankEnabled: false });
try {
  for (const repoRoot of [join(root, 'checkout-a'), join(root, 'checkout-b')]) {
    const config = configFor(repoRoot);
    const app = (await createApp({ db, config, models, schemaVersion: migration.toVersion, startedAt: Date.now() }));
    const get = (id: string, session = cookie) => app.request('/api/v1/documents/' + id + '/file', { headers: { cookie: session } });
    for (const id of ['legacy', 'absolute']) {
      const response = await get(id);
      assert.equal(response.status, 200, 'existing original must survive a changed code directory');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    }
    assert.equal((await get('legacy', '')).status, 401);
    assert.equal((await get('missing')).status, 404);
    const unsafe = await get('unsafe');
    assert.equal(unsafe.status, 500);
    assert(unsafe.headers.get('x-request-id'));
    assert(!(await unsafe.text()).includes(root));
    const form = new FormData();
    const content = 'isolated-source-root-' + repoRoot;
    form.set('file', new File([content], 'new.txt'));
    form.set('material', 'paper'); form.set('consentConfirmed', 'true');
    const uploaded = await app.request('/api/v1/documents', { method: 'POST', body: form, headers: { cookie } });
    assert.equal(uploaded.status, 201);
    const result = await uploaded.json() as { document: { id: string } };
    const source = (await db.prepare('SELECT source_path FROM documents WHERE id=?').get(result.document.id))?.source_path;
    assert.equal(typeof source, 'string');
    assert.equal(readFileSync(resolve(originalRoot, String(source)), 'utf8'), content);
    const stop = startDocumentIngestWorker(db, config);
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        if ((await db.prepare('SELECT status FROM documents WHERE id=?').get(result.document.id))?.status === 'ready') break;
        await delay(50);
      }
    } finally { await stop(); }
    assert.equal((await db.prepare('SELECT status FROM documents WHERE id=?').get(result.document.id))?.status, 'ready');
    assert.equal((await get(result.document.id)).status, 200);
    const deleted = await app.request('/api/v1/documents/' + result.document.id, { method: 'DELETE', headers: { cookie } });
    assert.equal(deleted.status, 200);
    (await db.close()); ({ db, migration } = openDb(dbPath));
  }
  assert.deepEqual(readFileSync(join(uploadDir, 'legacy.pdf')), bytes);
  console.log('PASS changed code roots, historical/absolute paths, new upload/ingest/delete, restart, missing/unsafe paths and anonymous access; no model calls.');
} finally {
  (await db.close());
  assert.equal(dirname(resolve(root)), resolve(tmpdir()));
  assert(root.includes('kp-source-root-'));
  rmSync(root, { recursive: true, force: true });
}
