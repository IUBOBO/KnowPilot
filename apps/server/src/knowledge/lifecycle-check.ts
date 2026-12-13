import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  AuthUser, ChunkContextResponse, ConfirmKnowledgeGroupResponse, DocumentIngestJob, ListDocumentsResponse, KnowledgeEntry, KnowledgeReviewQueueResponse, ResolveKnowledgeResponse,
  Role, KnowledgeDraftSource, UploadDocumentResponse,
} from '@knowpilot/shared';
import { createLabModels } from '../agent/models.ts';
import { createApp } from '../app.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { embeddingModelKey, loadConfig } from '../config.ts';
import { openDb } from '../db/index.ts';
import { ingestDocument } from '../documents/ingest.ts';
import { startDocumentIngestWorker } from '../documents/ingest-worker.ts';
import { uploadDocument } from '../documents/upload.ts';
import { createResearchNote } from '../research-notes/repo.ts';
import type { ConflictCheck } from './conflict.ts';
import { assertStillDirectPublication, checkDraftPublication } from './discovery-review.ts';
import { vectorCandidates } from './discovery.ts';
import { documentFact } from './document-facts.ts';
import { createKnowledgeDrafts } from './drafts.ts';
import { findById, markConflicted, markRejected } from './repo.ts';

const root = mkdtempSync(join(tmpdir(), 'knowpilot-lifecycle-'));
const dbPath = join(root, 'fixture.sqlite');
const { db, migration } = openDb(dbPath);
const config = { ...loadConfig(), repoRoot: root, dbPath, uploadDir: join(root, 'uploads'), dataRoot: join(root, 'datasets'),
  deepseekApiKey: undefined, modelBaseUrl: undefined, embedModelDir: join(root, 'offline'), ocrEnabled: false, codeRoots: [] };
const models = createLabModels();
const deps = { db,config,models };
const app = (await createApp({ ...deps, schemaVersion: migration.toVersion, startedAt: Date.now() }));
const now = new Date();
async function user(id: string, role: Role) {
  (await db.prepare(`INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at)
    VALUES (?,?,?,'fixture-hash',?,?,?)`).run(id,id,id,role,now.toISOString(),now.toISOString()));
  return { id, username:id, displayName:id, role, groupId:null } satisfies AuthUser;
}
const author = (await user('g4-lifecycle-author','member'));
const reviewer = (await user('g4-lifecycle-reviewer','mentor'));
const other = (await user('g4-lifecycle-other','member'));
async function request(path: string, viewer: AuthUser, body?: object, method = 'POST') {
  const token = (await createSession(db,{ userId:viewer.id,now,idleDays:1,maxDays:1,ip:null,userAgent:null })).token;
  const headers = new Headers({cookie:SESSION_COOKIE+'='+token});
  if (body === undefined) return app.request(path,{headers});
  headers.set('content-type','application/json');
  return app.request(path,{method,headers,body:JSON.stringify(body)});
}
const formal = async (term: string) => (await db.prepare('SELECT count(*) AS n FROM doc_chunks_fts WHERE doc_chunks_fts MATCH ?').get(term))?.n;
const get = async (entry: KnowledgeEntry) => {
  const stored = (await findById(db, entry.id));
  assert(stored);
  return stored;
};
async function create(text: string, actor = author, source?: KnowledgeDraftSource) {
  const out = await createKnowledgeDrafts(deps,actor,{text,source,consentConfirmed:true},undefined,async (_,input)=>({
    runId:'mock',drafts:[{kind:'fact',content:input.text,evidence:input.text.slice(0,80),
      claim:input.sourceKind === 'document' ? 'literature' : 'experience'}],
  }));
  const entry = out.entries[0];
  assert(entry);
  return { groupId:out.groupId,entry,actor };
}
async function confirm(draft: Awaited<ReturnType<typeof create>>) {
  const response = await request('/api/v1/knowledge/groups/'+draft.groupId+'/confirm',draft.actor,{consentConfirmed:true});
  assert.equal(response.status,200);
  return (await response.json() as ConfirmKnowledgeGroupResponse).results[0];
}
async function resolve(entry: KnowledgeEntry, resolution: string, actor = reviewer, mergedContent?: string) {
  return (await request('/api/v1/knowledge/'+entry.id+'/resolve',actor,{resolution,...(mergedContent===undefined?{}:{mergedContent})}));
}
const base = [
  '主题：合成审查', '项目：合成台账', '条件：模拟常温', '版本：v1', '时间：模拟日期',
  '结论：允许继续标定', '第一项合成检查 g4baselineproof。',
].join('\n');
const baseline = await create(base);
assert.equal((await formal('g4baselineproof')),0);
assert.equal((await confirm(baseline))?.outcome,'active');
assert(Number((await formal('g4baselineproof')))>0);
const priorDecision = { kind:'supersede', by:reviewer.id, at:now.toISOString(), supersededEntryId:'older-audit-fixture' };
(await db.prepare("UPDATE knowledge_entries SET note=json_set(note,'$.resolution',json(?)) WHERE id=?")
  .run(JSON.stringify(priorDecision),baseline.entry.id));
