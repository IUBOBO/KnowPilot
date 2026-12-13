import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { PageTitle } from '../components/PageTitle.tsx';
import { DiscoveryPanel } from './knowledge/DiscoveryPanel.tsx';
import {
  KNOWLEDGE_KIND_LABELS,
  KNOWLEDGE_MAX_INPUT_CHARS,
  KNOWLEDGE_MIN_INPUT_CHARS,
  KNOWLEDGE_STATUS_LABELS,
  needsDraftDocumentEvidence,
  type ConfirmKnowledgeGroupResponse,
  type CreateKnowledgeDraftsResponse,
  type KnowledgeEntry,
  type KnowledgePublicationComparison,
  type ListKnowledgeEntriesResponse,
  type RejectKnowledgeResponse,
  type ResubmitKnowledgeResponse,
  type WithdrawKnowledgeResponse,
} from '@knowpilot/shared';
import { Link } from 'react-router-dom';
import { apiGet, apiPost, isAbort, toApiError, type ApiError } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { EmptyState } from '../components/EmptyState.tsx';
import { ConsentBar } from '../components/ConsentBar.tsx';
import { ErrorNotice } from '../components/ErrorNotice.tsx';
import { Modal } from '../components/Modal.tsx';
import { SkeletonList } from '../components/Skeleton.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../auth.tsx';
import { fmtDateTime } from '../format.ts';
import { DraftEditor, DraftEvidenceNotice, DraftSource, DraftSourceRecord } from './knowledge/DraftEditor.tsx';
import { groupByBatch, knowledgeStatusTone } from '../knowledge-view.ts';

const CONSENT_KEY = 'knowpilot.knowledge.consent.v1';
type Confirmation = {groupId: string; entry: KnowledgeEntry} | {groupId: string; count: number};
type EntryProblem = {message: string; comparison?: KnowledgePublicationComparison};

function needsDraftReview(entry: KnowledgeEntry): boolean {
  return needsDraftDocumentEvidence(entry) || entry.note?.draftDetails?.claim === 'unclassified';
}

/**
 * 知识沉淀。把一句白话整理成结构化草案，**确认之后**才进索引。
 *
 * 【这一页存在的意义全在"确认"那一步】草案由模型拟，模型会编 —— 所以草案先落
 *   `proposed`、待在索引之外（GC-12：未确认的知识检索不到），由人看过再点确认，
 *   那时才物化成一份真正的知识库文档。页面上「待确认」这个状态不是在排队等某个
 *   后台任务，它就是在等你点。
 *
 * 【为什么按批次分组，而不是一个平铺列表】一次输入产出的若干条是**一起被看、
 *   一起被确认**的（确认接口本身以组为单位）。平铺的话，两条来自不同输入的
 *   同类知识会挨在一起，用户分不清哪几条是刚才那一批。
 *
 * 【为什么别人的条目可能出现在这里】可见性由服务端在 SQL 里收口
 *   （见 knowledge/repo.ts 的 listVisible）：成员看得到自己的，外加**归属为
 *   NULL 的公共历史条目**；导师/管理员看得到**非草案**的全部。所以这一页不假设
 *   "列出来的都是我的" —— 每一条都写清提交人，点不动的那条也会说明为什么。
 *
 * 【为什么导师也看不到别人的 `proposed`】草案是作者还没决定要不要的东西，
 *   摊给审核者等于替他做决定。审核者要看的是已提交的 `conflicted`（在知识审核页）。
 */
