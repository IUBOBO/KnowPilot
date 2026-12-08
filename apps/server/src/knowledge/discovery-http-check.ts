import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import type { AuthUser, KnowledgeDiscoveryResponse, ResearchNote, Role } from '@knowpilot/shared';
import { createLabModels } from '../agent/models.ts';
import { createApp } from '../app.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { loadConfig } from '../config.ts';
import { migrate, openDb } from '../db/index.ts';
import { MIGRATIONS } from '../db/migrations.ts';
import { startDocumentIngestWorker } from '../documents/ingest-worker.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { createResearchNote, deleteResearchNote } from '../research-notes/repo.ts';
import { insertAskRecord } from '../agent/records.ts';
import { discoverMatch, recordAskDiscovery, recordDiscovery } from './discovery.ts';

const root = mkdtempSync(join(tmpdir(), 'knowpilot-discovery-'));
const dbPath = join(root, 'fixture.sqlite');
const backupPath = join(root, 'before-v38.sqlite');
const now = new Date();
const stamp = now.toISOString();
async function insertUser(db: DatabaseSync, id: string, role: Role) {
  (await db.prepare(`INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at)
    VALUES (?,?,?,'fixture-hash',?,?,?)`).run(id, id, id, role, stamp, stamp));
  return { id, username: id, displayName: id, role, groupId: null } satisfies AuthUser;
}

const seed = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
(await seed.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)'));
const statement = seed.prepare('INSERT INTO schema_migrations VALUES (?,?,?,?)');
for (const migration of MIGRATIONS.filter(({ version }) => version <= 37)) {
  (await seed.exec(migration.sql));
  (await statement.run(migration.version, migration.name,
    createHash('sha256').update(migration.sql.replace(/\s+/gu, ' ').trim()).digest('hex'), stamp));
}
const owner = (await insertUser(seed, 'g4-owner', 'member'));
const outsider = (await insertUser(seed, 'g4-admin', 'admin'));
const rateOwner = (await insertUser(seed, 'g4-rate', 'member'));
const current = (await createResearchNote(seed, owner.id, { title: '旧库测试', body: '旧版笔记来自合成测试环境。', tags: [], runs: [] }));
await backup(seed, backupPath);
const beforeRows = (await seed.prepare('SELECT * FROM schema_migrations ORDER BY version').all());
(await seed.exec('CREATE INDEX idx_knowledge_discoveries_owner_time ON users(role)'));
assert.throws(() => migrate(seed), /v38.*已回滚/u);
assert.deepEqual((await seed.prepare('SELECT * FROM schema_migrations ORDER BY version').all()), beforeRows);
assert.deepEqual((await seed.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'knowledge_discover%'").all()), []);
(await seed.exec('DROP INDEX idx_knowledge_discoveries_owner_time'));
(await seed.close());

const restored = new DatabaseSync(backupPath, { enableForeignKeyConstraints: true, readOnly: true });
assert.deepEqual((await restored.prepare('SELECT * FROM schema_migrations ORDER BY version').all()), beforeRows);
assert.equal((await restored.prepare('SELECT title FROM research_notes WHERE id=?').get(current.id))?.title, '旧库测试');
assert.equal((await restored.prepare('PRAGMA integrity_check').get())?.integrity_check, 'ok');
(await restored.close());

const { db, migration } = openDb(dbPath);
assert.equal(migration.fromVersion, 37);
assert.equal(migration.toVersion, MIGRATIONS.at(-1)!.version);
assert.deepEqual(migration.applied, MIGRATIONS.filter(({ version }) => version > 37).map(({ version, name }) => `v${version}:${name}`));
assert.deepEqual((await db.prepare('SELECT * FROM schema_migrations WHERE version<=37 ORDER BY version').all()), beforeRows);
assert.equal((await db.prepare('SELECT title FROM research_notes WHERE id=?').get(current.id))?.title, '旧库测试');
assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()), []);
assert.equal((await db.prepare('PRAGMA integrity_check').get())?.integrity_check, 'ok');
console.log('PASS v37 SQLite backup restore, v38 transactional rollback and upgrade preserve prior rows');