const duplicate = await create(base,other);
assert.equal((await create(base,other)).groupId,duplicate.groupId);
assert.match((await confirm(duplicate))!.message,/完全重复/u);
assert.equal((await get(duplicate.entry)).status,'proposed');
assert.equal(Number((await formal('g4baselineproof'))),1);

const supplement = await create(base+'\n第二项合成检查 g4supplementproof。');
const submittedBody = supplement.entry.content+'\n作者补记供审核复核的步骤 g4submissionsnapshot。';
const edited = await request('/api/v1/knowledge/'+supplement.entry.id+'/draft',author,{
  revision:supplement.entry.note?.revision, kind:supplement.entry.kind, content:submittedBody,
},'PATCH');
assert.equal(edited.status,200);
assert.equal((await get(supplement.entry)).note?.revision,2);
assert.equal((await confirm(supplement))?.outcome,'conflicted');
assert.equal((await get(supplement.entry)).note?.lifecycle?.kind,'supplement');
assert.equal((await formal('g4supplementproof')),0);
assert.equal((await get(baseline.entry)).status,'active');
assert.equal((await resolve(supplement.entry,'merge',author,'没有审核权限的输入。')).status,403);
assert.equal((await resolve(supplement.entry,'merge')).status,400);
const newest = db.prepare(`INSERT INTO knowledge_entries
  (id,kind,status,content,source_type,observed_at,created_by,group_id)
  VALUES(?,'fact','active','仅供列表分页的合成行。','manual','2099-01-01',?,?)`);
for (let i=0;i<201;i++) (await newest.run('recent-fixture-'+i,author.id,'recent-fixture-group-'+i));
const list = await request('/api/v1/knowledge?limit=200',reviewer);
assert.equal((await list.json() as { items: KnowledgeEntry[] }).items.some((entry)=>entry.id===baseline.entry.id),false);
const focusedDraft = '/api/v1/knowledge?focus=' + duplicate.entry.id;
const myFocused = await request(focusedDraft, other);
assert.deepEqual((await myFocused.json() as {items: KnowledgeEntry[]}).items.map(entry => entry.id), [duplicate.entry.id]);
const hiddenDraft = await request(focusedDraft, reviewer);
assert.deepEqual((await hiddenDraft.json() as {items: KnowledgeEntry[]}).items, []);
const focusedReview = await request('/api/v1/knowledge/review?focus=' + supplement.entry.id, reviewer);
assert.deepEqual((await focusedReview.json() as KnowledgeReviewQueueResponse).items.map(entry => entry.id), [supplement.entry.id]);
const staleReview = await request('/api/v1/knowledge/review?focus=' + baseline.entry.id, reviewer);
assert.deepEqual((await staleReview.json() as KnowledgeReviewQueueResponse).items, []);
const queue = await request('/api/v1/knowledge/review',reviewer);
assert.equal(queue.status,200);
const queueBody = await queue.json() as KnowledgeReviewQueueResponse;
const queued = queueBody.items.find((item)=>item.id===supplement.entry.id)!;
assert.equal(queueBody.neighbors?.find((item)=>item.id===baseline.entry.id)?.content,base);
assert.equal(queued.note?.lifecycle?.targetContext.version,'v1');
assert.equal(queued.note?.lifecycle?.incomingContext.conditions,'模拟常温');
assert.equal(queued.note?.draftSource,undefined);
assert.equal(queued.content,submittedBody);
assert.equal(queueBody.sources?.[queued.id]?.verification,'submitted');
assert.equal(queueBody.sources?.[queued.id]?.version,undefined);
(await db.prepare("DELETE FROM knowledge_entries WHERE id LIKE 'recent-fixture-%'").run());

