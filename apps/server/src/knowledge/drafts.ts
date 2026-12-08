import { randomUUID } from 'node:crypto';
import {
  AppError, KNOWLEDGE_KINDS, KNOWLEDGE_MAX_INPUT_CHARS, KNOWLEDGE_MAX_EVIDENCE_CHARS,
  KNOWLEDGE_MIN_INPUT_CHARS, hasPermission, needsDraftDocumentEvidence,
  type AuthUser, type CreateKnowledgeDraftsResponse, type KnowledgeDraftDetails,
  type ChunkContextResponse, type KnowledgeDraftEvidencePreview, type KnowledgeDraftOrigin, type KnowledgeEntry, type KnowledgeReviewSource,
} from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { getChunkContext } from '../documents/repo.ts';
import { previewDraftEvidence } from './draft-evidence.ts';
import { generateDrafts, type KnowledgeDeps } from './generate.ts';
import { draftFingerprint, parseDraftSource, readDraftText, resolveDraftSource, revalidateDraftOrigin, withDraftDocumentContext } from './draft-source.ts';
import { findById, insertEntries, listByGroup, updateDraftContent } from './repo.ts';
import type { DraftInput } from './tools.ts';

const inFlight = new WeakMap<Db, Set<string>>();

function contention(): never {
  throw new AppError('invalid_argument', '此草稿正在处理。请刷新后重试。', { httpStatus: 409 });
}

async function isBusy(db: Db, id: string): Promise<boolean> {
  return (await inFlight.get(db))?.has(id) === true;
}

export async function withKnowledgeDraftMutation<T>(db: Db, id: string, work: () => Promise<T>): Promise<T> {
  if ((await isBusy(db, id))) return contention();
  const locks = (await inFlight.get(db)) ?? new Set<string>();
  inFlight.set(db, locks);
  locks.add(id);
  try {
    return await work();
  } finally {
    locks.delete(id);
  }
}

function supportedText(excerpt: string, candidate: unknown, limit: number): string | undefined {
  const value = typeof candidate === 'string' ? candidate.trim() : '';
  return value.length > 0 && value.length <= limit && excerpt.includes(value) ? value : undefined;
}

function draftDetails(origin: KnowledgeDraftOrigin, draft: DraftInput): KnowledgeDraftDetails {
  const evidence = supportedText(origin.excerpt, draft.evidence, 400);
  const claim = evidence === undefined || origin.excerpt !== draft.content.trim() ? 'unclassified' :
    origin.kind === 'ask' || draft.claim === 'inference' ? 'inference' :
      draft.claim === 'literature' && origin.kind === 'document' ? 'literature' :
        draft.claim === 'experience' && origin.kind !== 'document' ? 'experience' : 'unclassified';
  const question = supportedText(origin.excerpt, draft.question, 400);
  const conclusion = supportedText(origin.excerpt, draft.conclusion, 400);
  const conditions = supportedText(origin.excerpt, draft.conditions, 400);
  const tags = Array.isArray(draft.tags) ? [...new Set(draft.tags.map((tag) =>
    supportedText(origin.excerpt, tag, 32)).filter((tag) => tag !== undefined))].slice(0, 8) : [];
  return {
    claim, ...(evidence === undefined ? {} : { evidence }), ...(question === undefined ? {} : { question }),
    ...(conclusion === undefined ? {} : { conclusion }), ...(conditions === undefined ? {} : { conditions }),
    ...(tags.length === 0 ? {} : { tags }),
  };
}

export async function createKnowledgeDrafts(
  deps: KnowledgeDeps,
  user: AuthUser,
  body: Record<string, unknown>,
  requestId?: string,
  generate = generateDrafts,
): Promise<CreateKnowledgeDraftsResponse> {
  if (!hasPermission(user.role, 'knowledge.submit')) throw new AppError('permission_denied', '当前账号无权生成知识草稿。');
  if (body.consentConfirmed !== true) throw new AppError('invalid_argument', '请先确认将本次素材发送至云端模型处理。');
  const origin = (await withDraftDocumentContext(deps.db, (await resolveDraftSource(deps.db, user, parseDraftSource(body.source, body.text)))));
  const groupId = 'draft-' + draftFingerprint(user.id, origin.kind, origin.id, origin.version,
    origin.kind === 'document' ? origin.chunkId : '',
    origin.kind === 'note' && origin.selection !== undefined ? JSON.stringify(origin.selection) : '', origin.excerpt);
  const current = async () => ({
    groupId, entries: (await listByGroup(deps.db, groupId)).filter((entry) => entry.createdById === user.id),
  });
  const existing = (await current());
  if (existing.entries.length > 0) return existing;
  return (withKnowledgeDraftMutation(deps.db, groupId, async () => {
    const out = await generate(deps, {
      text: origin.excerpt, sourceKind: origin.kind, userId: user.id, ...(requestId === undefined ? {} : { requestId }),
      ...(origin.kind !== 'document' || origin.documentContext === undefined ? {} : { documentContext: origin.documentContext }),
    });
    (await revalidateDraftOrigin(deps.db, origin));
    const candidates = out.drafts.filter((draft) =>
      KNOWLEDGE_KINDS.includes(draft.kind) && draft.content.trim().length > 0 && draft.content.length <= KNOWLEDGE_MAX_INPUT_CHARS).slice(0, 12);
    if (candidates.length === 0) throw new AppError('invalid_argument', '没有生成可预览的草稿，请调整素材后重试。');
    (await insertEntries(deps.db, candidates.map((draft) => ({
      id: randomUUID(), kind: draft.kind, content: draft.content.trim(),
      sourceType: origin.kind === 'ask' ? 'conversation' : origin.kind === 'document' ? 'upload' : origin.kind,
      sourceId: origin.kind === 'ask' ? null : origin.id, sessionId: origin.kind === 'ask' ? origin.id : null,
      observedAt: origin.at, groupId, createdBy: user.id, note: {
        draftSource: origin, draftDetails: draftDetails(origin, draft), revision: 1, lifecycleVersion: 1,
      },
    })), true));
    return (await current());
  }));
}

