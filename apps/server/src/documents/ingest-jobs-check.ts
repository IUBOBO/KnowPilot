import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import type { DocumentIngestJob, ListDocumentIngestJobsResponse, UploadDocumentResponse } from '@knowpilot/shared';
import { createLabModels } from '../agent/models.ts';
import { createApp } from '../app.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { loadConfig } from '../config.ts';
import { openDb } from '../db/index.ts';
import { MIGRATIONS } from '../db/migrations.ts';
import { withdrawDocument } from '../knowledge/withdraw.ts';
import { claimDocumentIngestJob } from './ingest-jobs.ts';
import { verifyDocumentDeletion } from './delete-check.ts';
import { startDocumentIngestWorker } from './ingest-worker.ts';

const root = mkdtempSync(join(tmpdir(), 'knowpilot-ingest-jobs-'));
const path = join(root, 'fixture.sqlite');
const config = {
  ...loadConfig(), repoRoot: root, dbPath: path, uploadDir: join(root, 'uploads'), dataRoot: join(root, 'datasets'),
  deepseekApiKey: undefined, modelBaseUrl: undefined, embedModelDir: join(root, 'no-model'),
  ocrEnabled: false, rerankEnabled: false, rewriteEnabled: false, codeRoots: [],
};
const models = createLabModels();
models.streamSimple = () => { throw new Error('Unexpected external model call'); };
models.completeSimple = async () => { throw new Error('Unexpected external model call'); };
const at = new Date().toISOString();
const old = new DatabaseSync(path);
(await old.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)'));
for (const { version, name, sql } of MIGRATIONS.filter((migration) => migration.version <= 38)) {
  (await old.exec(sql));
  const checksum = createHash('sha256').update(sql.replace(/\s+/g, ' ').trim()).digest('hex');
  (await old.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?, ?)').run(version, name, checksum, at));
}
(await old.prepare("INSERT INTO documents (id, material, title, content_hash, status, created_at) VALUES ('legacy', 'paper', '旧资料', 'legacy-hash', 'ready', ?)").run(at));
await backup(old, join(root, 'v38.sqlite'));
(await old.close());
let { db, migration } = openDb(path);
const restored = new DatabaseSync(join(root, 'v38.sqlite'), { readOnly: true });
assert.equal((await restored.prepare('SELECT max(version) AS v FROM schema_migrations').get())?.v, 38);
assert.equal((await restored.prepare('SELECT title FROM documents WHERE id = ?').get('legacy'))?.title, '旧资料');
(await restored.close());
assert.deepEqual(migration.applied, MIGRATIONS.filter(({ version }) => version > 38).map(({ version, name }) => `v${version}:${name}`));
assert.equal((await db.prepare("SELECT title FROM documents WHERE id = 'legacy'").get())?.title, '旧资料');
console.log('PASS v38 backup, additive migrations, and existing records');

const addUser = db.prepare(`INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at)
  VALUES (?, ?, ?, ?, 'fixture', ?, ?)`);