assert.equal((await resolve(supplement.entry,'merge',reviewer,base.replace('主题：合成审查','主题：合成审查  '))).status,409);
const merged = base.replace('第一项合成检查 g4baselineproof。','人工合并两项检查 g4mergedproof。');
const beforeFiles = readdirSync(config.uploadDir).sort();
(await db.exec(`CREATE TEMP TRIGGER g4_fail_supersede BEFORE UPDATE ON knowledge_entries
  WHEN NEW.status='superseded' BEGIN SELECT RAISE(ABORT, 'fixture lifecycle write failure'); END`));
try {
  const failed = await resolve(supplement.entry,'merge',reviewer,merged);
  assert.equal(failed.status,500);
  assert.equal((await get(baseline.entry)).status,'active');
  assert.equal((await get(supplement.entry)).status,'conflicted');
  assert.equal((await get(supplement.entry)).content,submittedBody);
  assert.equal((await get(supplement.entry)).note?.reviewSubmission,undefined);
  assert.equal((await formal('g4mergedproof')),0);
  assert.deepEqual(readdirSync(config.uploadDir).sort(),beforeFiles);
} finally { (await db.exec('DROP TRIGGER g4_fail_supersede')); }
const delayedReviewer = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
assert.equal((await findById(delayedReviewer,supplement.entry.id))?.status,'conflicted');
const approvedMerge = await resolve(supplement.entry,'merge',reviewer,merged);
assert.equal((await markRejected(delayedReviewer,supplement.entry.id,null,'conflicted')),false);
(await delayedReviewer.close());
assert.equal(approvedMerge.status,200,await approvedMerge.clone().text());
const mergeResult = await approvedMerge.json() as ResolveKnowledgeResponse;
assert.equal(mergeResult.entry.content,merged);
assert.equal(mergeResult.entry.note?.lifecycle?.mode,'merge');
assert.equal(mergeResult.supersededEntryId,baseline.entry.id);
assert.equal((await get(baseline.entry)).content,base);
assert.deepEqual((await get(baseline.entry)).note?.resolution,priorDecision);
assert.equal((await get(baseline.entry)).note?.replacement?.entryId,supplement.entry.id);
assert.equal(mergeResult.entry.note?.draftDetails?.claim,'reviewed_merge');
assert.equal(mergeResult.entry.note?.revision,3);
assert.equal(mergeResult.entry.note?.reviewSubmission,undefined);
assert.deepEqual((await get(supplement.entry)).note?.reviewSubmission,{revision:2,content:submittedBody,details:{claim:'edited'}});
const publishedMine = await request('/api/v1/knowledge?limit=200',author);
const mine = (await publishedMine.json() as {items:KnowledgeEntry[]}).items.find((entry)=>entry.id===supplement.entry.id);
assert.equal(mine?.note?.reviewSubmission?.content,submittedBody);
const publishedReview = await request('/api/v1/knowledge?limit=200',reviewer);
const visible = (await publishedReview.json() as {items:KnowledgeEntry[]}).items.find((entry)=>entry.id===supplement.entry.id);
assert.equal(visible?.content,merged);
assert.equal(visible?.note?.reviewSubmission,undefined);
const publishedOther = await request('/api/v1/knowledge?limit=200',other);
assert(!(await publishedOther.text()).includes('g4submissionsnapshot'));
assert.equal((await formal('g4submissionsnapshot')),0);
const download = await request('/api/v1/documents/'+mergeResult.entry.documentId+'/file',other);
assert.equal(download.status,200);
const content = await download.text();
assert.match(content,/内容性质：审核者合并/u);
assert.doesNotMatch(content,/内容性质：用户经验|g4submissionsnapshot/u);
assert.equal((await get(baseline.entry)).status,'superseded');
assert.equal((await formal('g4baselineproof')),0);
assert(Number((await formal('g4mergedproof')))>0);
console.log('PASS new and duplicate, queued supplement, authorization and transactional merge rollback/retry');