/** Recheck original ownership and source inside each admission transition. */
export async function assertKnowledgeDraftSource(db: Db, entry: KnowledgeEntry): Promise<void> {
  const origin = entry.note?.draftSource;
  if (origin === undefined) return;
  if (origin.by !== entry.createdById) throw new AppError('not_found', '无法读取草稿来源。');
  (await revalidateDraftOrigin(db, origin));
}

/** Enrich legacy drafts from the verified current document, without modifying the saved draft. */
export async function attachDraftDocumentContext(db: Db, entry: KnowledgeEntry): Promise<KnowledgeEntry> {
  const origin = entry.note?.draftSource;
  if (origin?.kind !== 'document') return entry;
  return { ...entry, note: { ...entry.note, draftSource: (await withDraftDocumentContext(db, origin)) } };
}

export async function assertKnowledgeDraftReady(db: Db, entry: KnowledgeEntry): Promise<void> {
  (await assertKnowledgeDraftSource(db, entry));
  if (entry.note?.draftSource !== undefined) {
    const current = (await findById(db, entry.id));
    if (current?.status !== entry.status || current.note?.revision !== entry.note.revision ||
        current.content !== entry.content || current.kind !== entry.kind) return contention();
  }
  if (entry.status === 'proposed' && needsDraftDocumentEvidence(entry)) {
    throw new AppError('invalid_argument', '此条仍需补充原文依据。请在草稿卡片中核对来源、填写原文摘录并保存。');
  }
  if (entry.note?.draftDetails?.claim === 'unclassified') {
    throw new AppError('invalid_argument', '草稿依据不足。请先编辑，补充可确认的内容。');
  }
}

function normalizeEvidence(value: string): string {
  return value.trim().replace(/\s+/gu, '');
}

async function currentDocumentContext(db: Db, origin: Extract<KnowledgeDraftOrigin, { kind: 'document' }>) {
  const context = (await getChunkContext(db,origin.chunkId));
  return context?.document.id === origin.id && context.archivedIndexVersion === undefined ? context : null;
}

export async function readDraftEvidence(
  db: Db, user: AuthUser, id: string, revision: string | undefined,
): Promise<KnowledgeDraftEvidencePreview> {
  const entry = (await findById(db,id));
  const origin = entry?.note?.draftSource;
  if (entry?.createdById !== user.id || entry.status !== 'proposed' || origin?.kind !== 'document') {
    throw new AppError('not_found','没有这条可核对原文的草稿。');
  }
  if (revision !== String(entry.note?.revision ?? 1)) return contention();
  (await assertKnowledgeDraftSource(db,entry));
  const context = (await currentDocumentContext(db,origin));
  if (!context) throw new AppError('not_found','草稿的原文当前无法读取。');
  return previewDraftEvidence(context,entry);
}

async function documentEvidence(db: Db, origin: Extract<KnowledgeDraftOrigin, { kind: 'document' }>, raw: unknown): Promise<string> {
  if (typeof raw !== 'string' || raw.length > KNOWLEDGE_MAX_EVIDENCE_CHARS ||
      normalizeEvidence(raw).length < KNOWLEDGE_MIN_INPUT_CHARS) {
    throw new AppError('invalid_argument', `请粘贴支持此条的原文句子或连续数行（最多 ${KNOWLEDGE_MAX_EVIDENCE_CHARS} 字）。`);
  }
  const excerpt = normalizeEvidence(raw);
  if (normalizeEvidence(origin.excerpt).includes(excerpt)) return raw.trim();
  const context = (await currentDocumentContext(db,origin));
  if (context && normalizeEvidence(context.siblings.map(chunk => chunk.text).join('\n')).includes(excerpt)) return raw.trim();
  throw new AppError('invalid_argument', '这段摘录无法逐字匹配原资料的引用段落或同页正文。请打开原文，复制相关句子再试。');
}