(await addUser.run('owner', 'owner', '上传成员', 'member', at, at));
(await addUser.run('other', 'other', '另一用户', 'admin', at, at));
(await addUser.run('disabled', 'disabled', '禁用账号', 'member', at, at));
async function session(userId: string) {
  return SESSION_COOKIE + '=' + (await createSession(db, {
    userId, now: new Date(), idleDays: 1, maxDays: 1, ip: null, userAgent: null,
  })).token;
}
const owner = (await session('owner'));
const other = (await session('other'));
const disabled = (await session('disabled'));
(await db.exec("UPDATE users SET status = 'disabled' WHERE id = 'disabled'"));
const create = async () => (await createApp({ db, config, models, schemaVersion: migration.toVersion, startedAt: Date.now() }));
let app = (await create());
const endpoint = '/api/v1/document-ingest-jobs';
const call = (url: string, cookie = owner, init?: RequestInit) => app.request(url, { ...init, headers: { cookie } });
const upload = (name: string, content: string, cookie = owner, consent = true) => {
  const body = new FormData();
  body.set('file', new File([content], name));
  body.set('material', 'paper');
  if (consent) body.set('consentConfirmed', 'true');
  return call('/api/v1/documents', cookie, { method: 'POST', body });
};
const readJob = async (id: string) => (await call(endpoint + '/' + id)).json() as Promise<DocumentIngestJob>;
async function waitFor(predicate: () => Promise<boolean>) {
  const until = Date.now() + 10_000;
  while (!await predicate()) {
    if (Date.now() > until) throw new Error('Timed out waiting for the ingest worker');
    await delay(50);
  }
}
const terminal = ({ status }: DocumentIngestJob) => status === 'FAILED' || status === 'COMPLETED';
const entries = [
  ['alpha.txt', 'queuealphaprobe 已完成解析的合成文件可检索。'],
  ['missing.md', '# 合成材料\n\n重新放回原件后验证单项重试。'],
  ['invalid.pdf', 'This fixture is not a real PDF.'],
  ['delta.md', '# 第四份\n\n用于验证另一份文件不会随损坏文件失败。'],
  ['epsilon.txt', '第五份验证批量上传和后台解析。'],
] as const;
assert.equal((await upload('blocked.txt', '合成拒绝素材', owner, false)).status, 400);
assert.equal((await upload('blocked.txt', '合成拒绝素材', '')).status, 401);
assert.equal((await upload('blocked.txt', '合成拒绝素材', disabled)).status, 401);
assert.equal((await call(endpoint, '')).status, 401);
assert.equal((await db.prepare('SELECT count(*) AS n FROM document_ingest_jobs').get())?.n, 0);
const documents: UploadDocumentResponse[] = [];
for (const [name, content] of entries) {
  const response = await upload(name, content);
  assert.equal(response.status, 201);
  const receipt = await response.json() as UploadDocumentResponse;
  assert.equal(receipt.document.status, 'uploaded');
  assert.equal(receipt.document.firstChunkId, null);
  assert.equal(receipt.job.status, 'QUEUED');
  assert.equal(receipt.job.documentId, receipt.document.id);
  documents.push(receipt);
}
const [first, missing, corrupt, fourth, fifth] = documents as [
  UploadDocumentResponse, UploadDocumentResponse, UploadDocumentResponse, UploadDocumentResponse, UploadDocumentResponse,
];
assert.equal(new Set(documents.map((entry) => entry.job.jobId)).size, 5);
const duplicateResponse = await upload('other-name.txt', entries[0][1], other);
assert.equal(duplicateResponse.status, 200);
const duplicate = await duplicateResponse.json() as UploadDocumentResponse;
assert.equal(duplicate.document.id, first.document.id);
assert.notEqual(duplicate.job.jobId, first.job.jobId);
const renamed = await (await upload('renamed.txt', entries[0][1])).json() as UploadDocumentResponse;
assert.equal(renamed.document.id, first.document.id);
assert.equal(renamed.job.jobId, first.job.jobId);
assert.equal((await readJob(renamed.job.jobId)).status, 'QUEUED');
await db.prepare(`INSERT INTO document_ingest_receipts(id,document_id,owner_id,file_name,created_at)
  VALUES('old-alias',?,'owner','旧版回执.txt','2099-01-01')`).run(first.document.id);
assert.equal((await readJob('old-alias')).documentId,first.document.id);
const listed = await (await call(endpoint)).json() as ListDocumentIngestJobsResponse;
assert.deepEqual(listed.items.filter(job=>job.documentId===first.document.id).map(job=>job.jobId),[first.job.jobId]);
assert.equal((await call(endpoint + '/' + first.job.jobId, other)).status, 404);
assert.equal((await call(endpoint + '/' + first.job.jobId + '/retry', other, { method: 'POST' })).status, 404);
assert.equal(((await (await call(endpoint, other)).json()) as ListDocumentIngestJobsResponse).items.length, 1);
assert.equal((await db.prepare('SELECT count(*) AS n FROM document_ingest_jobs').get())?.n, 5);
assert.equal((await db.prepare("SELECT count(*) AS n FROM documents WHERE uploaded_by = 'owner' AND consent_confirmed_by = 'owner'").get())?.n, 5);
console.log('PASS early upload receipt, five queued jobs, consent, authentication, private deduplication receipts');

const peer = openDb(path).db;
const claims = await Promise.all([claimDocumentIngestJob(db), claimDocumentIngestJob(peer)]);
assert.equal(claims.filter(Boolean).length, 1, 'the single parser slot is shared across workers');
const held=claims.find(job=>job!==undefined);
assert(held);
assert.equal((await claimDocumentIngestJob(db)), undefined);
assert.equal((await call('/api/v1/documents/' + held.documentId + '/reindex', other, { method: 'POST' })).status, 409);
await assert.rejects(async () => (await withdrawDocument(db, held.documentId)), /正在解析/u);
const toDelete = await (await upload('to-delete.txt', '此排队任务随文档删除。')).json() as UploadDocumentResponse;
assert.equal((await withdrawDocument(db, toDelete.document.id)), 1);
assert.equal((await call(endpoint + '/' + toDelete.job.jobId)).status, 404);