const versionText = merged.replace('v1','v2').replace('g4mergedproof','g4versionproof');
const version = await create(versionText);
assert.equal((await confirm(version))?.outcome,'conflicted');
assert.equal((await get(version.entry)).note?.lifecycle?.kind,'version');
const targetDoc = (await get(supplement.entry)).documentId!;
(await db.prepare('UPDATE documents SET index_version=index_version+1 WHERE id=?').run(targetDoc));
const stale = await resolve(version.entry,'supersede');
assert.equal(stale.status,409);
assert.equal((await formal('g4versionproof')),0);
assert(Number((await formal('g4mergedproof')))>0);
assert.match(await stale.text(),/先驳回/u);
assert.equal((await resolve(version.entry,'reject')).status,200);
const replay = await request('/api/v1/knowledge/'+version.entry.id+'/resubmit',author,{});
assert.equal(replay.status,200);
const refreshed = (await replay.json() as {entry:KnowledgeEntry}).entry;
assert.equal((await confirm({groupId:refreshed.groupId,entry:refreshed,actor:author}))?.outcome,'conflicted');
assert.equal((await resolve(refreshed,'supersede')).status,200);
assert.equal((await get(refreshed)).note?.lifecycle?.mode,'update');
assert.equal((await get(supplement.entry)).status,'superseded');
assert.equal((await formal('g4mergedproof')),0);
assert(Number((await formal('g4versionproof')))>0);

const conflicting = await create(versionText.replace('允许继续标定','不允许继续标定').replace('g4versionproof','g4conflictproof'));
assert.equal((await confirm(conflicting))?.outcome,'conflicted');
assert.equal((await get(conflicting.entry)).note?.lifecycle?.kind,'conflict');
assert.equal((await formal('g4conflictproof')),0);
assert.equal((await resolve(conflicting.entry,'reject')).status,200);
assert.equal((await get(conflicting.entry)).note?.lifecycle?.mode,'reject');
assert(Number((await formal('g4versionproof')))>0);
const incomplete = await create(versionText.replace('时间：模拟日期\n','').replace('g4versionproof','g4missingproof'));
const incompleteResult = await confirm(incomplete);
assert.match(incompleteResult!.message,/材料相似.*写清研究对象和适用条件/u);
assert.deepEqual(incompleteResult?.comparison,{excerpt:(await get(refreshed)).content,chunkId:(await get(refreshed)).firstChunkId});
assert.equal((await formal('g4missingproof')),0);
const ambiguous = await create(versionText.replace('条件：模拟常温','条件：模拟常温\n条件：其他实验温度')
  .replace('允许继续标定','不允许继续标定').replace('g4versionproof','g4ambiguousproof'));
assert.equal((await confirm(ambiguous))?.outcome,'skipped');
assert.equal((await get(ambiguous.entry)).status,'proposed');
assert.equal((await formal('g4ambiguousproof')),0);
const independent = await create(versionText.replace('模拟常温','第二种条件').replace('允许继续标定','不允许继续标定')
  .replace('g4versionproof','g4independentproof'));