export async function editKnowledgeDraft(db: Db, user: AuthUser, id: string, raw: Record<string, unknown>): Promise<KnowledgeEntry> {
  const entry = (await findById(db, id));
  if (entry === null || entry.createdById !== user.id) throw new AppError('not_found', '没有这条知识草稿。');
  if (entry.status !== 'proposed' || (await isBusy(db, id))) return contention();
  (await assertKnowledgeDraftSource(db, entry));
  const revision = entry.note?.revision ?? 1;
  if (raw.revision !== revision) return contention();
  const content = readDraftText(raw.content);
  const kind = KNOWLEDGE_KINDS.find((option) => option === raw.kind);
  if (kind === undefined) throw new AppError('invalid_argument', '请选择有效的知识类型。');
  const origin = entry.note?.draftSource;
  let details = entry.note?.draftDetails;
  if (raw.evidence !== undefined || raw.evidenceReviewed !== undefined) {
    if (origin?.kind !== 'document' || raw.evidenceReviewed !== true) {
      throw new AppError('invalid_argument', '请核对原文是否支持此条表述，再确认保存原文依据。');
    }
    details = { claim: 'edited', evidence: (await documentEvidence(db,origin,raw.evidence)), evidenceCheckedByAuthor: true };
  } else if (content !== entry.content) {
    const previousEvidence = details?.evidence;
    details = origin?.kind === 'document'
      ? { claim: 'unclassified', ...(previousEvidence === undefined ? {} : { evidence: previousEvidence }) }
      : { claim: 'edited' };
  }
  const note = {
    ...entry.note, revision: revision + 1,
    ...(details === undefined ? {} : { draftDetails: details }),
  };
  if (!(await updateDraftContent(db, { id, owner: user.id, revision, content, kind, note }))) return contention();
  const saved = (await findById(db, id));
  if (saved === null) throw new AppError('internal', '无法读取修改后的草稿。');
  return saved;
}

/** Reviewers get a verification result for private sources, and a versioned reader only for visible documents. */
export async function inspectReviewSource(db: Db, viewer: AuthUser, entry: KnowledgeEntry):
  Promise<{ summary: KnowledgeReviewSource; context?: ChunkContextResponse } | undefined> {
  const origin = entry.note?.draftSource;
  if (!hasPermission(viewer.role, 'knowledge.review') || origin === undefined ||
      (entry.status !== 'active' && (entry.status !== 'conflicted' || entry.note?.draftSubmitted !== true))) return undefined;
  const unavailable = { summary: { kind: origin.kind, verification: 'unavailable' } } as const;
  try {
    (await assertKnowledgeDraftSource(db, entry));
  } catch (error) {
    if (error instanceof AppError && error.httpStatus >= 400 && error.httpStatus < 500) return unavailable;
    throw error;
  }

  const summary: KnowledgeReviewSource = {
    kind: origin.kind,
    verification: origin.excerptVerification,
    capturedAt: origin.at,
    ...(origin.kind === 'note' || origin.kind === 'ask' ? { version: origin.version } : {}),
  };
  if (origin.kind !== 'document') return { summary };
  if (!hasPermission(viewer.role, 'knowledge.read')) return unavailable;
  const context = (await getChunkContext(db, origin.chunkId));
  if (context === null || context.archivedIndexVersion !== undefined || context.document.id !== origin.id ||
      context.sourceVersion === undefined) return unavailable;
  return {
    summary: { ...summary, version: context.sourceVersion, document: {
      title: context.document.title,
      locator: { kind: 'document', documentId: origin.id, chunkId: origin.chunkId, sourceVersion: context.sourceVersion },
    } },
    context,
  };
}

export async function presentKnowledgeEntry(entry: KnowledgeEntry, viewer: AuthUser | null, db?: Db): Promise<KnowledgeEntry> {
  if (entry.note?.draftSource === undefined) return entry;
  let sourceAvailable = true;
  try {
    if (db !== undefined) (await assertKnowledgeDraftSource(db, entry));
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    sourceAvailable = false;
  }
  if (sourceAvailable && entry.createdById === viewer?.id) {
    return db === undefined ? entry : (await attachDraftDocumentContext(db, entry));
  }
  const { draftSource: _, draftDetails, lifecycle, reviewSubmission: _submission, ...remaining } = entry.note;
  const hideContent = !sourceAvailable && entry.status !== 'active';
  return {
    ...entry, sourceId: null, sessionId: null,
    ...(hideContent ? { title: '来源已失效', content: '草稿来源已撤回、更新或不可访问。' } : {}),
    note: {
      ...remaining,
      ...(lifecycle === undefined ? {} : { lifecycle: sourceAvailable ? lifecycle : { ...lifecycle, incomingContext: {} } }),
      ...(draftDetails === undefined ? {} : { draftDetails: { claim: draftDetails.claim } }),
    },
  };
}