export function KnowledgePage({embedded=false, focus=null}:{embedded?:boolean;focus?:string|null}={}) {
  const { user, can } = useAuth();
  const toast = useToast();

  const [items, setItems] = useState<readonly KnowledgeEntry[] | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'proposed' | 'active' | 'conflicted' | 'other'>('all');
  const [listQuery, setListQuery] = useState('');
  const [listError, setListError] = useState<ApiError | null>(null);

  const [text, setText] = useState('');
  const [consent, setConsent] = useState(() => localStorage.getItem(CONSENT_KEY) === '1');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<ApiError | null>(null);

  /** 正在确认的批次。用 groupId 而不是布尔值：同一次只该有一组在动。 */
  const [busyGroup, setBusyGroup] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirmation | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  /** 确认整组的逐条回执。客户端只留最近一次的，重载列表时清掉 ——
   *  条目本身的新状态已经在列表里了，回执只是"刚才那一下各自成了什么"。 */
  const [confirmOutcome, setConfirmOutcome] = useState<{
    groupId: string;
    results: ConfirmKnowledgeGroupResponse['results'];
  } | null>(null);
  const [entryProblems, setEntryProblems] = useState<Record<string, EntryProblem>>({});

  const [rejecting, setRejecting] = useState<KnowledgeEntry | null>(null);
  const [reason, setReason] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);
  const [rejectError, setRejectError] = useState<string | null>(null);

  const [withdrawing, setWithdrawing] = useState<KnowledgeEntry | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  /** 正在重新提交的条目 id（同一次只该有一条在动）。 */
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);

  const textRef = useRef<HTMLTextAreaElement>(null);
  const [newDraftOpen, setNewDraftOpen] = useState(false);

  const loadList = useCallback(async (signal?: AbortSignal) => {
    try {
      const body = await apiGet<ListKnowledgeEntriesResponse>('/api/v1/knowledge' + (focus ? '?focus=' + encodeURIComponent(focus) : ''), signal);
      setItems(body.items);
      setListError(null);
    } catch (err) {
      if (isAbort(err)) return;
      setListError(toApiError(err));
    }
  }, [focus]);

  useEffect(() => {
    const ac = new AbortController();
    void loadList(ac.signal);
    return () => ac.abort();
  }, [loadList]);

  const canReview = can('knowledge.review');
  const me = user?.id ?? null;

  /**
   * 这一条我动不动得。
   *
   * 【判据与服务端同一条】服务端的确认/驳回都是"`created_by` 是我，或者我有
   *   `knowledge.review`"（见 app.ts 的 confirm handler 与 reject handler）。
   *   前端算这一遍只是决定按钮显不显示、以及**为什么**动不了 ——
   *   真正的边界在服务端，藏了不等于拦住了。
   *
   * 【为什么还要单独判 `createdById !== null`】归属为 NULL 的公共历史条目
   *   既不是"我提交的"，也没有提交人可问 —— 它只有审核者能处理。写成
   *   `createdById === me` 的话，`me` 为 null 时它会被算成"我的"，而服务端
   *   会 404。两边的判据必须逐字一致。
   */
  function canActOn(entry: KnowledgeEntry): boolean {
    return canReview || (entry.createdById !== null && entry.createdById === me);
  }

  const visibleItems = useMemo(() => (items ?? []).filter((entry) => {
    const statusMatches = statusFilter === 'all' || (statusFilter === 'other'
      ? !['proposed', 'active', 'conflicted'].includes(entry.status)
      : entry.status === statusFilter);
    const query = listQuery.trim().toLocaleLowerCase();
    return statusMatches && (query === '' || `${entry.title} ${entry.content}`.toLocaleLowerCase().includes(query));
  }), [items, statusFilter, listQuery]);
  const groups = useMemo(() => groupByBatch(visibleItems), [visibleItems]);

  function onConsentChange(checked: boolean) {
    setConsent(checked);
    // 与提问页/上传页同一个惯例：勾过就记住，免得每来一次都要重勾。
    if (checked) localStorage.setItem(CONSENT_KEY, '1');
    else localStorage.removeItem(CONSENT_KEY);
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || !consent) return;
    const body = text.trim();
    if (body.length < KNOWLEDGE_MIN_INPUT_CHARS) {
      setFormError(`内容太短，至少 ${KNOWLEDGE_MIN_INPUT_CHARS} 个字 —— 太短没法整理成一条知识，请说得具体一些。`);
      return;
    }
    if (body.length > KNOWLEDGE_MAX_INPUT_CHARS) {
      setFormError(
        `内容太长（${body.length} 字，上限 ${KNOWLEDGE_MAX_INPUT_CHARS} 字）。` +
          '要沉淀长文档请走「知识库」上传那份文件；这个入口适合一段口述。',
      );
      return;
    }

    setFormError(null);
    setCreateError(null);
    setCreating(true);
    try {
      const result = await apiPost<CreateKnowledgeDraftsResponse>('/api/v1/knowledge/drafts', {
        text: body,
        consentConfirmed: true,
      });
      // 成功才清空输入。失败时保留原文 —— 让用户重打一遍是那种
      // "再也不想用第二次"的体验。
      setText('');
      setConfirmOutcome(null);
      setNewDraftOpen(false);
      setStatusFilter('proposed');
      setListQuery('');
      await loadList();
      toast.ok(
        result.entries.length === 0
          ? '这段内容里没有整理出可沉淀的知识条目。'
          : `已整理出 ${result.entries.length} 条草案 —— 确认之前它们检索不到。`,
      );
    } catch (err) {
      setCreateError(toApiError(err));
    } finally {
      setCreating(false);
    }
  }

  async function onConfirmGroup(groupId: string, entry?: KnowledgeEntry) {
    if (busyGroup !== null) return;
    setBusyGroup(groupId);
    setConfirmError(null);
    try {
      const path = `/api/v1/knowledge/groups/${encodeURIComponent(groupId)}/confirm`;
      const body = await apiPost<ConfirmKnowledgeGroupResponse>(
        entry === undefined ? path : path + '/' + encodeURIComponent(entry.id),
        { consentConfirmed: true, ...(entry === undefined ? {} : { entryRevision: entry.note?.revision ?? 1 }) },
      );
      setConfirmOutcome({ groupId, results: body.results });
      setEntryProblems((current) => {
        const next = {...current};
        for (const result of body.results) {
          if (result.outcome === 'skipped') next[result.entryId] = result;
          else delete next[result.entryId];
        }
        return next;
      });
      setConfirming(null);
      if (entry !== undefined) {
        const result = body.results[0];
        if (result?.outcome === 'active') toast.ok(result.message);
      }
      await loadList();
    } catch (err) {
      const message = toApiError(err).body.error.message;
      if (entry === undefined) setConfirmError(message);
      else {
        setEntryProblems(current => ({...current, [entry.id]:{message}}));
        setConfirming(null);
      }
    } finally {
      setBusyGroup(null);
    }
  }

  async function onDraftSaved(entryId: string) {
    setEntryProblems((current) => {
      const next = {...current};
      delete next[entryId];
      return next;
    });
    await loadList();
  }

  async function onRejectConfirm() {
    if (rejecting === null) return;
    setRejectBusy(true);
    setRejectError(null);
    const trimmed = reason.trim();
    try {
      await apiPost<RejectKnowledgeResponse>(
        `/api/v1/knowledge/${encodeURIComponent(rejecting.id)}/reject`,
        // 空串不发出去：服务端把空串与"未提供"当同一件事，
        // 但少传一个字段，契约上少一种需要解释的输入。
        trimmed === '' ? {} : { reason: trimmed },
      );
      setRejecting(null);
      setReason('');
      toast.ok('已驳回。这条不会进索引，记录会留着以备回看。');
      await loadList();
    } catch (err) {
      setRejectError(toApiError(err).body.error.message);
    } finally {
      setRejectBusy(false);
    }
  }

  /**
   * 撤回一条已生效的知识。**不可撤销** —— 要恢复只能重新提交。
   *
   * 【为什么把 `documentRemoved === false` 单独说一句】那种情况是"这条撤回了，
   *   但相同内容还被另一条已生效的知识引用着，索引没有撤下"。如果不说，
   *   用户会以为内容已经搜不到了，而实际上还搜得到 —— 这是最不该含糊的一处。
   */
  async function onWithdrawConfirm() {
    if (withdrawing === null) return;
    setWithdrawBusy(true);
    setWithdrawError(null);
    const trimmedReason = withdrawReason.trim();
    try {
      const body = await apiPost<WithdrawKnowledgeResponse>(
        `/api/v1/knowledge/${encodeURIComponent(withdrawing.id)}/withdraw`,
        trimmedReason === '' ? {} : { reason: trimmedReason },
      );
      setWithdrawing(null);
      setWithdrawReason('');
      toast.ok(
        body.documentRemoved
          ? '已撤回，内容不再被检索到。'
          : '已撤回。但相同内容还被另一条已生效的知识引用，索引暂时没有撤下。',
      );
      await loadList();
    } catch (err) {
      setWithdrawError(toApiError(err).body.error.message);
    } finally {
      setWithdrawBusy(false);
    }
  }

  /** 重新提交一条已驳回 / 已撤回的知识：产出一条新的待确认草案，原行不动。 */
  async function onResubmit(entry: KnowledgeEntry) {
    if (resubmittingId !== null) return;
    setResubmittingId(entry.id);
    try {
      await apiPost<ResubmitKnowledgeResponse>(
        `/api/v1/knowledge/${encodeURIComponent(entry.id)}/resubmit`,
        {},
      );
      toast.ok('已重新提交为一条待确认草案 —— 确认之前检索不到。');
      await loadList();
    } catch (err) {
      toast.warn(toApiError(err).body.error.message);
    } finally {
      setResubmittingId(null);
    }
  }

  const trimmed = text.trim();
  const tooLong = trimmed.length > KNOWLEDGE_MAX_INPUT_CHARS;
  const selectedEntry = confirming && 'entry' in confirming ? confirming.entry : null;
  function openConfirmation(confirmation: Confirmation) {
    setConfirmError(null);
    setConfirming(confirmation);
  }

  return (
    <>
      {!focus && <div className="page-head knowledge-page-head">
        {embedded?<h2>经验与记录</h2>:<PageTitle icon="capture">经验与记录</PageTitle>}
        <div className="knowledge-page-actions">
          <Link to="/knowledge/notes">研究笔记</Link>
          <button type="button" className="btn-primary" onClick={() => setNewDraftOpen(true)}>记一条知识</button>
        </div>
      </div>}
      {!focus && <DiscoveryPanel />}
      <Modal open={newDraftOpen} title="记一条知识" initialFocusTo={textRef}
        onClose={() => { if (!creating) setNewDraftOpen(false); }}>
        <form className="kb-form" onSubmit={(e) => void onCreate(e)}>
          <label className="field">
            <span>要沉淀的内容</span>
            <textarea
              ref={textRef}
              value={text}
              rows={4}
              placeholder="例如：实验室的 A100 只有 8 卡，超过 8 卡的训练任务要提前在群里排队。"
              onChange={(e) => setText(e.target.value)}
            />
          </label>

          {tooLong && <p className="kb-char-count err-text">
            已输入 {trimmed.length} 字，上限 {KNOWLEDGE_MAX_INPUT_CHARS} 字。
          </p>}
          <ConsentBar checked={consent} onCheckedChange={onConsentChange} disabled={creating}
            pending="生成草案会将本次输入发往 DeepSeek" granted="已授权将本次输入发往 DeepSeek">
            <p>云端模型生成草案。确认时在本地索引。正式知识在问答中被检索命中后，相关片段可能发送给云端模型。</p>
          </ConsentBar>
          <div className="kb-form-foot">
            <button type="submit" className="btn-primary" disabled={creating || !consent || tooLong || trimmed.length < KNOWLEDGE_MIN_INPUT_CHARS}>
              {creating ? '整理中…' : '生成草案'}
            </button>
            <button type="button" className="link-btn" disabled={creating} onClick={() => setNewDraftOpen(false)}>取消</button>
          </div>
        </form>

        {formError !== null && (
          <div className="notice err">
            <p className="notice-body" style={{ margin: 0 }}>{formError}</p>
          </div>
        )}
        {createError !== null && <ErrorNotice error={createError} onRetry={() => setCreateError(null)} />}
      </Modal>

      <section className="card knowledge-list-card" aria-label="知识条目">
        <h2>
          {focus ? '核对入库条目' : canReview ? '全部知识条目' : '我的知识条目'}
          <span className="card-actions">
            {focus && <Link className="link-btn" to="/">返回首页</Link>}
            <button type="button" className="link-btn" onClick={() => void loadList()}>
              刷新
            </button>
          </span>
        </h2>

        {!focus && items !== null && items.length > 0 && (
          <div className="kb-list-controls">
            <div className="tabs" role="group" aria-label="筛选知识状态">
              {([
                ['all', '全部'], ['proposed', '待确认'], ['active', '已生效'],
                ['conflicted', '待审核'], ['other', '历史'],
              ] as const).map(([key, label]) => {
                const count = key === 'all' ? items.length : items.filter((entry) => key === 'other'
                  ? !['proposed', 'active', 'conflicted'].includes(entry.status) : entry.status === key).length;
                return <button key={key} type="button" className={statusFilter === key ? 'tab active' : 'tab'}
                  aria-pressed={statusFilter === key} onClick={() => setStatusFilter(key)}>
                  {label}
                  {count > 0 && <span className="tab-count">{count}</span>}
                </button>;
              })}
            </div>
            <input className="kb-list-search" type="search" aria-label="搜索条目" value={listQuery}
              placeholder="搜索条目" onChange={(event) => setListQuery(event.target.value)} />
          </div>
        )}

        {listError !== null && <ErrorNotice error={listError} onRetry={() => void loadList()} />}
        {items === null && listError === null && <SkeletonList rows={3} />}
        {items !== null && items.length === 0 && (
          <EmptyState icon="capture">
            {focus ? '这条入库记录已不可用。' : '还没有知识条目。草稿生成后会出现在这里。'}
          </EmptyState>
        )}

        {items !== null && items.length > 0 && visibleItems.length === 0 && (
          <EmptyState icon="capture" illustration="no-results">当前条件下没有知识条目，请调整状态或搜索词。</EmptyState>
        )}

        {items !== null && visibleItems.length > 0 && (
          <div className="kb-groups">
            {groups.map((g) => (
              <Batch
                key={g.groupId}
                entries={g.entries}
                busy={busyGroup !== null}
                outcome={confirmOutcome !== null && confirmOutcome.groupId === g.groupId ? confirmOutcome.results : null}
                canActOn={canActOn}
                canEdit={(entry) => entry.createdById !== null && entry.createdById === me}
                onEditSaved={onDraftSaved}
                entryProblems={entryProblems}
                onConfirm={listQuery.trim() ? undefined : (count) => openConfirmation({groupId:g.groupId,count})}
                onConfirmEntry={(entry) => openConfirmation({groupId:entry.groupId,entry})}
                onReject={(entry) => {
                  setRejectError(null);
                  setReason('');
                  setRejecting(entry);
                }}
                onWithdraw={(entry) => {
                  setWithdrawError(null);
                  setWithdrawReason('');
                  setWithdrawing(entry);
                }}
                onResubmit={(entry) => void onResubmit(entry)}
                resubmittingId={resubmittingId}
              />
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirming !== null}
        title={selectedEntry ? '确认此条知识入库？' : '确认这批知识入库？'}
        confirmLabel="确认入库"
        busyLabel="正在入库…"
        cancelLabel="返回草稿"
        busy={busyGroup !== null}
        danger={false}
        onCancel={() => { if (busyGroup === null) setConfirming(null); }}
        onConfirm={() => { if (confirming) void onConfirmGroup(confirming.groupId, selectedEntry ?? undefined); }}
      >
        <p>{confirming && 'count' in confirming ? `提交本批 ${confirming.count} 条草稿进行入库检查。` : '确认这条知识入库。'}
          {' '}入库后可供有权限的成员检索，问答命中时可能发送给云端模型。</p>
        {selectedEntry && <p className="kb-entry-body">{selectedEntry.content}</p>}
        {confirmError && <p className="notice err" role="alert">{confirmError}</p>}
      </ConfirmDialog>

      <ConfirmDialog
        open={rejecting !== null}
        title="驳回这条草案？"
        confirmLabel="驳回"
        busyLabel="驳回中…"
        cancelLabel="取消"
        busy={rejectBusy}
        danger
        onConfirm={() => void onRejectConfirm()}
        onCancel={() => setRejecting(null)}
      >
        <p>草稿将移到历史记录。以后可从「重新提交」开始新一版。</p>
        {rejecting !== null && <p className="dim kb-reject-title">{rejecting.title}</p>}
        <label className="field">
          <span>驳回原因（可留空）</span>
          <input
            type="text"
            value={reason}
            maxLength={200}
            placeholder="例如：说法不准确，我重新写一版"
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {rejectError !== null && (
          <div className="notice err">
            <p className="notice-body" style={{ margin: 0 }}>{rejectError}</p>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={withdrawing !== null}
        title="撤回这条已生效的知识？"
        confirmLabel="撤回"
        busyLabel="撤回中…"
        cancelLabel="取消"
        busy={withdrawBusy}
        danger
        onConfirm={() => void onWithdrawConfirm()}
        onCancel={() => setWithdrawing(null)}
      >
        <p>撤回后，这条知识将移出正式知识。其他生效条目引用的相同内容仍可检索。再次入库需要重新提交。</p>
        {withdrawing !== null && <p className="dim kb-reject-title">{withdrawing.title}</p>}
        <label className="field">
          <span>撤回原因（可留空）</span>
          <input
            type="text"
            value={withdrawReason}
            maxLength={200}
            placeholder="例如：口径变了，这条不再适用"
            onChange={(e) => setWithdrawReason(e.target.value)}
          />
        </label>
        {withdrawError !== null && (
          <div className="notice err">
            <p className="notice-body" style={{ margin: 0 }}>{withdrawError}</p>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}

function Batch({
  entries,
  busy,
  outcome,
  canActOn,
  canEdit,
  onEditSaved,
  entryProblems,
  onConfirm,
  onConfirmEntry,
  onReject,
  onWithdraw,
  onResubmit,
  resubmittingId,
}: {
  entries: readonly KnowledgeEntry[];
  busy: boolean;
  outcome: ConfirmKnowledgeGroupResponse['results'] | null;
  canActOn: (entry: KnowledgeEntry) => boolean;
  canEdit: (entry: KnowledgeEntry) => boolean;
  onEditSaved: (entryId: string) => Promise<void>;
  entryProblems: Record<string, EntryProblem>;
  onConfirm: ((count: number) => void) | undefined;
  onConfirmEntry: (entry: KnowledgeEntry) => void;
  onReject: (entry: KnowledgeEntry) => void;
  onWithdraw: (entry: KnowledgeEntry) => void;
  onResubmit: (entry: KnowledgeEntry) => void;
  resubmittingId: string | null;
}) {
  const pending = entries.filter((e) => e.status === 'proposed' && canActOn(e));
  const actionable = pending.filter((entry) => !needsDraftReview(entry));
  const isBatch = entries.length > 1;

  return (
    <div className="kb-group">
      {isBatch && <div className="kb-group-head">
        <span className="dim">同批 {entries.length} 条</span>
        {actionable.length > 1 && onConfirm !== undefined && (
          <span className="kb-group-actions">
            <button type="button" className="link-btn" disabled={busy} onClick={() => onConfirm(actionable.length)}>
              {busy ? '处理中…'
                : `${pending.length === actionable.length ? '确认整组' : '批量确认'}（${actionable.length} 条）`}
            </button>
          </span>
        )}
      </div>}

      <ul className="kb-entries">
        {entries.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            canAct={canActOn(entry)}
            canEdit={canEdit(entry)}
            onEditSaved={() => onEditSaved(entry.id)}
            confirmProblem={entryProblems[entry.id]}
            onConfirm={busy ? undefined : () => onConfirmEntry(entry)}
            onReject={() => onReject(entry)}
            onWithdraw={() => onWithdraw(entry)}
            onResubmit={() => onResubmit(entry)}
            resubmitting={resubmittingId === entry.id}
          />
        ))}
      </ul>

      {outcome !== null && outcome.length > 1 && <ConfirmOutcome results={outcome} />}
    </div>
  );
}

function EntryRow({
  entry,
  canAct,
  canEdit,
  onEditSaved,
  confirmProblem,
  onConfirm,
  onReject,
  onWithdraw,
  onResubmit,
  resubmitting,
}: {
  entry: KnowledgeEntry;
  canAct: boolean;
  canEdit: boolean;
  onEditSaved: () => Promise<void>;
  confirmProblem: EntryProblem | undefined;
  onConfirm: (() => void) | undefined;
  onReject: () => void;
  onWithdraw: () => void;
  onResubmit: () => void;
  resubmitting: boolean;
}) {
  const conflict = entry.note?.conflict;
  const reason = entry.note?.reason;
  const withdrawn = entry.note?.withdrawn;
  const resubmittedFrom = entry.note?.resubmittedFrom;
  const awaitingEvidence = entry.status === 'proposed' && needsDraftReview(entry);
  const {can} = useAuth();

  return (
    <li className={`kb-entry kb-entry-${entry.status}`} data-evidence-pending={awaitingEvidence || undefined}>
      <div className="kb-entry-head">
        <span className="kb-kind">{KNOWLEDGE_KIND_LABELS[entry.kind]}</span>
        <span className={`pill ${awaitingEvidence ? 'warn' : knowledgeStatusTone(entry.status)}`}>
          {awaitingEvidence ? '待补充依据' : entry.status === 'conflicted' ? '待审核' : KNOWLEDGE_STATUS_LABELS[entry.status]}
        </span>
      </div>

      <p className="kb-entry-body">{entry.content}</p>
      <DraftSource entry={entry} />
      <DraftEvidenceNotice entry={entry} />
      {entry.status === 'conflicted' && <p className="kb-status-line">通过审核后入库。{can('knowledge.review') && <> <Link to="/drafts?tab=conflicts">去知识审核</Link></>}</p>}
      {entry.status === 'active' && reason && <p className="kb-status-line">本次冲突检测未完成，详情见「来源与记录」。</p>}
      {entry.status === 'proposed' && confirmProblem && (!awaitingEvidence || !confirmProblem.message.includes('仍需补充原文依据')) &&
        <div className="notice warn kb-entry-confirm-problem">
          <p role="alert">{confirmProblem.message}</p>
          {confirmProblem.comparison && <div className="kb-record-quote">
            <strong>相似的正式知识</strong>
            <blockquote>{confirmProblem.comparison.excerpt}</blockquote>
            {confirmProblem.comparison.chunkId && <Link to={'/chunk/' + encodeURIComponent(confirmProblem.comparison.chunkId)}>查看相似条目</Link>}
          </div>}
        </div>}
      <div className="kb-entry-footer">
        <div className="kb-actions">
          {entry.status === 'proposed' && canAct && !awaitingEvidence &&
            <button type="button" className="btn-primary btn-sm" disabled={onConfirm === undefined} onClick={onConfirm}>确认此条</button>}
          {entry.status === 'proposed' && canEdit && <DraftEditor entry={entry} onSaved={onEditSaved} />}
          {entry.status === 'proposed' && canAct && <button type="button" className="link-btn danger" onClick={onReject}>驳回</button>}
          {entry.status === 'proposed' && !canAct && <span className="kb-hint">由提交人或审核人处理</span>}
          {entry.status === 'active' && entry.firstChunkId !== null &&
            <Link className="link-btn" to={`/chunk/${entry.firstChunkId}`}>查看已入库知识点</Link>}
          {(entry.status === 'deleted' || entry.status === 'withdrawn') && canAct &&
            <button type="button" className="link-btn" disabled={resubmitting} onClick={onResubmit}>
              {resubmitting ? '提交中…' : '重新提交'}
            </button>}
        </div>
        <details className="kb-entry-record">
          <summary>来源与记录</summary>
          <div className="kb-entry-record-body">
            <p>{entry.createdByName ? `${entry.createdByName} 提交于 ` : '提交于 '}{fmtDateTime(entry.observedAt)}</p>
            {entry.confirmedByName && <p>{entry.confirmedByName} 确认{entry.confirmedAt && `于 ${fmtDateTime(entry.confirmedAt)}`}</p>}
            <DraftSourceRecord entry={entry} />
            {entry.neighbor && <div className="kb-record-quote">
              <strong>相似知识</strong>
              <blockquote>{entry.neighbor.excerpt}</blockquote>
              <p>相似度 {entry.neighbor.score.toFixed(3)}{conflict && ` · 阈值 ${conflict.threshold}`}</p>
            </div>}
            {reason && <p>{entry.status === 'deleted' ? '驳回原因 ' : ''}{reason}</p>}
            {withdrawn && <p>撤回于 {fmtDateTime(withdrawn.at)}{withdrawn.reason && ` · ${withdrawn.reason}`}</p>}
            {resubmittedFrom && <p>由历史条目重新提交</p>}
            {entry.status === 'active' && canAct && <button type="button" className="link-btn" onClick={onWithdraw}>撤回</button>}
          </div>
        </details>
      </div>
    </li>
  );
}

/** 确认整组的逐条回执。三种结局各自说清 —— 尤其是"被挂起"和"没动"。 */
function ConfirmOutcome({ results }: { results: ConfirmKnowledgeGroupResponse['results'] }) {
  const conflicted = results.filter((r) => r.outcome === 'conflicted').length;
  const active = results.filter((r) => r.outcome === 'active').length;
  const skipped = results.filter((r) => r.outcome === 'skipped').length;

  return (
    <div className={`notice ${conflicted > 0 ? 'warn' : active > 0 ? 'ok' : ''}`}>
      <p className="notice-title">
        {active > 0 && <span className="pill ok">已入库 {active}</span>}{' '}
        {conflicted > 0 && <span className="pill warn">已挂起 {conflicted}</span>}{' '}
        {skipped > 0 && <span className="pill">未处理 {skipped}</span>}
      </p>
    </div>
  );
}