const config = { ...loadConfig(), repoRoot: root, dbPath, uploadDir: join(root, 'uploads'), dataRoot: join(root, 'datasets'),
  deepseekApiKey: undefined, modelBaseUrl: undefined, embedModelDir: join(root, 'offline'), ocrEnabled: false, codeRoots: [] };
const models = createLabModels();
let modelCalls = 0;
models.streamSimple = () => { modelCalls++; throw new Error('Unexpected model call in discovery'); };
models.completeSimple = async () => { modelCalls++; throw new Error('Unexpected model call in discovery'); };
const app = (await createApp({ db, config, models, schemaVersion: migration.toVersion, startedAt: Date.now() }));
const endpoint = '/api/v1/knowledge/discovery';
async function cookie(user: AuthUser) {
  const { token } = (await createSession(db, { userId: user.id, now, idleDays: 1, maxDays: 1, ip: null, userAgent: null }));
  return SESSION_COOKIE + '=' + token;
}
const ownerCookie = (await cookie(owner));
const outsiderCookie = (await cookie(outsider));
function request(path: string, who: string | null, method = 'GET', body?: object) {
  const headers = new Headers(who === null ? undefined : { cookie: who });
  if (body === undefined) return app.request(path, { method, headers });
  headers.set('content-type', 'application/json');
  return app.request(path, { method, headers, body: JSON.stringify(body) });
}
async function list(who: string) {
  const response = await request(endpoint, who);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  return await response.json() as KnowledgeDiscoveryResponse;
}
async function note(who: string, body: string) {
  const response = await request('/api/v1/research-notes', who, 'POST', { title: '合成建议测试', body, tags: [] });
  assert.equal(response.status, 201);
  return await response.json() as ResearchNote;
}

assert.equal((await request(endpoint, null)).status, 401);
const recorded = await note(ownerCookie, '访问受控的合成笔记正文，检索标记 g4privateprobe。');
const item = (await list(ownerCookie)).items[0]!;
const renamed = await request('/api/v1/research-notes/' + recorded.id, ownerCookie, 'PATCH',
  { title: '只修改标题', body: recorded.body, tags: ['新标签'], revision: recorded.revision });
assert.equal(renamed.status, 200);
const renamedNote = await renamed.json() as ResearchNote;
const refreshedItem = (await list(ownerCookie)).items[0]!;
assert.equal(refreshedItem.id, item.id);
assert.deepEqual(refreshedItem.source, { kind:'note', id:recorded.id, revision:renamedNote.revision });
assert.equal(item.source.kind, 'note');
assert.equal(item.kind, 'new');
assert.equal((await list(outsiderCookie)).items.length, 0);
assert.equal((await request(endpoint + '/' + item.id + '/ignore', outsiderCookie, 'POST')).status, 404);
assert.equal((await request(endpoint + '/' + item.id + '/ignore', ownerCookie, 'POST')).status, 200);
assert.equal((await request(endpoint + '/' + item.id + '/ignore', ownerCookie, 'POST')).status, 200);
const repeatAt = new Date(now.getTime() + 30 * 60_000);
assert.equal((await recordDiscovery(db, owner, { kind:'note', id:recorded.id, revision:renamedNote.revision }, repeatAt)), false);
assert.equal((await list(ownerCookie)).items.length, 0);
assert.equal((await request(endpoint, ownerCookie, 'PATCH', { enabled:'false' })).status, 400);
assert.equal((await request(endpoint, ownerCookie, 'PATCH', { enabled:false })).status, 200);
const disabled = await note(ownerCookie, '关闭建议后保存的另外一份合成笔记。');
assert.equal((await recordDiscovery(db, owner, { kind:'note',id:disabled.id,revision:disabled.revision }, repeatAt)), false);
assert.equal((await list(ownerCookie)).enabled, false);
assert.equal((await request(endpoint, ownerCookie, 'PATCH', { enabled:true })).status, 200);
assert.equal((await recordDiscovery(db, owner, { kind:'note',id:disabled.id,revision:disabled.revision }, repeatAt)), true);
(await db.prepare('UPDATE research_notes SET revision=revision+1 WHERE id=?').run(disabled.id));
assert.equal((await list(ownerCookie)).items.length, 0);
assert.equal((await db.prepare("SELECT count(*) AS n FROM doc_chunks_fts WHERE doc_chunks_fts MATCH 'g4privateprobe'").get())?.n, 0);
assert.equal((await db.prepare("SELECT count(*) AS n FROM knowledge_entries").get())?.n, 0);
console.log('PASS actual note events, metadata refresh without duplicates, private owner read/mutate, opt-out, ignore, retries, revocation and zero automatic indexing');

