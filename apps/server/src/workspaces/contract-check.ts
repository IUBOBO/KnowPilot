import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import {
  AppError, KnowledgeJobReceiptV1Schema, RetrievalRequestV2Schema, RetrievalResultV2Schema,
  SourceRefV2Schema, WorkspaceSchema, WorkspaceMembershipSchema, negotiatePlatformProtocol,
  type AuthUser, type SourceRefV2, type WorkspaceMembership, type RetrievalResponseV1,
  type RetrievalRequestV2, type RetrievalHitV2, type RetrievalResultV2,
} from '@knowpilot/shared';
import {
  assertWorkspaceContext, resolveWorkspaceContext, revalidateWorkspaceContext,
  type WorkspaceAccessStore,
} from './context.ts';

const user: AuthUser = { id: 'user-1', username: 'fixture', displayName: '合成用户', role: 'admin', groupId: null };
const source = { sourceId: 'source-1', workspaceId: 'group-a', revision: 'v2', contentHash: 'a'.repeat(64) };
const document: SourceRefV2 = { ...source, kind: 'document', locator: { chunkId: 'chunk-1', page: 3, sectionPath: ['方法'] } };
const wiki: SourceRefV2 = { ...source, kind: 'wiki', locator: { sectionId: 'section-1' } };
const faq: SourceRefV2 = { ...source, kind: 'faq', locator: { answerPartId: 'answer-1' } };
const record: SourceRefV2 = { ...source, kind: 'record', locator: { recordType: 'M-PATENT' } };
const request: RetrievalRequestV2 = { version: 2, workspaceId: 'group-a', query: '合成问题', limit: 20, requestedStrategy: 'hybrid' };
const result = { version: 2, queryId: 'query-1', requestedStrategy: 'hybrid', scopeRevision: 'scope-1', corpusVersion: 'corpus-1' } as const;
const membership = (workspaceId: string, role: WorkspaceMembership['role'] = 'member'): WorkspaceMembership => ({
  workspaceId, userId: user.id, role, status: 'active', workspaceStatus: 'active', revision: 1,
});

function fixture() {
  const members = new Map<string, WorkspaceMembership>([
    ['group-a', membership('group-a', 'mentor')], ['group-b', membership('group-b')],
  ]);
  let legacy: string | null = 'group-b';
  let legacyReads = 0;
  const store: WorkspaceAccessStore = {
    async membershipFor(userId, workspaceId) { return userId === user.id ? members.get(workspaceId) ?? null : null; },
    async legacyWorkspaceFor() { legacyReads++; return legacy; },
  };
  return { members, store, setLegacy: (value: string | null) => { legacy = value; }, legacyReads: () => legacyReads };
}

const httpError = (status: number) => (error: unknown) => error instanceof AppError && error.httpStatus === status;

test('protocol: absent stays V1; V2 requires explicit supported negotiation', () => {
  assert.equal(negotiatePlatformProtocol(undefined), 1);
  assert.equal(negotiatePlatformProtocol(null), 1);
  assert.equal(negotiatePlatformProtocol('1'), 1);
  assert.equal(negotiatePlatformProtocol(' 2 '), 2);
  for (const value of ['3', '', '1,2', 2, { version: 2 }]) assert.throws(() => negotiatePlatformProtocol(value), httpError(400));
  const legacy: RetrievalResponseV1 = {
    version: 1, query: 'fixture', scope: { kind: 'document' }, requestedStrategy: 'keyword', strategy: 'keyword',
    state: 'empty', diagnostics: [], offset: 0, nextOffset: null, hits: [],
  };
  assert.equal(Value.Check(RetrievalResultV2Schema, legacy), false);
});

test('source locators: each type preserves its real identity and rejects fake chunks', () => {
  for (const value of [document, wiki, faq, record]) assert(Value.Check(SourceRefV2Schema, value));
  assert.equal(Value.Check(SourceRefV2Schema, { ...wiki, locator: document.locator }), false);
  assert.equal(Value.Check(SourceRefV2Schema, { ...faq, locator: { answerPartId: 'answer-1', chunkId: 'fake' } }), false);
  assert.equal(Value.Check(SourceRefV2Schema, { ...document, locator: { ...document.locator, page: 0 } }), false);
  assert.equal(Value.Check(SourceRefV2Schema, { ...wiki, contentHash: 'unknown' }), false);
  assert.equal(Value.Check(SourceRefV2Schema, { ...wiki, contentHash: 'a'.repeat(64) + '\n' }), false);
  assert.equal(Value.Check(SourceRefV2Schema, { ...wiki, revision: 'v2\n' }), false);
});

test('requests: no role/identity smuggling, empty scope, invalid limit or blank query', () => {
  assert(Value.Check(RetrievalRequestV2Schema, request));
  assert(Value.Check(RetrievalRequestV2Schema, { ...request, sourceKinds: ['document', 'wiki', 'faq'], sourceRefs: [document, wiki, faq] }));
  for (const change of [
    { version: 1 }, { userId: 'other-user' }, { role: 'admin' }, { limit: 0 }, { limit: 51 },
    { query: ' \n ' }, { sourceRefs: [] }, { sourceKinds: [] }, { sourceKinds: ['faq', 'faq'] },
    { workspaceId: "group-a'; DROP TABLE users;" }, { workspaceId: 'group-a\n' },
  ]) assert.equal(Value.Check(RetrievalRequestV2Schema, { ...request, ...change }), false);
  assert.equal(Value.Check(WorkspaceSchema, { id: 'a', name: '  ', status: 'active', revision: 1 }), false);
  assert.equal(Value.Check(WorkspaceMembershipSchema, { ...membership('a'), revision: Number.MAX_SAFE_INTEGER + 1 }), false);
});

