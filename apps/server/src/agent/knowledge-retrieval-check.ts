import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { citationEvidenceRequest, sourceRefKey, type AuthUser, type SourceRefV2 } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import type { PgDatabase } from '../db/pg-database.ts';
import { asWorkspaceUser } from '../db/application.ts';
import { stageSourceVersion, type StageSourceInput } from '../indexing/sources.ts';
import { IndexWorker } from '../indexing/worker.ts';
import type { KnowledgeVectorIndex } from '../indexing/qdrant.ts';
import { createTopic, admitRun, responseOf, runFor } from '../research/repo.ts';
import { ResearchRuntime } from '../research/runtime.ts';
import { mockResearchModels } from '../research/check-support.ts';
import { dependencyOf, sourceValid, validEvidence } from '../research/sources.ts';
import { readChatHistory, legacyResponse } from '../chat/service.ts';
import { getRunTrace } from '../trace/repo.ts';
import { EvidencePool } from './evidence.ts';
import { EvidenceContextBudget } from './context-budget.ts';
import { verifyAnswer } from './citations.ts';
import { createRetrieveTool, createReadPaperTool } from './tools.ts';
import { retrieveResearchKnowledge } from './knowledge-retrieval.ts';
import { readResearchSource } from './knowledge-sources.ts';
import { runAsk } from './ask-run.ts';
import { getLatestCheckpoint, parseCheckpoint } from './task-store.ts';
import { readSourceRef } from '../retrieval/unified.ts';

