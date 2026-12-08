import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError, type AuthUser, type ConfirmKnowledgeGroupResponse,
  type KnowledgeDraftSource, type ListKnowledgeEntriesResponse, type Role } from '@knowpilot/shared';
import { createLabModels } from '../agent/models.ts';
import { insertAskRecord } from '../agent/records.ts';
import { createApp } from '../app.ts';
import { createSession, SESSION_COOKIE } from '../auth/session.ts';
import { loadConfig } from '../config.ts';
import { openDb } from '../db/index.ts';
import { ingestDocument } from '../documents/ingest.ts';
import { prepareDocumentUpload, uploadDocument } from '../documents/upload.ts';
import { createResearchNote } from '../research-notes/repo.ts';
import { admitEntry } from './admit.ts';
import { assertKnowledgeDraftReady, createKnowledgeDrafts } from './drafts.ts';
import type { GenerateInput, GenerateOutput, KnowledgeDeps } from './generate.ts';
import { findById } from './repo.ts';

const root = mkdtempSync(join(tmpdir(), 'knowpilot-drafts-check-'));
const config = { ...loadConfig(), repoRoot: root, dbPath: join(root, 'test.sqlite'),
  uploadDir: join(root, 'test-uploads'), embedModelDir: join(root, 'no-embedding'), ocrEnabled: false,
  deepseekApiKey: undefined, modelBaseUrl: undefined, dataRoot: join(root, 'datasets'), codeRoots: [] };
const { db, migration } = openDb(config.dbPath);
const deps = { db, config, models: createLabModels() };
const app = (await createApp({ ...deps, schemaVersion: migration.toVersion, startedAt: Date.now() }));
const now = new Date();

async function member(id: string, role: Role = 'member'): Promise<AuthUser> {
  (await db.prepare(`INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at)
     VALUES (?,?,?,'offline-fixture',?,?,?)`).run(id,id,id,role,now.toISOString(),now.toISOString()));
  return { id, username: id, displayName: id, role, groupId: null };
}
async function cookie(user: AuthUser) {
  const { token } = (await createSession(db, { userId: user.id, now, idleDays: 7, maxDays: 30, ip: null, userAgent: null }));
  return SESSION_COOKIE + '=' + token;
}
function request(url: string, who: string | null, body?: object, method = 'POST') {
  const headers = new Headers(who === null ? {} : { cookie: who });
  if (body === undefined) return app.request(url, { headers });
  headers.set('content-type', 'application/json');
  return app.request(url, { headers, method, body: JSON.stringify(body) });
}
let modelCalls = 0;
async function fakeGenerate(_: KnowledgeDeps, input: GenerateInput): Promise<GenerateOutput> {
  modelCalls += 1;
  const excerpt = input.text;
  return { runId: 'fake-' + String(modelCalls), drafts: [{ kind: 'fact' as const, content: excerpt,
    evidence: excerpt, claim: input.sourceKind === 'document' ? 'literature' : 'experience',
    question: '并无这条问题', tags: [excerpt.slice(0, 8), '凭空标签'] }] };
}
const owner = (await member('draft-author'));
const outsider = (await member('draft-outsider'));
const reviewer = (await member('draft-reviewer', 'admin'));
const ownerCookie = (await cookie(owner));
const outsiderCookie = (await cookie(outsider));
const reviewerCookie = (await cookie(reviewer));
async function draft(source: KnowledgeDraftSource, user = owner, generate = fakeGenerate) {
  return (createKnowledgeDrafts(deps,user,{ source, consentConfirmed: true },undefined,generate));
}
async function ask(id: string, text: string, citationCount = 0) {
  (await insertAskRecord(db, { runId: id, question: '离线测试问题', askedAt: now.toISOString(), consentConfirmed: true,
    outcome: 'ok', deliveryStatus: 'verified', citationCount, gapCount: 0, rounds: 1, durationMs: 1,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    warnings: [], answerPreview: text, userId: owner.id }));
}
function confirm(groupId: string, who = ownerCookie, entryId?: string, entryRevision?: number) {
  const path = '/api/v1/knowledge/groups/' + groupId + '/confirm';
  return request(entryId === undefined ? path : path + '/' + encodeURIComponent(entryId),who,{
    consentConfirmed: true, ...(entryRevision === undefined ? {} : {entryRevision}),
  });
}
async function itemList(who: string) {
  const result = await request('/api/v1/knowledge',who);
  assert.equal(result.status,200);
  return (await result.json() as ListKnowledgeEntriesResponse).items;
}