assert.equal((await confirm(independent))?.outcome,'active');
assert(Number((await formal('g4independentproof')))>0);
const secretTime = '私有时间标记secretfixturetime';
const noteBody = versionText.replace('版本：v2','版本：v9').replace('时间：模拟日期','时间：'+secretTime);
const original = (await createResearchNote(db,author.id,{title:'合成撤权审核',body:noteBody,tags:[],runs:[]}));
const privateReview = await create(noteBody,author,{kind:'note',id:original.id,revision:original.revision});
assert.equal((await confirm(privateReview))?.outcome,'conflicted');
assert.equal((await get(privateReview.entry)).note?.lifecycle?.incomingContext.time,secretTime);
const privateSources = await request('/api/v1/knowledge/review',reviewer);
const privateProjection = await privateSources.json() as KnowledgeReviewQueueResponse;
const privateStatus = privateProjection.sources?.[privateReview.entry.id];
assert.equal(privateStatus?.verification,'matched');
assert.equal(privateStatus?.version,String(original.revision));
assert.equal(privateStatus?.document,undefined);
assert(!JSON.stringify(privateProjection).includes(original.id));
assert.equal((await request('/api/v1/knowledge/review/'+privateReview.entry.id+'/source',reviewer)).status,404);
(await db.prepare('UPDATE research_notes SET revision=revision+1 WHERE id=?').run(original.id));
const revokedQueue = await request('/api/v1/knowledge/review',reviewer);
const revokedBody = await revokedQueue.text();
assert.match(revokedBody,/来源已失效/u);
assert(!revokedBody.includes(secretTime));
assert.deepEqual((JSON.parse(revokedBody) as KnowledgeReviewQueueResponse).sources?.[privateReview.entry.id],
  {kind:'note',verification:'unavailable'});
assert.equal((await resolve(privateReview.entry,'supersede')).status,409);
assert.equal((await request('/api/v1/knowledge/'+refreshed.id+'/withdraw',author,{reason:'合成撤回验证'})).status,200);
assert.equal((await get(refreshed)).status,'withdrawn');
assert.equal((await formal('g4versionproof')),0);
assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()),[]);
console.log('PASS version update, stale target recovery, privacy redaction, conflict rejection, insufficient evidence, different conditions and withdrawal');

const legacy = await create(base.replace('合成审查','旧版结构化草稿').replace('合成台账','旧版单独项目'));
(await db.prepare("UPDATE knowledge_entries SET note=json_remove(note,'$.lifecycleVersion') WHERE id=?").run(legacy.entry.id));
assert.match((await confirm(legacy))!.message,/未做冲突检测/u);
const plain = await create('实验室流程要求样品经过复核后才能进入下一阶段，复核负责人需要记录复核结果。');
assert.equal((await confirm(plain))?.outcome,'active');
const plainConflict = await create('实验室流程要求样品无需经过复核就能进入下一阶段，复核负责人无需记录复核结果。');
assert.match((await confirm(plainConflict))!.message,/材料相似.*写清研究对象和适用条件/u);
assert.equal((await get(plainConflict.entry)).status,'proposed');
const documentBody = (await get(independent.entry)).content+'\n作为原资料的合成依据。';
const upload = new FormData();
upload.set('file',new File([documentBody],'review-source-fixture.txt',{type:'text/plain'}));
upload.set('material','paper');
upload.set('consentConfirmed','true');
const cookie = SESSION_COOKIE+'='+(await createSession(db,{userId:author.id,now,idleDays:1,maxDays:1,ip:null,userAgent:null})).token;
const result = await app.request('/api/v1/documents',{method:'POST',headers:{cookie},body:upload});
assert.equal(result.status,201);
const queuedUpload = await result.json() as UploadDocumentResponse;
const stopWorker = startDocumentIngestWorker(db, config);
let job = queuedUpload.job;
try {
  for (let i = 0; job.status !== 'COMPLETED' && job.status !== 'FAILED' && i < 100; i++) {
    await delay(25);
    const status = await app.request('/api/v1/document-ingest-jobs/' + job.jobId, { headers: { cookie } });
    job = await status.json() as DocumentIngestJob;
  }
} finally {
  await stopWorker();
}
assert.equal(job.status, 'COMPLETED');
const documentsResponse = await app.request('/api/v1/documents', { headers: { cookie } });
const rawDocument = (await documentsResponse.json() as ListDocumentsResponse).items.find((item) => item.id === job.documentId);
assert(rawDocument);
const firstChunkId = rawDocument.firstChunkId;
assert(firstChunkId);
const documentDraft = await create(documentBody,author,{kind:'document',id:rawDocument.id,chunkId:firstChunkId,
  version:String(rawDocument.indexVersion)});