/** Runs only against a caller-provided, isolated synthetic PG/Qdrant environment. */
export async function checkResearchKnowledge(db: PgDatabase, config: AppConfig, user: AuthUser, workspace: string, vectors: KnowledgeVectorIndex, peer: AuthUser) {
  const under = <T>(run: () => Promise<T>) => asWorkspaceUser(db, user, workspace, run);
  const worker = new IndexWorker(db, config, { vectors });
  const token = 'researchintegrationprobe';
  const texts = {
    document: `${token} 原始资料要求样品在四摄氏度保存，并完整登记处理日期。`,
    wiki: `${token} 手册补充说明每次交接都应核对容器编号与保存记录。`,
    faq: `${token} 标准问答要求在批准条件下保存，并保留完整备份记录。`,
  };
  const vector = new Float32Array([1, 0, 0, 0]);
  const index = async (input: StageSourceInput) => {
    const staged = await under(() => stageSourceVersion(db, input));
    const job = await worker.claim(); assert.equal(job?.job_id, staged.jobId);
    assert.equal(await worker.process(job!), 'activated');
    return staged;
  };
  const input = (kind: 'document' | 'wiki' | 'faq', id: string, dependencies: StageSourceInput['dependencies'] = []): StageSourceInput => ({
    ...(kind === 'document' ? { sourceId: id } : {}), kind, title: `${kind} ${token}`, body: texts[kind], visibility: 'workspace', dependencies,
    metadata: kind === 'faq' ? { question: '合成样品怎样保存', answer: texts.faq, aliases: [],
      conditions: ['仅适用于合成测试样品'], counterexamples: [token + ' 不可适用的反例'] } : {}, modelKey: vectors.model.key,
    parts: [{ id: id + '-part', body: texts[kind], recordKind: kind === 'document' ? 'document_chunk' : kind === 'wiki' ? 'wiki_section' : 'faq_answer',
      locator: kind === 'document' ? { chunkId: id + '-part', page: 1, sectionPath: ['合成章节'] }
        : kind === 'wiki' ? { sectionId: id + '-part' } : { answerPartId: id + '-part' }, vector, vectorModel: vectors.model.key }],
  });
  const doc = await index(input('document', 'research-check-doc'));
  const dependency = [{ sourceId: doc.sourceId, revision: 1, contentHash: createHash('sha256').update(texts.document).digest('hex') }];
  const wiki = await index(input('wiki', 'research-check-wiki', dependency));
  const faq = await index(input('faq', 'research-check-faq', dependency));
  const ids = [doc.sourceId, wiki.sourceId, faq.sourceId];
  const opts = { vectors, embedQuery: async () => vector, authorizedSourceIds: ids };
  const pool = new EvidencePool();
  const deps = { db, config: { ...config, rerankEnabled: false }, pool, contextBudget: new EvidenceContextBudget() };
  const result = await under(() => retrieveResearchKnowledge(deps, { query: token, mode: 'hybrid', limit: 8 }, opts));
  assert.equal(result.details.hitCount, 3);
  assert.deepEqual(new Set(pool.all().map(e => e.kind === 'knowledge' ? e.source.kind : e.kind)), new Set(['document', 'wiki', 'faq']));
  assert.ok(result.content.some(c => c.type === 'text' && c.text.includes('仅适用于合成测试样品') && c.text.includes('不可适用的反例')));
  const rootKey = `${doc.sourceId}:1:${dependency[0]!.contentHash}`;
  assert.ok(pool.all().every(e => e.kind === 'knowledge' && e.originRootIds.length === 1 && e.originRootIds[0] === rootKey));
  const quotes = pool.all().map(e => ({ evidenceId: e.id, quote: e.kind === 'knowledge' ? texts[e.source.kind as keyof typeof texts] : '' }));
  const evidenceMap = new Map(pool.all().map(e => [e.id, e]));
  const verified = verifyAnswer(quotes.map(q => `综合分析结论[${q.evidenceId}]`).join('\n'), evidenceMap, { requireQuotes: true, quotes });
  assert.equal(verified.citations.length, 3); assert.equal(verified.quoteChecks.passed, 3);
  assert.ok(verified.citations.every(c => citationEvidenceRequest('synthetic-run', c)?.locator.kind === 'knowledge'));
  assert.equal(verifyAnswer('错误引用[E1]', evidenceMap, { requireQuotes: true, quotes: [{ evidenceId: 'E1', quote: '伪造的完整摘录无法在原文定位' }] }).citations.length, 0);
  const restored = new EvidencePool(); restored.restore(JSON.parse(JSON.stringify(pool.all())));
  assert.deepEqual(restored.all(), pool.all());
  const scoped = new EvidencePool();
  await under(() => createRetrieveTool({ ...deps, pool: scoped, validateScope: async () => new Set([doc.sourceId]) })
    .execute('scoped', { query: token, mode: 'keyword' }));
  assert.ok(scoped.size > 0 && scoped.all().every(e => e.kind === 'knowledge' && e.source.sourceId === doc.sourceId));
  const noScope = new EvidencePool();
  await under(() => createRetrieveTool({ ...deps, pool: noScope, validateScope: async () => new Set() }).execute('empty', { query: token, mode: 'keyword' }));
  assert.equal(noScope.size, 0);
  const excluded = new EvidencePool();
  await under(() => retrieveResearchKnowledge({ ...deps, pool: excluded }, { query: token + ' 不可适用的反例', mode: 'keyword' }, opts));
  assert.ok(excluded.all().every(e => e.kind === 'knowledge' && e.source.sourceId !== faq.sourceId));
  const anchor = pool.all().find(e => e.kind === 'knowledge' && e.source.kind === 'document')!;
  const page = await under(() => createReadPaperTool(deps).execute('read', { evidence_id: anchor.id, scope: 'full' }));
  assert.ok(page.details.evidenceIds.includes(anchor.id));

  // The actual durable executor must use the same three-source tool, persist it, and replay no model calls on history.
  const runtimeDir = join(config.repoRoot, 'tmp/checks/research-integration-' + randomUUID());
  await mkdir(runtimeDir, { recursive: true });
  const runtimeConfig = { ...deps.config, dbPath: join(runtimeDir, 'anchor.sqlite'), deepseekApiKey: 'synthetic-no-network' };
  let calls = 0;
  const kindsToIds = new Map<string, string>();
  const makeModels = () => { let first = true; return mockResearchModels({ toolCall: context => {
    calls++;
    if (first) { first = false; return { name: 'retrieve', arguments: { query: token, mode: 'keyword', limit: 8 } }; }
    const payload = JSON.stringify(context);
    for (const match of payload.matchAll(/\[(E\d+)\] 【(原始文档|Wiki 章节|FAQ 标准问答)】/gu)) kindsToIds.set(match[2]!, match[1]!);
    assert.equal(kindsToIds.size, 3, 'all three source kinds must reach the actual model context');
    return { name: 'submit_answer', arguments: { answer: [...kindsToIds].map(([kind, id]) => `${kind}参与综合分析[${id}]`).join('\n'),
      quotes: [...kindsToIds].map(([kind, id]) => ({ evidence_id: id, quote: texts[kind === '原始文档' ? 'document' : kind === 'Wiki 章节' ? 'wiki' : 'faq'] })),
      evidence_gaps: [], limits: ['合成模拟，不代表真实答案语义质量'], confidence_notes: [], conflicts: [] } };
  } }); };
  const runtime = new ResearchRuntime({ db, config: runtimeConfig, models: makeModels() });
  let answer;
  try {
    await under(async () => {
      const topic = await createTopic(db, user.id, '联合知识合成验收');
      const { run } = await admitRun(db, user, topic.id, randomUUID(), '联合查找 FAQ、Wiki 和原始文档并分析');
      answer = await runtime.execute(user.id, run.id);
      assert.equal(answer.answer.citations.length, 3);
      assert.equal(answer.answer.quoteChecks?.passed, 3);
      assert.equal(typeof answer.answer.retrievalDurationMs, 'number');
      assert.equal(answer.delivery.status, 'partial', 'excerpt matching does not certify semantic support');
      const trace = await getRunTrace(db, run.id); assert.equal(trace?.citationMap.filter(ref => ref.source).length, 3);
      const history = await readChatHistory(db, runtimeConfig, user, 'research:' + run.id);
      assert.ok('response' in history && history.response?.answer.citations.length === 3);
      assert.equal(responseOf(await runFor(db, user.id, run.id))?.answer.citations.length, 3);
      const before = calls; await runtime.execute(user.id, run.id); assert.equal(calls, before);
    });
  } finally { await runtime.shutdown(); }
  await under(async () => {
    const linear = await runAsk({ db, config: runtimeConfig, models: makeModels() }, {
      question: '现在分析保存要求', user, consentConfirmed: true,
    });
    assert.equal(linear.answer.citations.length, 3, 'temporary research uses the same knowledge retrieval');
    const checkpoint = await getLatestCheckpoint(db, linear.delivery.taskId!);
    assert.ok(checkpoint);
    assert.equal(parseCheckpoint(checkpoint).evidence.sources?.length, 3);
  });
  const wikiEvidence = pool.all().find(e => e.kind === 'knowledge' && e.source.sourceId === wiki.sourceId)!;
  await under(() => db.postgres.query("UPDATE platform_sources SET state='withdrawn' WHERE id=$1", [wiki.sourceId]));
  assert.equal(await under(() => sourceValid(db, user, dependencyOf(wikiEvidence))), false);
  const fresh = await under(() => validEvidence(db, user, restored.all()));
  assert.ok(fresh.every(e => e.kind === 'knowledge' && e.source.sourceId !== wiki.sourceId));
  assert.equal(await under(() => legacyResponse(db, config, user, answer!)), null, 'revoked history is retained but never exposed as current readable evidence');
  const stale = await under(() => retrieveResearchKnowledge({ ...deps, pool: new EvidencePool() }, { query: token, mode: 'keyword' }, opts));
  assert.equal(stale.details.hitCount, 2, 'stale Qdrant points cannot reintroduce withdrawn Wiki');
  const longParts = Array.from({length:6}, (_, n) => ({ id: 'research-page-' + n,
    body: 'paginatedresearchprobe 第' + n + '段。' + '按顺序核对已入库文本。'.repeat(160),
    locator: { chunkId:'research-page-' + n, page:n+1, sectionPath:['合成分页'] }, recordKind:'document_chunk', vector, vectorModel:vectors.model.key }));
  const paginated = await index({ sourceId:'research-page-doc',kind:'document',title:'合成完整阅读分页',body:longParts.map(p=>p.body).join('\n\n'),
    metadata:{},visibility:'workspace',modelKey:vectors.model.key,parts:longParts });
  const pagePool = new EvidencePool(), pageDeps = {...deps,pool:pagePool,contextBudget:new EvidenceContextBudget()};
  await under(()=>retrieveResearchKnowledge(pageDeps,{query:'paginatedresearchprobe',mode:'keyword',limit:1},{vectors,authorizedSourceIds:[paginated.sourceId]}));
  const pageAnchor = pagePool.all()[0]!;
  const firstPage = await under(()=>createReadPaperTool(pageDeps).execute('page-1',{evidence_id:pageAnchor.id,scope:'full',from:0}));
  const next = /下一批 from=(\d+)/u.exec(firstPage.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'));
  assert.ok(next && Number(next[1])>0 && Number(next[1])<6, 'full reading must advance only past displayed chunks');
  const lastPage = await under(()=>createReadPaperTool(pageDeps).execute('page-2',{evidence_id:pageAnchor.id,scope:'full',from:Number(next[1])}));
  assert.ok(lastPage.content.some(c=>c.type==='text'&&c.text.includes('已到本批解析文本末尾')));
  const personalInput = input('wiki', 'research-private');
  const personal = await index({...personalInput,visibility:'private'});
  const peerPool = new EvidencePool();
  await asWorkspaceUser(db,peer,workspace,()=>retrieveResearchKnowledge({...deps,pool:peerPool},{query:token,mode:'keyword'},
    {vectors,authorizedSourceIds:[personal.sourceId]}));
  assert.equal(peerPool.size,0,'private knowledge is filtered before candidate collection');
  const oldFaq = pool.all().find(e => e.kind === 'knowledge' && e.source.sourceId === faq.sourceId)!;
  assert.ok(oldFaq.kind === 'knowledge');
  const updated = input('faq', 'research-check-faq');
  await index({ ...updated, sourceId: faq.sourceId, expectedRevision: 1, body: texts.faq + '新版本',
    metadata: { ...updated.metadata, answer: texts.faq + '新版本' } });
  assert.equal(await under(() => sourceValid(db, user, dependencyOf(oldFaq))), false);
  assert.equal((await under(() => readSourceRef(db, oldFaq.source, false))).body, texts.faq, 'original FAQ revision is retained');
  const unpublished = await under(() => stageSourceVersion(db, input('wiki', 'research-draft')));
  const draftPool = new EvidencePool();
  await under(() => retrieveResearchKnowledge({ ...deps, pool: draftPool }, { query: token, mode: 'keyword' },
    { ...opts, authorizedSourceIds: [unpublished.sourceId] }));
  assert.equal(draftPool.size, 0, 'unpublished knowledge never enters research context');
  const ref = anchor.kind === 'knowledge' ? anchor.source : undefined;
  assert.ok(ref && ref.kind === 'document');
  await assert.rejects(under(() => readResearchSource(db, { ...ref, locator: { ...ref.locator, page: 99 } } as SourceRefV2)));
  const metrics = { status: 'PASS', fixture: 'research-three-source-v1', recall: { expected: 3, candidates: result.details.hitCount, modelVisible: pool.size },
    ranking: { sourceOrder: pool.all().map(e => e.kind === 'knowledge' ? sourceRefKey(e.source) : e.id), independentRoots: 1, algorithm: 'existing unified hybrid fusion / origin-family quotas' },
    context: { kinds: ['document', 'wiki', 'faq'], faqConditionsAndCounterexamples: true, renderedChars: result.details.renderedChars },
    citations: { exactQuotes: 3, nativeLocators: 3, forgedQuoteRejected: true },
    answer: { status: 'MOCK_ONLY', durableModelContextKinds: kindsToIds.size, modelCalls: calls, semanticQuality: 'NOT_RUN' },
    compatibility: { history: true, replayWithoutNewModelCall: true, restoredEvidence: true, narrowedAndEmptyScope: true,
      withdrawnSourceFiltered: true, privateSourceFiltered: true, draftExcluded: true, oldVersionRetained: true, fullReadingPagination: true },
    externalModelCalls: 0, liveDatabaseWrites: 0 };
  await writeFile(join(runtimeDir, 'result.json'), JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify({ ...metrics, evidence: runtimeDir }));
}