// Recover an expired indexing claim, then reopen SQLite with the replacement still processing.
(await db.prepare("UPDATE document_ingest_jobs SET status = 'INDEXING' WHERE document_id = ?").run(held.documentId));
(await db.exec('UPDATE document_ingest_leases SET expires_at = 0'));
const replacement = (await claimDocumentIngestJob(peer));
assert(replacement);
assert.equal(replacement.documentId, held.documentId);
await assert.rejects(async () => (await held.lease.validate()), /失去执行权/u);
(await held.lease.release());
assert((await replacement.lease.owned()));
(await db.exec('UPDATE document_ingest_leases SET expires_at = 0'));
const missingOriginal = (await db.prepare('SELECT source_path FROM documents WHERE id = ?').get(missing.document.id));
assert(typeof missingOriginal?.source_path === 'string');
rmSync(resolve(root, missingOriginal.source_path));
(await peer.close());
(await db.close());
({ db, migration } = openDb(path));
app = (await create());
(await db.exec(`CREATE TEMP TABLE observed_ingest (id TEXT, status TEXT);
  CREATE TEMP TRIGGER observed_update AFTER UPDATE OF status ON document_ingest_jobs
  BEGIN INSERT INTO observed_ingest VALUES (NEW.document_id, NEW.status); END;`));
let stop = startDocumentIngestWorker(db, config);
try {
  await waitFor(async () => (await Promise.all(documents.map(async ({ job }) => (readJob(job.jobId))))).every(terminal));
  for (const receipt of [first, fourth, fifth]) assert.equal((await readJob(receipt.job.jobId)).status, 'COMPLETED');
  assert.equal((await readJob(corrupt.job.jobId)).status, 'FAILED');
  assert.match((await readJob(missing.job.jobId)).error ?? '', /原件.*丢失/u);
  assert.deepEqual((await db.prepare('SELECT status FROM observed_ingest WHERE id = ? ORDER BY rowid').all(first.document.id))
    .map(({ status }) => status), ['PROCESSING', 'INDEXING', 'COMPLETED']);
} finally {
  await stop();
}
console.log('PASS shared single parser slot, fenced reclaim, restart, real stage transitions, failure isolation and delete boundary');

const retriedUpload = await (await upload('改名备份.txt',entries[1][1])).json() as UploadDocumentResponse;
assert.equal(retriedUpload.document.id, missing.document.id);
assert.equal(retriedUpload.job.jobId, missing.job.jobId);
assert.equal((await db.prepare('SELECT source_path FROM documents WHERE id = ?').get(missing.document.id))?.source_path,missingOriginal.source_path);
const retryPath = endpoint + '/' + missing.job.jobId + '/retry';
const retries = await Promise.all([call(retryPath, owner, { method: 'POST' }), call(retryPath, owner, { method: 'POST' })]);
for (const response of retries) {
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as DocumentIngestJob).status, 'QUEUED');
}
stop = startDocumentIngestWorker(db, config);
try {
  await waitFor(async () => terminal(await readJob(missing.job.jobId)));
  assert.equal((await readJob(missing.job.jobId)).status, 'COMPLETED');
} finally {
  await stop();
}
const search = await call('/api/v1/search?q=queuealphaprobe&mode=keyword');
assert.equal(search.status, 200);
assert.match(await search.text(), /queuealphaprobe/u);
assert.deepEqual((await db.prepare('SELECT status FROM observed_ingest WHERE id = ? ORDER BY rowid').all(missing.document.id))
  .map(({ status }) => status), ['PROCESSING', 'FAILED', 'QUEUED', 'PROCESSING', 'INDEXING', 'COMPLETED']);
assert.equal((await db.prepare('SELECT count(*) AS n FROM doc_chunks WHERE doc_id = ?').get(first.document.id))?.n, 1);
await verifyDocumentDeletion({
  db, config, first, corrupt, call, owner, admin: other,
  upload: async (name, content) => (await upload(name, content)).json() as Promise<UploadDocumentResponse>,
});
assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()), []);
(await db.close());
console.log('PASS missing-source restoration, single-job retry, no duplicate indexing, and existing keyword search');