const sourcePath = '/api/v1/knowledge/review/'+documentDraft.entry.id+'/source';
assert.equal((await request(sourcePath,reviewer)).status,404);
const structuredDocument = await request('/api/v1/knowledge/'+documentDraft.entry.id+'/draft',author,{
  revision:documentDraft.entry.note?.revision,kind:documentDraft.entry.kind,content:documentBody,
  evidence:documentBody,evidenceReviewed:true,
},'PATCH');
assert.equal(structuredDocument.status,200);
assert.equal((await confirm(documentDraft))?.outcome,'conflicted');
const queueWithDocument = await request('/api/v1/knowledge/review',reviewer);
const documentSummary = (await queueWithDocument.json() as KnowledgeReviewQueueResponse).sources?.[documentDraft.entry.id];
assert.deepEqual(documentSummary?.document?.locator,{kind:'document',documentId:rawDocument.id,chunkId:firstChunkId,
  sourceVersion:String(rawDocument.indexVersion)});
assert.equal((await request(sourcePath,other)).status,403);
const sourceResponse = await request(sourcePath,reviewer);
assert.equal(sourceResponse.status,200);
assert.equal(sourceResponse.headers.get('Cache-Control'),'private, no-store');
const readback = await sourceResponse.json() as ChunkContextResponse;
assert.equal(readback.chunk.id,firstChunkId);
assert.match(readback.chunk.text,/作为原资料的合成依据/u);
assert.equal((await request(sourcePath+'/file',other)).status,403);
const originalFile = await request(sourcePath+'/file',reviewer);
assert.equal(originalFile.status,200);
assert.match(await originalFile.text(),/作为原资料的合成依据/u);
assert.equal(originalFile.headers.get('Cache-Control'),'private, no-store');
(await db.prepare('UPDATE documents SET index_version=index_version+1 WHERE id=?').run(rawDocument.id));
assert.equal((await request(sourcePath,reviewer)).status,404);
assert.equal((await request(sourcePath+'/file',reviewer)).status,404);
assert.equal((await resolve(documentDraft.entry,'supersede')).status,409);
console.log('PASS reviewer can verify the authorized original version; inactive and private sources do not expose identifiers or excerpts');

const scopedVectorOnly = await create([
  '主题：另外一项合成测量','项目：合成台账','条件：模拟常温','版本：v1','时间：模拟日期',
  '不具备可核对结论的合成正文 g4scopedvectorprobe。',
].join('\n'));
let detectorCalls = 0;
await assert.rejects(checkDraftPublication(db,config,author,(await get(scopedVectorOnly.entry)),async (_db,_config,_entry,eligible) => {
  detectorCalls++;
  assert.equal(eligible?.(independent.entry.id),false);
  assert.equal(eligible?.(plain.entry.id),true);
  return {kind:'conflict',conflict:{ model:'synthetic-vector', score:0.95, threshold:0.7, neighborEntryId:plain.entry.id,
    neighborDocumentId:(await get(plain.entry)).documentId!, neighborExcerpt:'授权合成资料' }};
}),/还无法判断两条是否属于同一事实/u);
assert.equal(detectorCalls,1);
assert.equal((await get(scopedVectorOnly.entry)).status,'proposed');
assert.equal((await formal('g4scopedvectorprobe')),0);
console.log('PASS fully labeled lexical-new draft still checks vectors; known different conditions are excluded');