try {
  const manualText = '离线安全回归人工来源的可确认正文。';
  const askText = '离线问答选段用于验证可追溯来源。';
  const noteText = '离线笔记正文用于验证私有来源的撤权。';
  const docText = '离线资料片段用于验证上传文档索引。';
  (await ask('draft-ask-run',askText));
  const note = (await createResearchNote(db,owner.id,{
    title: '模拟笔记', body: noteText, tags: [], runs: [{ runId: 'draft-ask-run', mode: 'answer' }],
  }));
  (await ask('draft-ask-missing-trace', noteText, 1));
  const incomplete = (await createResearchNote(db,owner.id,{
    title: '合成缺失追踪', body: noteText, tags: [], runs: [{ runId: 'draft-ask-missing-trace', mode: 'answer' }],
  }));
  const { documentId } = await uploadDocument(db,config,{
    file: new File([docText],'offline-draft.txt',{type:'text/plain'}),
    material: 'paper', uploadedBy: owner.id, consentConfirmedBy: owner.id,
  });
  await ingestDocument(db,config,documentId);
  const chunk = (await db.prepare(`SELECT c.id,d.index_version FROM doc_chunks c
      JOIN documents d ON d.id=c.doc_id WHERE d.id=? LIMIT 1`).get(documentId))!;
  const manual = { kind: 'manual', text:manualText } as const;
  const answer = { kind: 'ask',id:'draft-ask-run',excerpt:askText } as const;
  const noteSource = { kind:'note',id:note.id,revision:note.revision } as const;
  const document = { kind:'document',id:documentId,chunkId:String(chunk.id),version:String(chunk.index_version) } as const;
  const sourceHeading = '合成论文题名：多时相观测中的重复测量';
  (await db.prepare('UPDATE doc_chunks SET page=1 WHERE id=?').run(document.chunkId));
  (await db.prepare('INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES(?,?,1,?,?,1,20,?)')
    .run('draft-title-chunk', documentId, sourceHeading+'\n只有作者可核对的相邻测试正文。', sourceHeading, JSON.stringify([sourceHeading])));

  const beforeCalls = modelCalls;
  assert.equal((await request('/api/v1/knowledge/drafts',null,{source:noteSource,consentConfirmed:true})).status,401);
  assert.equal((await request('/api/v1/knowledge/drafts',ownerCookie,{source:noteSource})).status,400);
  assert.equal((await request('/api/v1/knowledge/drafts',reviewerCookie,{source:noteSource,consentConfirmed:true})).status,404);
  assert.equal((await request('/api/v1/knowledge/drafts',outsiderCookie,{source:answer,consentConfirmed:true})).status,404);
  await assert.rejects(draft({...document,id:'unrelated-document'}), (error) => error instanceof AppError && error.httpStatus === 404);
  await assert.rejects(draft({...noteSource,revision:99}), (error) => error instanceof AppError && error.httpStatus === 409);
  await assert.rejects(draft({kind:'note',id:incomplete.id,revision:incomplete.revision}),
    (error) => error instanceof AppError && error.httpStatus === 404);
  assert.equal(modelCalls,beforeCalls);
  console.log('PASS consent, member/admin isolation, document membership, revision and inaccessible cited note without trace');

  const generated = await Promise.all([manual,answer,noteSource,document].map(async (source) => (await draft(source,owner,
    async (ctx,input) => {
      const generated = await fakeGenerate(ctx,input);
      if (source.kind !== 'document') return generated;
      assert.deepEqual(input.documentContext,{title:'offline-draft.txt',page:1,heading:sourceHeading});
      assert.equal(input.text,docText);
      return { ...generated, drafts:[...generated.drafts,{...generated.drafts[0]!,kind:'lesson'}] };
    },
  ))));
  for (const [index, source] of [manual,answer,noteSource,document].entries()) {
    const entry = generated[index]!.entries[0]!;
    assert.equal(entry.note?.draftSource?.kind,source.kind);
    assert.equal(entry.note?.draftSource?.by,owner.id);
    assert.equal(entry.note?.draftDetails?.question,undefined);
    assert.equal(entry.note?.draftDetails?.tags?.length,1);
  }
  assert.equal(generated[1]!.entries[0]!.note?.draftSource?.excerptVerification,'matched');
  assert.equal(generated[1]!.entries[0]!.note?.draftDetails?.claim,'inference');
  const fabricatedByClient = await draft({...answer, excerpt:'这句话由作者输入，与服务端保存的答复摘要不同。'});
  assert.equal(fabricatedByClient.entries[0]!.note?.draftSource?.excerptVerification,'submitted');
  assert.equal(fabricatedByClient.entries[0]!.note?.draftDetails?.claim,'inference');
  assert.equal((await draft(manual)).groupId,generated[0]!.groupId);
  assert.equal(modelCalls,beforeCalls+5);
  assert.equal((await itemList(outsiderCookie)).length,0);
  assert.equal((await itemList(reviewerCookie)).length,0);
  assert.equal((await confirm(generated[2]!.groupId,reviewerCookie)).status,404);
  assert.equal((await db.prepare("SELECT id FROM documents WHERE material='knowledge'").all()).length,0);
  console.log('PASS four origins, scoped audit evidence, honest unmatched excerpt, idempotent generation and initial GC-12');

  const snippet = '长笔记中的合成片段用于验证选段权限与版本。';
  const prefix = '合成表情🙂\r\n';
  const longNote = (await createResearchNote(db,owner.id,{
    title:'长笔记选段',body:prefix+snippet+'\r\n'+'填'.repeat(5000),tags:[],runs:[],
  }));
  const start = prefix.replace(/\r\n?/gu,'\n').length;
  const selection = {start,end:start+snippet.length};
  const longSource = {kind:'note', id:longNote.id, revision:longNote.revision} as const;
  await assert.rejects(draft(longSource),(error)=>error instanceof AppError && error.httpStatus===400);
  await assert.rejects(draft({...longSource,selection:{start,end:9000}}),
    (error)=>error instanceof AppError && error.httpStatus===400);
  await assert.rejects(draft({...longSource,selection:{start:prefix.indexOf('🙂')+1,end:start+snippet.length}}),
    (error)=>error instanceof AppError && error.httpStatus===400);
  await assert.rejects(draft({...longSource,selection},reviewer),(error)=>error instanceof AppError && error.httpStatus===404);
  const longDraft = (await draft({...longSource,selection})).entries[0]!;
  assert.equal(longDraft.content,snippet);
  assert.equal(longDraft.note?.draftSource?.excerpt,snippet);
  assert.equal(longDraft.note?.draftSource?.kind,'note');
  assert.deepEqual(longDraft.note.draftSource.selection,selection);
  (await assertKnowledgeDraftReady(db,longDraft));
  (await db.prepare('UPDATE research_notes SET revision=revision+1 WHERE id=?').run(longNote.id));
  await assert.rejects(async ()=>(await assertKnowledgeDraftReady(db,longDraft)),(error)=>error instanceof AppError && error.httpStatus===409);
  console.log('PASS long saved note authorized range, normalized UTF-16 offsets, wrong owner and revision');

  const falseConclusion = '该方法适用于高温连续标定';
  const negatedText = '没有证据表明' + falseConclusion + '。';
  const negatedDraft = await draft({kind:'manual',text:negatedText},owner,async ()=>({
    runId:'fake-negation', drafts:[{kind:'fact',content:falseConclusion,evidence:negatedText,claim:'experience'}],
  }));
  assert.equal(negatedDraft.entries[0]?.note?.draftDetails?.claim,'unclassified');
  const negationResult = await (await confirm(negatedDraft.groupId)).json() as ConfirmKnowledgeGroupResponse;
  assert.equal(negationResult.results[0]?.outcome,'skipped');
  console.log('PASS literal substring dropping original negation requires an author edit');

  const unsupported = await draft({kind:'manual',text:'原文没有说明任何正确百分比。'},owner,async (_,input) => ({
    runId:'fake-unsupported', drafts:[{kind:'fact',content:'实测准确率达到百分之九十九。',evidence:input.text,claim:'experience'}],
  }));
  const unsupportedId = unsupported.entries[0]!.id;
  assert.equal(unsupported.entries[0]!.note?.draftDetails?.claim,'unclassified');
  let results = await (await confirm(unsupported.groupId)).json() as ConfirmKnowledgeGroupResponse;
  assert.equal(results.results[0]?.outcome,'skipped');
  assert.equal((await db.prepare("SELECT id FROM documents WHERE material='knowledge'").all()).length,0);
  const updateBody = { revision:1,kind:'lesson',content:'作者核对原文后补充可确认的说明。' };
  const editUrl = '/api/v1/knowledge/' + unsupportedId + '/draft';
  assert.equal((await request(editUrl,reviewerCookie,updateBody,'PATCH')).status,404);
  assert.equal((await request(editUrl,ownerCookie,updateBody,'PATCH')).status,200);
  assert.equal((await request(editUrl,ownerCookie,updateBody,'PATCH')).status,409);
  assert.equal((await findById(db,unsupportedId))?.note?.draftDetails?.claim,'edited');
  results = await (await confirm(unsupported.groupId)).json() as ConfirmKnowledgeGroupResponse;
  assert.equal(results.results[0]?.outcome,'active');
  const replays = await Promise.all([confirm(unsupported.groupId),confirm(unsupported.groupId)]);
  for (const response of replays) assert.equal((await response.json() as ConfirmKnowledgeGroupResponse).results[0]?.outcome,'skipped');
  assert.equal((await db.prepare("SELECT id FROM documents WHERE material='knowledge'").all()).length,1);
  assert.equal((await itemList(reviewerCookie)).find((entry)=>entry.id===unsupportedId)?.note?.draftSource,undefined);
  console.log('PASS fabricated prose blocked, owner revision conflict, manual confirmation, searchable entry dedup and origin redaction');

  const pending = generated[2]!.entries[0]!;
  for (const [action,body] of [['resolve',{ resolution:'reject' }],['withdraw',{}]] as const) {
    const nonexistent = await request('/api/v1/knowledge/unknown-draft/' + action,reviewerCookie,body);
    const privateDraft = await request('/api/v1/knowledge/' + pending.id + '/' + action,reviewerCookie,body);
    assert.equal(privateDraft.status,404);
    assert.equal(nonexistent.status,404);
    assert.equal((await privateDraft.json() as {error:{message:string}}).error.message,
      (await nonexistent.json() as {error:{message:string}}).error.message);
  }
  assert.equal((await request('/api/v1/knowledge/' + pending.id + '/reject',ownerCookie,{})).status,200);
  assert.equal((await itemList(reviewerCookie)).some((entry)=>entry.id===pending.id),false);
  const asked = generated[1]!.entries[0]!;
  (await db.prepare('DELETE FROM ask_records WHERE run_id=?').run('draft-ask-run'));
  const revoked = (await itemList(ownerCookie)).find((entry)=>entry.id===asked.id)!;
  assert.equal(revoked.note?.draftSource,undefined);
  assert.equal(revoked.content.includes(askText),false);
  results = await (await confirm(generated[1]!.groupId)).json() as ConfirmKnowledgeGroupResponse;
  assert.equal(results.results[0]?.outcome,'skipped');
  assert.equal((await findById(db,asked.id))?.status,'proposed');

  const retry = {kind:'manual',text:'模型失败后只允许真正完成的草稿落库。'} as const;
  await assert.rejects(draft(retry,owner,async()=>{ throw new Error('synthetic generation failure'); }));
  assert.equal((await draft(retry)).entries.length,1);
  const changedDuringGenerate = (await createResearchNote(db,owner.id,{title:'合成撤权测试',body:'生成等待期间撤回的合成笔记。',tags:[],runs:[]}));
  await assert.rejects(draft({kind:'note',id:changedDuringGenerate.id,revision:1},owner,async (d,i)=>{
    (await db.prepare('DELETE FROM research_notes WHERE id=?').run(changedDuringGenerate.id));
    return fakeGenerate(d,i);
  }), (error) => error instanceof AppError && error.httpStatus === 404);
  assert.ok(!(await itemList(ownerCookie)).some((entry)=>entry.content.includes('生成等待期间撤回')));
  console.log('PASS private reject remains invisible, revoked source redaction, generation failure retry and in-flight revocation');

  async function verifySingleEntryAdmission() {
    const documentBatch = generated[3]!;
    const [selected, sibling] = documentBatch.entries;
    assert(selected && sibling);
    // Exercise existing drafts that pre-date the new display fields.
    (await db.prepare("UPDATE knowledge_entries SET note=json_remove(note,'$.draftSource.documentContext') WHERE group_id=?").run(documentBatch.groupId));
    const currentDocument = (await itemList(ownerCookie)).find(entry=>entry.id===selected.id)?.note?.draftSource;
    assert(currentDocument?.kind==='document');
    assert.deepEqual(currentDocument.documentContext,{title:'offline-draft.txt',page:1,heading:sourceHeading});
    const evidencePath = '/api/v1/knowledge/'+selected.id+'/draft/evidence?revision=1';
    const preview = await request(evidencePath,ownerCookie);
    assert.equal(preview.status,200);
    assert.equal(preview.headers.get('cache-control'),'private, no-store');
    assert.equal((await preview.json() as {excerpt:string | null}).excerpt,selected.content);
    for (const who of [outsiderCookie,reviewerCookie]) {
      assert.equal((await request(evidencePath,who)).status,404);
      assert.equal((await confirm(documentBatch.groupId,who,selected.id)).status,404);
      assert.equal((await itemList(who)).some(entry=>entry.id===selected.id),false);
    }
    assert.equal((await confirm(documentBatch.groupId,ownerCookie,longDraft.id)).status,404);
    assert.equal((await confirm(documentBatch.groupId,ownerCookie,' invalid ID ')).status,400);
    for (const entry of [selected,sibling]) assert.equal((await findById(db,entry.id))?.status,'proposed');
    const staleConfirmation = await confirm(documentBatch.groupId,ownerCookie,selected.id,2);
    assert.equal((await staleConfirmation.json() as ConfirmKnowledgeGroupResponse).results[0]?.outcome,'skipped');
    assert.equal((await findById(db,selected.id))?.status,'proposed');
    const one = await confirm(documentBatch.groupId,ownerCookie,selected.id,1);
    assert.equal(one.status,200);
    const receipt = (await one.json() as ConfirmKnowledgeGroupResponse).results;
    assert.deepEqual(receipt.map(item=>[item.entryId,item.outcome]),[[selected.id,'active']]);
    const published = (await findById(db,selected.id))!;
    assert.equal((await findById(db,sibling.id))?.status,'proposed');
    const indexed = (await db.prepare('SELECT group_concat(text) AS body FROM doc_chunks WHERE doc_id=?').get(published.documentId))?.body;
    assert.equal(typeof indexed,'string');
    assert.match(String(indexed),/offline-draft\.txt/);
    assert.ok(String(indexed).includes(sourceHeading));
    assert.ok(!String(indexed).includes('相邻测试正文'));
    const replay = await confirm(documentBatch.groupId,ownerCookie,selected.id);
    assert.equal((await replay.json() as ConfirmKnowledgeGroupResponse).results[0]?.outcome,'skipped');
    assert.equal((await findById(db,sibling.id))?.status,'proposed');
    console.log('PASS single-entry authorization, siblings untouched, legacy source context and searchable publication');

    const documentEditPath = '/api/v1/knowledge/' + sibling.id + '/draft';
    const rewrite = {revision:1,kind:'fact',content:'这篇合成论文记录了多时相观测中的重复测量。'};
    assert.equal((await request(documentEditPath,ownerCookie,rewrite,'PATCH')).status,200);
    assert.equal((await request(documentEditPath+'/evidence?revision=1',ownerCookie)).status,409);
    const unmatched = await request(documentEditPath+'/evidence?revision=2',ownerCookie);
    assert.equal(unmatched.status,200);
    assert.deepEqual(await unmatched.json(),{title:'offline-draft.txt',page:1,excerpt:null,before:currentDocument.excerpt,after:''});
    const blocked = await confirm(documentBatch.groupId,ownerCookie,sibling.id,2);
    assert.match((await blocked.json() as ConfirmKnowledgeGroupResponse).results[0]?.message ?? '',/仍需补充原文依据/);
    assert.equal((await findById(db,sibling.id))?.note?.draftDetails?.claim,'unclassified');
    const reviewed = {...rewrite,revision:2,evidence:sourceHeading,evidenceReviewed:true};
    assert.equal((await request(documentEditPath,reviewerCookie,reviewed,'PATCH')).status,404);
    assert.equal((await request(documentEditPath,ownerCookie,{...reviewed,evidenceReviewed:false},'PATCH')).status,400);
    assert.equal((await request(documentEditPath,ownerCookie,{...reviewed,evidence:'这句说明从来没有出现在资料中。'},'PATCH')).status,400);
    assert.equal((await request(documentEditPath,ownerCookie,reviewed,'PATCH')).status,200);
    assert.deepEqual((await findById(db,sibling.id))?.note?.draftDetails,{
      claim:'edited',evidence:sourceHeading,evidenceCheckedByAuthor:true,
    });
    (await assertKnowledgeDraftReady(db,(await findById(db,sibling.id))!));
    const editAgain = {...rewrite,revision:3,content:'这篇合成论文再次调整了此前引用的表述。'};
    assert.equal((await request(documentEditPath,ownerCookie,editAgain,'PATCH')).status,200);
    const updated = (await findById(db,sibling.id))!;
    assert.equal(updated.note?.draftDetails?.evidenceCheckedByAuthor,undefined);
    await assert.rejects(async ()=>(await assertKnowledgeDraftReady(db,updated)),/需补充原文依据/);
    (await db.prepare('UPDATE documents SET index_version=index_version+1 WHERE id=?').run(documentId));
    try {
      assert.equal((await request(documentEditPath+'/evidence?revision=4',ownerCookie)).status,409);
    } finally {
      (await db.prepare('UPDATE documents SET index_version=index_version-1 WHERE id=?').run(documentId));
    }
    console.log('PASS document rewrite needs matched evidence and explicit author review; same-page quote supported; later edits reopen review');
  }

  const stagedTitle = '离线暫停发布可见性探针';
  const staged = await prepareDocumentUpload(config,{
    file: new File([stagedTitle],'paused.txt',{type:'text/plain'}),
    material:'knowledge',title:stagedTitle,uploadedBy:owner.id,consentConfirmedBy:owner.id,
  });
  const original = staged.stageOriginal();
  try {
    const paths = ['/api/v1/documents', '/api/v1/quick-search?q=' + encodeURIComponent(stagedTitle),
      '/api/v1/search?mode=keyword&q=' + encodeURIComponent(stagedTitle)];
    for (const path of paths) {
      const response = await request(path,outsiderCookie);
      assert.equal(response.status,200);
      const body = await response.json() as { items?: unknown[]; hits?: unknown[] };
      const matches = body.items ?? body.hits;
      assert.ok(Array.isArray(matches),path);
      assert.ok(!JSON.stringify(matches).includes(stagedTitle),path);
    }
    assert.equal((await request('/api/v1/documents/' + staged.id + '/file',outsiderCookie)).status,404);
    assert.equal((await db.prepare('SELECT id FROM documents WHERE id=?').get(staged.id)),undefined);
  } finally {
    original.dispose();
  }
  console.log('PASS paused publication hides metadata, quick title, index and direct original routes');

  const documentDraft = generated[3]!.entries[0]!;
  let validations = 0;
  await assert.rejects(admitEntry(db,config,{ entry:documentDraft,actor:{id:owner.id},note:documentDraft.note,
    revalidate: async () => {
      validations += 1;
      if (validations === 2) (await db.prepare("UPDATE documents SET status='failed' WHERE id=?").run(documentId));
      (await assertKnowledgeDraftReady(db,documentDraft));
    },
  }), (error) => error instanceof AppError && error.httpStatus===404);
  assert.equal(validations,2);
  assert.equal(readdirSync(config.uploadDir).some((name)=>name.startsWith('.draft-')),false);
  assert.equal((await findById(db,documentDraft.id))?.status,'proposed');
  assert.equal((await db.prepare("SELECT id FROM documents WHERE material='knowledge'").all()).length,1);
  assert.equal((await db.prepare('PRAGMA integrity_check').get())?.integrity_check,'ok');
  const stale = generated[0]!.entries[0]!;
  const staleEdit = {revision:1,kind:'lesson',content:'另一 SQLite 写者已经更新这一段待发布内容。'};
  assert.equal((await request('/api/v1/knowledge/' + stale.id + '/draft',ownerCookie,staleEdit,'PATCH')).status,200);
  await assert.rejects(async ()=>(await assertKnowledgeDraftReady(db,stale)),(error)=>error instanceof AppError && error.httpStatus===409);
  console.log('PASS serialized source and revision guards, unpublished document rollback and staging cleanup');

  const pendingPublication = generated[0]!.entries[0]!;
  const current = (await findById(db,pendingPublication.id))!;
  const quantities = async () => (await Promise.all([
    'documents', 'doc_chunks', 'doc_chunks_fts',
  ].map(async (table) => (await db.prepare('SELECT COUNT(*) AS n FROM ' + table).get())?.n)));
  const beforePublication = (await quantities());
  const beforeFiles = readdirSync(config.uploadDir).sort();
  (await db.exec(`CREATE TEMP TRIGGER abort_fixture_activation
    BEFORE UPDATE ON knowledge_entries WHEN NEW.status='active'
    BEGIN SELECT RAISE(ABORT, 'fixture activation write failure'); END`));
  const publish = async () => (await admitEntry(db,config,{
    entry:current, actor:{id:owner.id}, note:current.note, revalidate: async () => (await assertKnowledgeDraftReady(db,current)),
  }));
  try {
    await assert.rejects(publish(), /fixture activation write failure/);
    assert.deepEqual((await quantities()),beforePublication);
    assert.deepEqual(readdirSync(config.uploadDir).sort(),beforeFiles);
    assert.equal((await findById(db,current.id))?.status,'proposed');
  } finally {
    (await db.exec('DROP TRIGGER abort_fixture_activation'));
  }
  (await db.exec(`CREATE TEMP TABLE fixture_commit_parent (id TEXT PRIMARY KEY);
    CREATE TEMP TABLE fixture_commit_child (id TEXT REFERENCES fixture_commit_parent(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TEMP TRIGGER abort_fixture_commit
    BEFORE UPDATE ON knowledge_entries WHEN NEW.status='active'
    BEGIN INSERT INTO fixture_commit_child VALUES ('missing-parent'); END`));
  try {
    await assert.rejects(publish(), /FOREIGN KEY constraint failed/);
    assert.deepEqual((await quantities()),beforePublication);
    assert.deepEqual(readdirSync(config.uploadDir).sort(),beforeFiles);
    assert.equal((await findById(db,current.id))?.status,'proposed');
  } finally {
    (await db.exec('DROP TRIGGER abort_fixture_commit'));
  }
  const restoredPublication = await publish();
  assert.equal((await findById(db,current.id))?.status,'active');
  assert.equal((await quantities())[0],Number(beforePublication[0])+1);
  assert.ok(Number((await quantities())[2])>Number(beforePublication[2]));
  assert.equal((await request('/api/v1/documents/' + restoredPublication.documentId + '/file',outsiderCookie)).status,200);
  console.log('PASS actual write and deferred COMMIT failures roll back doc/FTS/entry and remove staged and promoted files before retry');
  (await db.prepare("UPDATE documents SET status='ready' WHERE id=?").run(documentId));
  await verifySingleEntryAdmission();
} finally {
  (await db.close());
  rmSync(root,{recursive:true,force:true});
}
