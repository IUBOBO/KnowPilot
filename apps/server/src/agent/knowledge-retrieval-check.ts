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
  const originals = [
    {id:'research-original',title:'样品保存记录',body:token+' 原始资料要求样品在四摄氏度保存，并完整登记处理日期。'},
    {id:'research-handbook',title:'样品交接手册',body:token+' 每次交接都应核对容器编号与保存记录。'},
    {id:'research-method',title:'样品记录方法说明',body:token+' 记录方法要求对批准条件和原始数据完整备份。'},
  ] as const;
  const vector = new Float32Array([1, 0, 0, 0]);
  const index = async (input: StageSourceInput) => {
    const staged = await under(() => stageSourceVersion(db, input));
    const job = await worker.claim(); assert.equal(job?.job_id, staged.jobId);
    assert.equal(await worker.process(job!), 'activated');
    return staged;
  };
  const input = (id:string,title:string,body:string):StageSourceInput=>({
    sourceId:id,kind:'document',title,body,visibility:'workspace',metadata:{originalHash:createHash('sha256').update(body).digest('hex')},modelKey:vectors.model.key,
    parts:[{id:id+'-part',body,recordKind:'document_chunk',locator:{chunkId:id+'-part',page:1,sectionPath:['合成章节']},vector,vectorModel:vectors.model.key}],
  });
  for(const document of originals)await index(input(document.id,document.title,document.body));
  const [doc,handbook,method]=originals;
  const ids=originals.map(d=>d.id);
  const opts = { vectors, embedQuery: async () => vector, authorizedSourceIds: ids };
  const pool = new EvidencePool();
  const deps = { db, config: { ...config, rerankEnabled: false }, pool, contextBudget: new EvidenceContextBudget() };
  const result = await under(() => retrieveResearchKnowledge(deps, { query: token, mode: 'hybrid', limit: 8 }, opts));
  assert.equal(result.details.hitCount, 3);
  assert.deepEqual(new Set(pool.all().map(e=>e.kind==='knowledge'&&e.source.kind==='document'?e.source.sourceId:undefined)),new Set(ids));
  const quotes=pool.all().map(e=>{
    assert.ok(e.kind==='knowledge');
    const document=originals.find(d=>d.id===e.source.sourceId)!;
    const root=document.id+':1:'+createHash('sha256').update(document.body).digest('hex');
    assert.deepEqual(e.originRootIds,[root]);
    assert.ok(result.content.some(c=>c.type==='text'&&c.text.includes(document.body)));
    return {evidenceId:e.id,quote:document.body};
  });
  const evidenceMap = new Map(pool.all().map(e => [e.id, e]));
  const verified = verifyAnswer(quotes.map(q => `综合分析结论[${q.evidenceId}]`).join('\n'), evidenceMap, { requireQuotes: true, quotes });
  assert.equal(verified.citations.length, 3); assert.equal(verified.quoteChecks.passed, 3);
  assert.ok(verified.citations.every(c => citationEvidenceRequest('synthetic-run', c)?.locator.kind === 'knowledge'));
  assert.equal(verifyAnswer('错误引用[E1]', evidenceMap, { requireQuotes: true, quotes: [{ evidenceId: 'E1', quote: '伪造的完整摘录无法在原文定位' }] }).citations.length, 0);
  const restored = new EvidencePool(); restored.restore(JSON.parse(JSON.stringify(pool.all())));
  assert.deepEqual(restored.all(), pool.all());
  const scoped = new EvidencePool();
  await under(() => createRetrieveTool({ ...deps, pool: scoped, validateScope: async () => new Set([doc.id]) })
    .execute('scoped', { query: token, mode: 'keyword' }));
  assert.ok(scoped.size > 0 && scoped.all().every(e => e.kind === 'knowledge' && e.source.sourceId === doc.id));
  const noScope = new EvidencePool();
  await under(() => createRetrieveTool({ ...deps, pool: noScope, validateScope: async () => new Set() }).execute('empty', { query: token, mode: 'keyword' }));
  assert.equal(noScope.size, 0);
  const anchor = pool.all().find(e => e.kind === 'knowledge' && e.source.kind === 'document')!;
  const firstRead = await under(() => createReadPaperTool(deps).execute('read', { evidence_id: anchor.id, scope: 'full' }));
  assert.ok(firstRead.details.evidenceIds.includes(anchor.id));

  // Exercise the same tool through the durable executor and replay the stored answer without model calls.
  const runtimeDir = join(config.repoRoot, 'tmp/checks/research-integration-' + randomUUID());
  await mkdir(runtimeDir, { recursive: true });
  const runtimeConfig = { ...deps.config, dbPath: join(runtimeDir, 'anchor.sqlite'), deepseekApiKey: 'synthetic-no-network' };
  let calls = 0;
  const makeModels = () => { let first = true; return mockResearchModels({ toolCall: context => {
    calls++;
    if (first) { first = false; return { name: 'retrieve', arguments: { query: token, mode: 'keyword', limit: 8 } }; }
    const payload=JSON.stringify(context);
    const references=originals.map(doc=>{
      const header=new RegExp('\\[(E\\d+)\\] 【原始文档】《'+doc.title+'》','u').exec(payload);
      assert.ok(header&&payload.includes(doc.body),'actual model must see the cited document and its original text: '+doc.title);
      return {doc,id:header[1]!};
    });
    return { name: 'submit_answer', arguments: { answer: references.map(({doc,id})=>doc.title+'参与综合分析['+id+']').join('\n'),
      quotes: references.map(({doc,id})=>({evidence_id:id,quote:doc.body})),
      evidence_gaps: [], limits: ['合成模拟，不代表真实答案语义质量'], confidence_notes: [], conflicts: [] } };
  } }); };
  const runtime = new ResearchRuntime({ db, config: runtimeConfig, models: makeModels() });
  let answer;
  try {
    await under(async () => {
      const topic = await createTopic(db, user.id, '联合知识合成验收');
      const { run } = await admitRun(db, user, topic.id, randomUUID(), '联合查找原始记录、手册和方法说明并分析');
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
  const handbookEvidence = pool.all().find(e => e.kind === 'knowledge' && e.source.sourceId === handbook.id)!;
  await under(() => db.postgres.query("UPDATE platform_sources SET state='withdrawn' WHERE id=$1", [handbook.id]));
  assert.equal(await under(() => sourceValid(db, user, dependencyOf(handbookEvidence))), false);
  const fresh = await under(() => validEvidence(db, user, restored.all()));
  assert.ok(fresh.every(e => e.kind === 'knowledge' && e.source.sourceId !== handbook.id));
  assert.equal(await under(() => legacyResponse(db, config, user, answer!)), null, 'revoked history is retained but never exposed as current readable evidence');
  const stale = await under(() => retrieveResearchKnowledge({ ...deps, pool: new EvidencePool() }, { query: token, mode: 'keyword' }, opts));
  assert.equal(stale.details.hitCount, 2, 'stale Qdrant points cannot reintroduce withdrawn document');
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
  const personalInput = input('research-private','合成私有资料',token+' 仅本人可见的记录。');
  const personal = await index({...personalInput,visibility:'private'});
  const peerPool = new EvidencePool();
  await asWorkspaceUser(db,peer,workspace,()=>retrieveResearchKnowledge({...deps,pool:peerPool},{query:token,mode:'keyword'},
    {vectors,authorizedSourceIds:[personal.sourceId]}));
  assert.equal(peerPool.size,0,'private knowledge is filtered before candidate collection');
  const priorMethod=pool.all().find(e=>e.kind==='knowledge'&&e.source.sourceId===method.id)!;
  assert.ok(priorMethod.kind==='knowledge');
  const revision=await index({...input(method.id,method.title,method.body+'新版本'),expectedRevision:1});
  assert.equal(revision.revision,2);
  assert.equal(await under(()=>sourceValid(db,user,dependencyOf(priorMethod))),false);
  assert.equal((await under(()=>readSourceRef(db,priorMethod.source,false))).body,method.body,'historical document text must remain readable');
  const unpublished=await under(()=>stageSourceVersion(db,input('research-draft','待处理资料',token+' 等待索引的新资料。')));
  const draftPool = new EvidencePool();
  await under(() => retrieveResearchKnowledge({ ...deps, pool: draftPool }, { query: token, mode: 'keyword' },
    { ...opts, authorizedSourceIds: [unpublished.sourceId] }));
  assert.equal(draftPool.size, 0, 'pending documents never enter research context');
  const pending=await worker.claim();assert.equal(pending?.job_id,unpublished.jobId);assert.equal(await worker.process(pending!),'activated');
  const ref = anchor.kind === 'knowledge' ? anchor.source : undefined;
  assert.ok(ref && ref.kind === 'document');
  await assert.rejects(under(() => readResearchSource(db, { ...ref, locator: { ...ref.locator, page: 99 } } as SourceRefV2)));
  const metrics = { status: 'PASS', fixture: 'research-three-documents-v1', recall: { expected: 3, candidates: result.details.hitCount, modelVisible: pool.size },
    ranking: { sourceOrder: pool.all().map(e => e.kind === 'knowledge' ? sourceRefKey(e.source) : e.id), independentRoots: 3, algorithm: 'existing unified hybrid fusion / origin-family quotas' },
    context: { documents: originals.map(d=>d.title), renderedChars: result.details.renderedChars },
    citations: { exactQuotes: 3, nativeLocators: 3, forgedQuoteRejected: true },
    answer: { status: 'MOCK_ONLY', durableModelContextDocuments: originals.length, modelCalls: calls, semanticQuality: 'NOT_RUN' },
    compatibility: { history: true, replayWithoutNewModelCall: true, restoredEvidence: true, narrowedAndEmptyScope: true,
      withdrawnSourceFiltered: true, privateSourceFiltered: true, draftExcluded: true, oldVersionRetained: true, fullReadingPagination: true },
    externalModelCalls: 0, liveDatabaseWrites: 0 };
  await writeFile(join(runtimeDir, 'result.json'), JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify({ ...metrics, evidence: runtimeDir }));
}