const clearWhileStaged = await checkDraftPublication(db,config,author,(await get(scopedVectorOnly.entry)),async () => ({kind:'clear'}));
assert(clearWhileStaged.vectorRevision);
await assert.doesNotReject(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),clearWhileStaged.vectorRevision)));
const unavailableVector = async () => ({kind:'skipped' as const, reason:'隔离模型暂不可用'});
const skippedWhileStaged = await checkDraftPublication(db,config,author,(await get(scopedVectorOnly.entry)),unavailableVector);
assert.equal(skippedWhileStaged.check.kind,'skipped');
assert(skippedWhileStaged.vectorRevision);
await assert.doesNotReject(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),skippedWhileStaged.vectorRevision)));
const anotherPublication = await create('合成报告用无关词汇记录本期独立试验流程 g4concurrentpublication。');
assert.equal((await confirm(anotherPublication))?.outcome,'active');
await assert.rejects(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),clearWhileStaged.vectorRevision)),
  /正式知识在处理期间发生变化/u);
await assert.rejects(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),skippedWhileStaged.vectorRevision)),
  /正式知识在处理期间发生变化/u);
assert.equal((await get(scopedVectorOnly.entry)).status,'proposed');
assert.equal((await formal('g4scopedvectorprobe')),0);
const beforeBackfill = await checkDraftPublication(db,config,author,(await get(scopedVectorOnly.entry)),async () => ({kind:'clear'}));
assert(beforeBackfill.vectorRevision);
const skippedBeforeBackfill = await checkDraftPublication(db,config,author,(await get(scopedVectorOnly.entry)),unavailableVector);
assert(skippedBeforeBackfill.vectorRevision);
const newChunk = (await get(anotherPublication.entry)).firstChunkId!;
(await db.prepare('INSERT INTO chunk_embeddings(chunk_id,model,dim,vec,created_at) VALUES(?,?,?,?,?)')
  .run(newChunk,'fixture-other-model',1,Buffer.from(new Float32Array([1]).buffer),now.toISOString()));
await assert.doesNotReject(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),beforeBackfill.vectorRevision)));
await assert.doesNotReject(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),skippedBeforeBackfill.vectorRevision)));
(await db.prepare('UPDATE chunk_embeddings SET model=? WHERE chunk_id=?').run(embeddingModelKey(config),newChunk));
await assert.rejects(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),beforeBackfill.vectorRevision)),
  /正式知识在处理期间发生变化/u);
await assert.rejects(async () => (await assertStillDirectPublication(db,author,(await get(scopedVectorOnly.entry)),skippedBeforeBackfill.vectorRevision)),
  /正式知识在处理期间发生变化/u);
assert.equal((await formal('g4scopedvectorprobe')),0);
console.log('PASS staged publication rechecks candidate revisions after admission or model backfill, including skipped vector checks');

const vectorOnly = await create('采用另一整套合成说明描述完全不同的术语向量用例 vectoronlyfixture。');
const vectorCheck: ConflictCheck = { kind:'conflict', conflict:{
  model:'synthetic-vector', score:0.99, threshold:0.7, neighborEntryId:refreshed.id,
  neighborDocumentId:(await get(refreshed)).documentId!, neighborExcerpt:'合成相似摘要',
} };
await assert.rejects(checkDraftPublication(db,config,author,(await get(vectorOnly.entry)),async () => vectorCheck),
  /还无法判断两条是否属于同一事实/u);
assert.equal((await get(vectorOnly.entry)).status,'proposed');
assert.equal((await formal('vectoronlyfixture')),0);
(await markConflicted(db,vectorOnly.entry.id,{ ...(await get(vectorOnly.entry)).note, conflict:vectorCheck.conflict }));
assert.equal((await resolve(vectorOnly.entry,'supersede')).status,409);
assert.equal((await get(vectorOnly.entry)).status,'conflicted');
assert.equal((await get(refreshed)).status,'withdrawn');
assert.equal((await formal('vectoronlyfixture')),0);
assert.equal((await resolve(vectorOnly.entry,'reject')).status,200);
console.log('PASS legacy confirmation, ambiguous conditions and vector-only candidates stay private, unversioned replacement is denied');