test('results: service failure cannot be serialized as a successful empty result', () => {
  assert(Value.Check(RetrievalResultV2Schema, { ...result, state: 'empty', actualStrategy: 'hybrid', hits: [], diagnostics: [] }));
  assert(Value.Check(RetrievalResultV2Schema, { ...result, state: 'unavailable', actualStrategy: null, hits: [], diagnostics: ['index_unavailable'] }));
  assert(Value.Check(RetrievalResultV2Schema, { ...result, state: 'partial', actualStrategy: 'keyword', hits: [], diagnostics: ['vector_unavailable'] }));
  assert.equal(Value.Check(RetrievalResultV2Schema, { ...result, state: 'empty', actualStrategy: 'hybrid', hits: [], diagnostics: ['index_unavailable'] }), false);
  assert.equal(Value.Check(RetrievalResultV2Schema, { ...result, state: 'unavailable', actualStrategy: 'hybrid', hits: [], diagnostics: [] }), false);
  const hit: RetrievalHitV2 = { source: faq, title: '合成FAQ', excerpt: '合成依据', score: 0, matchedBy: ['bm25'] };
  const success: RetrievalResultV2 = { ...result, state: 'ok', actualStrategy: 'hybrid', hits: [hit], diagnostics: [] };
  assert(Value.Check(RetrievalResultV2Schema, success));
  assert.equal(Value.Check(RetrievalResultV2Schema, { ...result, state: 'ok', actualStrategy: 'hybrid', hits: [], diagnostics: [] }), false);
});

test('generation receipts: accepted/completed jobs do not publish formal knowledge', () => {
  const job = { version: 1, id: 'job-1', requestId: 'request-1', kind: 'faq_generation', revision: 1 };
  assert(Value.Check(KnowledgeJobReceiptV1Schema, { ...job, status: 'queued', progress: 0, retryable: false }));
  const completed = { ...job, status: 'completed', progress: 100, retryable: false, proposalId: 'proposal-1' };
  assert(Value.Check(KnowledgeJobReceiptV1Schema, completed));
  assert.equal(Value.Check(KnowledgeJobReceiptV1Schema, { ...completed, published: true }), false);
  assert.equal(Value.Check(KnowledgeJobReceiptV1Schema, { ...completed, status: 'published' }), false);
  assert.equal(Value.Check(KnowledgeJobReceiptV1Schema, { ...job, status: 'completed', progress: 100, retryable: false }), false);
});

test('membership: roles differ by workspace; global admin never grants membership', async () => {
  const f = fixture();
  const a = await resolveWorkspaceContext(user, { workspaceId: 'group-a' }, f.store);
  const b = await resolveWorkspaceContext(user, { workspaceId: 'group-b' }, f.store);
  assert.equal(a.role, 'mentor');
  assert.equal(b.role, 'member');
  assert.equal(f.legacyReads(), 0);
  assert(Object.isFrozen(a));
  await assert.rejects(resolveWorkspaceContext(user, { workspaceId: 'unjoined' }, f.store), httpError(404));
  await assert.rejects(resolveWorkspaceContext(null, {}, f.store), httpError(401));
  await assert.rejects(resolveWorkspaceContext(user, { workspaceId: 'group-a', userId: 'other-user' }, f.store), httpError(400));
});

test('legacy: only explicit default mapping is used, never the first membership', async () => {
  const f = fixture();
  assert.equal((await ((resolveWorkspaceContext(user, {}, f.store)))).workspaceId, 'group-b');
  f.setLegacy(null);
  await assert.rejects(resolveWorkspaceContext(user, {}, f.store), httpError(403));
  assert.equal((await resolveWorkspaceContext(user, { workspaceId: 'group-a' }, f.store)).workspaceId, 'group-a');
  f.setLegacy('unjoined');
  await assert.rejects(resolveWorkspaceContext(user, {}, f.store), httpError(404));
});

test('context: JSON copies and model-like arguments are not trusted contexts', async () => {
  const f = fixture();
  const context = await resolveWorkspaceContext(user, {}, f.store);
  assert.doesNotThrow(() => assertWorkspaceContext(context));
  assert.throws(() => assertWorkspaceContext(JSON.parse(JSON.stringify(context))), httpError(403));
  assert.throws(() => assertWorkspaceContext({ ...context }), httpError(403));
});

test('revalidation: revocation, role/version change and suspended/archived membership block reuse', async () => {
  const f = fixture();
  const context = await resolveWorkspaceContext(user, { workspaceId: 'group-a' }, f.store);
  await revalidateWorkspaceContext(context, f.store);
  for (const change of [
    { revision: 2 }, { role: 'member' as const }, { status: 'suspended' as const },
    { workspaceStatus: 'archived' as const }, { userId: 'other-user' }, { workspaceId: 'group-b' },
  ]) {
    f.members.set('group-a', { ...membership('group-a', 'mentor'), ...change });
    await assert.rejects(revalidateWorkspaceContext(context, f.store), error => error instanceof AppError && [403, 404].includes(error.httpStatus));
  }
  f.members.delete('group-a');
  await assert.rejects(revalidateWorkspaceContext(context, f.store), httpError(404));
});

test('async lookup: context is unavailable until the current membership lookup finishes', async () => {
  let finish!: (membership: WorkspaceMembership) => void;
  let settled = false;
  const pending = resolveWorkspaceContext(user, { workspaceId: 'group-a' }, {
    membershipFor: () => new Promise(resolve => { finish = resolve; }),
    legacyWorkspaceFor: async () => { throw new Error('Explicit selection must not read legacy mapping'); },
  }).then(context => { settled = true; return context; });
  await Promise.resolve();
  assert.equal(settled, false);
  finish(membership('group-a'));
  assert.equal((await pending).workspaceId, 'group-a');
});