const replaceOwner = (await insertUser(db, 'g4-source-replacement', 'member'));
const replaceCookie = (await cookie(replaceOwner));
const first = await note(replaceCookie, '同正文旧来源撤回后使用另存的一份合成笔记。');
const beforeReplacement = (await list(replaceCookie)).items[0]!;
const second = await note(replaceCookie, first.body);
assert.deepEqual((await list(replaceCookie)).items[0]!.source, { kind:'note', id:first.id, revision:first.revision });
(await deleteResearchNote(db, replaceOwner.id, first.id, first.revision));
assert.equal((await list(replaceCookie)).items.length,0);
assert.equal((await recordDiscovery(db, outsider, { kind:'note',id:second.id,revision:second.revision })),false);
assert.equal((await recordDiscovery(db, replaceOwner, { kind:'note',id:second.id,revision:second.revision })),true);
const afterReplacement = (await list(replaceCookie)).items[0]!;
assert.equal(afterReplacement.id,beforeReplacement.id);
assert.equal(afterReplacement.createdAt,beforeReplacement.createdAt);
assert.deepEqual(afterReplacement.source, { kind:'note',id:second.id,revision:second.revision });
assert.equal((await recordDiscovery(db, replaceOwner, { kind:'note',id:second.id,revision:second.revision })),false);
assert.equal((await request(endpoint+'/'+afterReplacement.id+'/ignore', replaceCookie, 'POST')).status,200);
(await deleteResearchNote(db, replaceOwner.id, second.id, second.revision));
const third = await note(replaceCookie, first.body);
assert.equal((await recordDiscovery(db, replaceOwner, { kind:'note',id:third.id,revision:third.revision })),false);
assert.equal((await list(replaceCookie)).items.length,0);
console.log('PASS an invalid pending source can be replaced without another slot; ignored content stays ignored');

const expiryOwner = (await insertUser(db, 'g4-expiry-replacement', 'member'));
const oldBody = '过期建议使用仍可核对的合成正文。';
const makeVersion = async () => (await createResearchNote(db,expiryOwner.id,{title:'合成过期',body:oldBody,tags:[],runs:[]}));
const expired = (await makeVersion());
const sourceFor = (row: Pick<ResearchNote, 'id' | 'revision'>) => ({kind:'note' as const,id:row.id,revision:row.revision});
assert.equal((await recordDiscovery(db,expiryOwner,sourceFor(expired),new Date(now.getTime()-8*24*60*60_000))),true);
(await deleteResearchNote(db,expiryOwner.id,expired.id,expired.revision));
const newcomer = (await makeVersion());
assert.equal((await recordDiscovery(db,expiryOwner,sourceFor(newcomer),now)),true);
assert.deepEqual((await list((await cookie(expiryOwner)))).items[0]!.source,sourceFor(newcomer));
console.log('PASS an expired invalid slot can be renewed under the regular cooldown and budget');

const boundaries = Array.from({length:8},async (_,i)=>(await createResearchNote(db,rateOwner.id,
  {title:'合成阈值',body:'第 '+i+' 个合成发现输入用于覆盖日限频。',tags:[],runs:[]})));