const heading = '河谷地块边界遥感测量方法';
const contact = '通信联系人：fixture@example.invalid。';
const firstGrant = '校级观测基金（TEST202601）';
const secondGrant = '省级青年基金（TEST202602）';
const { documentId:paperId } = await uploadDocument(db,config,{
  file:new File([heading+'\n'+contact+'\n基金项目：'+firstGrant+'、'+secondGrant+'。'],'funding-fixture.txt',{type:'text/plain'}),
  material:'paper', uploadedBy:author.id, consentConfirmedBy:author.id,
});
await ingestDocument(db,config,paperId);
const paper = (await db.prepare('SELECT c.id,d.index_version FROM doc_chunks c JOIN documents d ON c.doc_id=d.id WHERE d.id=?').get(paperId));
assert(paper);
const paperSource = {kind:'document',id:paperId,chunkId:String(paper.id),version:String(paper.index_version)} as const;
const paperFacts = [
  {kind:'fact',content:heading+'的'+contact,evidence:contact,claim:'literature'},
  {kind:'fact',content:'《'+heading+'》受'+firstGrant+'资助。',evidence:firstGrant,claim:'literature'},
  {kind:'fact',content:'《'+heading+'》受'+secondGrant+'资助。',evidence:secondGrant,claim:'literature'},
] as const;
const paperDrafts = await createKnowledgeDrafts(deps,author,{source:paperSource,consentConfirmed:true},undefined,
  async () => ({runId:'mock-paper',drafts:[...paperFacts]}));
async function checkedPaperFact(fact: typeof paperFacts[number]) {
  const entry = paperDrafts.entries.find(entry => entry.content === fact.content);
  assert(entry);
  const response = await request('/api/v1/knowledge/'+entry.id+'/draft',author,{
    revision:entry.note?.revision,kind:'fact',content:fact.content,evidence:fact.evidence,evidenceReviewed:true,
  },'PATCH');
  assert.equal(response.status,200);
  return (await get(entry));
}
async function confirmPaperFact(entry: KnowledgeEntry) {
  const response = await request('/api/v1/knowledge/groups/'+paperDrafts.groupId+'/confirm/'+entry.id,author,
    {consentConfirmed:true,entryRevision:entry.note?.revision});
  assert.equal(response.status,200);
  const outcome = (await response.json() as ConfirmKnowledgeGroupResponse).results[0];
  assert.equal(outcome?.outcome,'active',outcome?.message);
}
const contactDraft = await checkedPaperFact(paperFacts[0]);
await confirmPaperFact(contactDraft);
const grantDraft = await checkedPaperFact(paperFacts[1]);
const grantResult = await checkDraftPublication(db,config,author,grantDraft,async (_db,_config,_entry,eligible) => {
  assert.equal(eligible?.(contactDraft.id),false);
  return {kind:'clear'};
});
(await assertStillDirectPublication(db,author,grantDraft,grantResult.vectorRevision));
await confirmPaperFact(grantDraft);
const secondDraft = await checkedPaperFact(paperFacts[2]);
await confirmPaperFact(secondDraft);
const similar = {...(await get(grantDraft)),content:'合成论文《'+heading+'》的资助来源为'+firstGrant+'。'};
const comparable = async (entry: KnowledgeEntry) => (await vectorCandidates(db,author,entry.content,embeddingModelKey(config),documentFact(entry))).ids;
assert((await comparable(similar)).has(grantDraft.id));
assert(!(await comparable(similar)).has(secondDraft.id));
assert(!(await comparable(similar)).has(contactDraft.id));
assert((await comparable({...similar,content:'《'+heading+'》仅受'+firstGrant+'资助。'})).has(secondDraft.id));
const unsupported = {...similar,content:similar.content.replace('TEST202601','TEST203001')};
assert((await comparable(unsupported)).has(contactDraft.id));
console.log('PASS 同一论文内有原文依据的不同项目及通讯信息分别入库，仍比较同一项目及无法确定的表述');
(await db.close());