const start = now.getTime() - 2 * 60 * 60_000;
const record = async (i: number, offset: number) => (await recordDiscovery(db,rateOwner,
  {kind:'note',id:(await (boundaries[i]!)).id,revision:1},new Date(start+offset)));
assert.equal((await record(0,0)),true);
assert.equal((await record(1,600_000-1)),false);
for (let i=1;i<6;i++) assert.equal((await record(i,i*600_000)),true);
assert.equal((await record(6,6*600_000)),false);
assert.equal((await record(7,24*60*60_000)),true);
assert.equal((await list((await cookie(rateOwner)))).items.length, 6);
console.log('PASS inclusive cooldown boundary, rolling budget and bounded suggestion list');

function upload(who: string) {
  const form = new FormData();
  form.set('file', new File(['上传的合成资料会触发低频知识建议。'], 'discovery-fixture.txt', { type:'text/plain' }));
  form.set('material','paper');
  form.set('consentConfirmed','true');
  return app.request('/api/v1/documents',{method:'POST',headers:{cookie:who},body:form});
}
const uploadUser = (await insertUser(db, 'g4-upload', 'member'));
const uploader = (await cookie(uploadUser));
assert.equal((await upload(uploader)).status, 201);
const stopWorker = startDocumentIngestWorker(db, config);
let uploadSuggestion;
try {
  for (let i = 0; uploadSuggestion === undefined && i < 100; i++) {
    uploadSuggestion = (await list(uploader)).items[0];
    if (uploadSuggestion === undefined) await delay(25);
  }
} finally {
  await stopWorker();
}
assert(uploadSuggestion);
assert.equal(uploadSuggestion.source.kind, 'document');
const malformedPreview = '合成的无效问答摘要正文含控制字符用于回归测试。\u0000无效标记';
(await insertAskRecord(db, {
  runId:'g4-invalid-preview', question:'合成问题', askedAt:stamp, consentConfirmed:true, outcome:'ok', deliveryStatus:'verified',
  citationCount:1, gapCount:0, rounds:1, durationMs:1, warnings:[], userId:outsider.id, answerPreview:malformedPreview,
  usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0},
}));
assert.equal((await recordAskDiscovery(db,outsider,'g4-invalid-preview')),false);
assert.equal((await list(outsiderCookie)).items.length,0);
const insertMalformed = db.prepare(`INSERT INTO knowledge_discoveries
  (id,owner_id,source_json,source_version,fingerprint,status,created_at) VALUES(?,?,?,'fixture','fixture-'||?,'pending',?)`);
(await insertMalformed.run('invalid-descriptor',uploadUser.id,JSON.stringify({kind:'ask',id:'g4-invalid-preview',excerpt:malformedPreview}),
  'invalid-descriptor',new Date(now.getTime()+60_000).toISOString()));
(await insertMalformed.run('invalid-json',uploadUser.id,'{','invalid-json',new Date(now.getTime()+60_000).toISOString()));
assert.deepEqual((await list(uploader)).items.map(({id}) => id),[uploadSuggestion.id]);
assert.equal((await request(endpoint,uploader,'PATCH',{enabled:true})).status,200);
console.log('PASS malformed Ask previews are rejected and invalid stored descriptors do not block valid suggestions');
assert.equal((await upload(outsiderCookie)).status, 200);
assert.equal((await list(outsiderCookie)).items.length, 0);

const waiting = '私有待提交的合成草稿搜索标记 neverformalprobe。';
(await db.prepare(`INSERT INTO knowledge_entries
  (id,kind,status,content,source_type,observed_at,created_by,group_id) VALUES('pending','fact','proposed',?,'manual',?,?,'pending-group')`)
  .run(waiting,stamp,owner.id));
assert.equal((await discoverMatch(db, outsider, waiting)).kind, 'new');
assert.equal(modelCalls, 0);
console.log('PASS real completed upload, foreign duplicate silence, and no unpublished candidate or cloud request');
(await db.close());
