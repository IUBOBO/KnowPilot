import {ActionMenu,Button,IconButton,UiIcon} from '../../components/ui/controls.tsx';
import type { EvidenceReaderSources } from '../../components/evidence/evidence-reader.ts';
import { answerEvidenceSources } from '../../components/evidence/evidence-reader.ts';
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import {
  FEEDBACK_DOWN_REASONS, FEEDBACK_NOTE_MAX_CHARS, citationEvidenceRequest,
  type Answer, type AnswerFeedback, type AskEvidenceReview, type AskResponse, type Citation,
  type FeedbackDownReason, type FeedbackRating, type OpenEvidence, type SubmitFeedbackResponse, type ResearchNote,
} from '@knowpilot/shared';
import { ApiError, apiGet, apiPost, isAbort, toApiError } from '../../api.ts';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { formatCnyFromUsd } from '../../currency.ts';
import { FinalAnswerBody } from './AnswerMarkdown.tsx';
import { AskNoteActions } from './AskNoteActions.tsx';
import { answerNoteSections } from './answer-note-sections.ts';
import type {NoteDraft} from './AskNoteActions.tsx';
import { renderAnswerCitations, type CitationOpenContext } from './AnswerSources.tsx';

const AnswerBlocks = lazy(() => import('./AnswerBlocks.tsx'));

interface AskAnswerProps {
  result: AskResponse;
  byId: ReadonlyMap<string, Citation>;
  consent: boolean;
  reviewActive?: boolean;
  sourceCount: number;
  sourceButtonRef: RefObject<HTMLButtonElement | null>;
  onOpenSources: () => void;
  onRetry: () => void;
  blocks: ReactNode;

  onOpenEvidence?: OpenEvidence;
  onReviewSources?: (sources: EvidenceReaderSources) => void;
  onNoteSaved?: (note:ResearchNote)=>void;
  onAppendToRecord?:(draft:NoteDraft)=>void;
  documentSearchLink?: (documentId: string) => Pick<LinkProps, 'to' | 'state'>;
}

const stopMessages:Record<string,string>={
  no_new_evidence:'连续补读未找到新证据。',
  requests:'已用完本次分析的模型请求次数。',
  rounds:'已达到本次分析的轮数上限。', tool_calls:'已达到本次分析的工具调用上限。',
  tokens:'已用完本次分析的模型额度。', wall:'已达到本次分析的时限。',
  client_aborted:'本次分析已取消。', model_error:'模型请求未完成。',
};
export function AskAnswer({
 result,byId,consent,reviewActive=true,sourceCount,sourceButtonRef,onOpenSources,onRetry,blocks,
 onOpenEvidence,documentSearchLink,onReviewSources,onNoteSaved,onAppendToRecord,
}:AskAnswerProps){
 const sources=onOpenEvidence===undefined?{}:{citationOpen:{runId:result.runId,onOpenEvidence}};
 const [panel,setPanel]=useState<'review'|'notes'|'feedback'|null>(null);const [copied,setCopied]=useState(false);const [copyError,setCopyError]=useState('');const body=useRef<HTMLDivElement>(null);
 const menuTrigger = useRef<HTMLButtonElement>(null);
 useEffect(()=>{setPanel(null);setCopied(false);setCopyError('');},[result.runId]);
 useEffect(()=>{if(!copied)return;const timer=setTimeout(()=>setCopied(false),2000);return()=>clearTimeout(timer);},[copied]);
 async function copy(){try{await navigator.clipboard.writeText(body.current?.innerText??result.answer.answer);setCopied(true);setCopyError('');}catch{setCopyError('复制失败，请选择正文后复制。');}}
 const headings={review:'核对回答依据',notes:'回答说明',feedback:'评价回答'};
 const closePanel=()=>{setPanel(null);menuTrigger.current?.focus();};
 return <article className="card ask-answer-article" aria-label="回答">
  {result.followUpRewrite?.changed&&<p className="ask-context-rewrite">本次追问：{result.followUpRewrite.rewritten}</p>}
  <div ref={body} className="ask-note-content"><FinalAnswerBody text={result.answer.answer} byId={byId} {...sources}/>{blocks??(result.answer.blocks!==undefined&&<Suspense fallback={null}><AnswerBlocks response={result} {...(onOpenEvidence?{onOpenEvidence}:{})} {...(documentSearchLink?{documentSearchLink}:{})}/></Suspense>)}</div>
  {(stopMessages[result.delivery.stopReason] || result.delivery.status==='interrupted')&&<p className="ask-answer-note" role="status">
    {stopMessages[result.delivery.stopReason]??'查询中断。'} 已取得 {result.delivery.evidenceCount} 条证据。
    {result.delivery.resumeAvailable===true&&'可以从已保存的位置继续检索。'}
  </p>}
  {result.delivery.status==='partial'&&result.answer.verification.counts.contradicted>0&&<p className="ask-answer-note">部分说法与资料不一致，请结合来源核对。</p>}
  {result.answer.conflicts.length>0&&<div className="answer-important-note" role="note"><strong>资料存在冲突</strong><ul>{result.answer.conflicts.map((text,index)=><li key={index}>{text}</li>)}</ul></div>}
  {result.answer.evidenceGaps.length>0&&<div className="answer-important-note" role="note"><strong>依据不足</strong><p>{result.answer.evidenceGaps.join('；')}</p></div>}
  {sourceCount > 0 && <button type="button" className="answer-source-link" ref={sourceButtonRef}
    onClick={onOpenSources}>
    查看依据（{sourceCount}）<UiIcon name="right" size={14}/>
  </button>}
  <div className="answer-actionbar" role="group" aria-label="回答工具">
   <Button onClick={()=>void copy()}><UiIcon name={copied?'check':'copy'}/>{copied?'已复制':'复制'}</Button>
   <AskNoteActions key={'note-'+result.runId} result={result} {...(onNoteSaved?{onSaved:onNoteSaved}:{})} {...(onAppendToRecord?{onAppendToRecord}:{})}/>
   <ActionMenu buttonRef={menuTrigger} ariaLabel="回答更多操作" items={[
    ...(result.answer.citations.length>0?[{label:'核对回答依据',onSelect:()=>setPanel('review')}]:[]),
    {label:'回答说明',disabled:answerNoteSections(result.answer).length===0,onSelect:()=>setPanel('notes')},
    {label:'评价回答',onSelect:()=>setPanel('feedback')},

   ]}/>
  </div>
  {copyError&&<p role="alert" className="kp-error">{copyError}</p>}
  {panel&&<header className="answer-secondary-heading"><h3>{headings[panel]}</h3><IconButton icon="close" label="收起回答工具" onClick={closePanel}/></header>}
  <section className="answer-secondary-panel" hidden={panel!=='review'} aria-label="核对回答依据">{result.answer.citations.length>0&&<AnswerEvidenceReview key={'review-'+result.runId} response={result} consent={consent} pageActive={reviewActive} byId={byId} {...sources} {...(onReviewSources?{onReviewSources}:{})}/>}</section>
  <section className="answer-secondary-panel" hidden={panel!=='notes'} aria-label="回答说明"><AnswerNotes answer={result.answer}/></section>
  <section className="answer-secondary-panel" hidden={panel!=='feedback'} aria-label="评价回答"><AnswerFeedbackBar key={result.runId} runId={result.runId}/></section>

  {result.nextActions&&result.nextActions.length>0&&<div className="next-actions"><p className="next-actions-title">下一步</p><div className="next-actions-list">{result.nextActions.map(action=>action.kind==='retry-query'?<button key={action.kind} type="button" className="next-action" disabled={!consent} onClick={onRetry}><span>{action.label}</span><span className="next-action-hint">{action.hint}</span></button>:<Link key={action.kind} className="next-action" to={action.to}><span>{action.label}</span><span className="next-action-hint">{action.hint}</span></Link>)}</div></div>}
 </article>;
}

// Allow the server's 35-second model limit to return its own error before the client stops waiting.
const REVIEW_WAIT_MS = 45_000;

function AnswerEvidenceReview({ response, consent, pageActive, byId, citationOpen, onReviewSources }: {
  citationOpen?: CitationOpenContext;
  onReviewSources?: (sources:EvidenceReaderSources)=>void;
  response: AskResponse;
  consent: boolean;
  pageActive: boolean;
  byId: ReadonlyMap<string, Citation>;
}) {
  const [reviewState, setReviewState] = useState('not_started');
  const reviewRequestId = useRef<string | null>(null);
  const [review, setReview] = useState<AskEvidenceReview | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [target, setTarget] = useState<AskResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const hintId = useId();
  const active = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const busyRef = useRef<HTMLParagraphElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const eligible = pageActive && consent && response.answer.answer.trim() !== '' && response.answer.citations.length > 0;
  const confirmOpen = eligible && target === response;

  useEffect(() => () => {
    const request = active.current;
    active.current = null;
    request?.abort();
  }, [response, eligible]);

  useEffect(() => {
    if (target !== null && !confirmOpen) {
      setTarget(null);
      setLoading(false);
    }
  }, [target, confirmOpen]);

  useEffect(() => {
    if (loading) busyRef.current?.focus();
    else if (review !== null) resultRef.current?.focus();
    else if (error !== null) errorRef.current?.focus();
  }, [loading, review, error]);

  useEffect(() => {
    if(!pageActive)return;
    const ac=new AbortController();
    void (async()=>{
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(response.answer.answer)));
      const hash=[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
      const data=await apiGet<{items:{status:string;answerHash:string;result:AskEvidenceReview|null}[]}>(`/api/v1/ask-records/${encodeURIComponent(response.runId)}/reviews`,ac.signal,{cache:'no-store'});
      const latest=data.items.find(item=>item.answerHash===hash);
      if(!ac.signal.aborted&&latest){setReviewState(latest.status);if(latest.result)setReview(latest.result);}
    })().catch(()=>{});
    return()=>ac.abort();
  },[pageActive,response.runId,response.answer.answer]);

  useEffect(()=>{
    onReviewSources?.(answerEvidenceSources(response.runId, review?.additionalCitations??[]).map(source=>({...source,requireMatchingVersion:true})));
    return()=>onReviewSources?.([]);
  },[review,onReviewSources,response.runId]);
  function openExtra(id:string) {
    const citation=review?.additionalCitations?.find(item=>item.id===id);
    const request=citation?citationEvidenceRequest(response.runId,citation):null;
    if(request) citationOpen?.onOpenEvidence(request);
  }
  function openConfirmation() {
    if (!eligible || active.current !== null) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    reviewRequestId.current=crypto.randomUUID();
    setTarget(response);
  }

  function cancelConfirmation() {
    if (active.current !== null) return;
    const trigger = returnFocus.current;
    returnFocus.current = null;
    setTarget(null);
    // A backdrop pointer-down can move focus after Modal's cleanup.
    requestAnimationFrame(() => {
      if (returnFocus.current === null && trigger?.isConnected) trigger.focus();
    });
  }

  async function submit() {
    if (!confirmOpen || active.current !== null) return;
    const ac = new AbortController();
    active.current = ac;
    setLoading(true);
    setReviewState('running');
    setError(null);
    const timeout = window.setTimeout(() => ac.abort(), REVIEW_WAIT_MS);
    try {
      const result = await apiPost<AskEvidenceReview>(
        `/api/v1/ask-records/${encodeURIComponent(response.runId)}/review`,
        { answer: response.answer.answer, consentConfirmed: true, clientRequestId: reviewRequestId.current }, ac.signal,
      );
      if (active.current === ac && !ac.signal.aborted) {setReview(result);setReviewState(result.status??'completed');}
    } catch (err) {
      if (active.current !== ac) return;
      setReviewState(ac.signal.aborted?'cancelled':'failed');
      if (ac.signal.aborted) {
        setError(new ApiError({ error: {
          code: 'upstream_unavailable', title: '等待复核结果超时', message: '暂时未收到复核结果。',
          retryable: true, requestId: '-',
        } }));
      } else if (err instanceof TypeError) {
        // Fetch can receive the response headers before the connection drops while reading the body.
        setError(new ApiError({ error: {
          code: 'upstream_unavailable', title: '复核连接中断', message: '未能完整接收复核结果。',
          retryable: true, requestId: '-',
        } }));
      } else if (!isAbort(err)) {
        setError(toApiError(err));
      }
    } finally {
      window.clearTimeout(timeout);
      if (active.current === ac) {
        active.current = null;
        setLoading(false);
        setTarget(null);
      }
    }
  }

  return (
    <div className="answer-review">
      {review === null && error === null && (
        <div className="answer-review-action">
          <button type="button" className="link-btn" onClick={openConfirmation} disabled={loading || !eligible}
            aria-haspopup="dialog" aria-describedby={hintId}>复核依据</button>
          <span className="answer-review-hint" id={hintId}>{consent ? '查看范围并确认后开始复核。' : '请先确认云端处理授权。'}</span>
        </div>
      )}
      {reviewState==='stale'&&<p role="status">引用来源已变化，原复核已过期，请重新复核。</p>}
      {reviewState==='running'&&!loading&&<p role="status">上次复核仍在处理中。可刷新查看结果；重复确认会创建新的复核请求。</p>}
      {!review&&reviewState==='not_started'&&<p className="dim">尚未进行语义复核；摘录匹配不代表结论得到支持。</p>}
      <ConfirmDialog open={confirmOpen} title="确认复核依据" cancelLabel="取消" confirmLabel="确认复核"
        busyLabel="正在复核…" busy={loading} danger={false} onCancel={cancelConfirmation} onConfirm={() => void submit()}>
        <p><strong>本轮问题</strong> {response.question}</p>
        <p>本轮有 {response.answer.citations.length} 条候选引用。仅复核当前有权限且仍可读取的依据。</p>
        <p>问题、回答和可读取的证据将发送给已配置的 DeepSeek 模型。本次操作单独计量 Token，可能产生费用。原回答和资料保持原样。</p>
        {loading && <p ref={busyRef} role="status" tabIndex={-1}
          onKeyDown={(event) => { if (event.key === 'Tab') event.preventDefault(); }}>
          正在复核。此时离开页面，仍可能产生用量。
        </p>}
      </ConfirmDialog>
      {review !== null && (
        <section ref={resultRef} tabIndex={-1} aria-label="模型复核结果">
          <p className="ask-review-heading"><strong>结论语义复核</strong>
            <span>{review.costUsd === null ? '费用未记录' : `费用估算 ${formatCnyFromUsd(review.costUsd)}`}</span>
          </p>
          <p className="dim">摘录匹配只校验文字定位；以下判定来自模型，需要结合原文审查。</p>
          {review.unavailableSourceCount > 0 && (
            <p className="dim">有 {review.unavailableSourceCount} 个引用未纳入本次复核。</p>
          )}
          <ul>
            {review.claims.map((claim, index) => (
              <li key={index}>
                <strong>{claim.statement}</strong>{' '}
                <span className={`pill ${{ supported: 'ok', insufficient: 'warn', contradicted: 'err' }[claim.verdict]}`}>
                  {{ supported: '原文支持', insufficient: '依据不足', contradicted: '与原文冲突' }[claim.verdict]}
                </span>
                <p>{claim.reason}</p>
                {claim.evidence.map((source, sourceIndex) => (
                  <blockquote key={sourceIndex}>
                    {source.quote}{' '}{review.additionalCitations?.some(citation=>citation.id===source.citationId)?<button type="button" onClick={()=>openExtra(source.citationId)}>查看补读来源 {source.citationId}</button>:renderAnswerCitations(`[${source.citationId}]`, byId, citationOpen)}
                  </blockquote>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
      {error !== null && <div ref={errorRef} tabIndex={-1} role="alert">
        <ErrorNotice error={error} {...(eligible ? { onRetry: openConfirmation } : {})} />
        {error.body.error.code === 'upstream_unavailable' && (
          <p>复核请求可能已发出并产生用量。请先核对用量记录，需要时再确认重试。</p>
        )}
        {error.body.error.code === 'not_found' && <p>请重新打开可用的回答及引用，再决定是否复核。</p>}
      </div>}
    </div>
  );
}

/**
 * 回答底部的赞 / 踩（O5）。
 *
 * 【为什么点「没帮助」立刻先写一次，再展开原因】反馈的核心是那个态度 ——
 *   让用户点完还要再点一次「提交」才落库，中途关页面就什么都没留下。
 *   预设原因与文字是**补充**，在面板里保存时覆盖同一条记录（服务端 upsert）。
 *   赞没有面板：它不需要解释。
 *
 * 【为什么改投是覆盖而不是再发一条】同一运行只能有一个态度；先赞后踩若留两条，
 *   管理端的统计会把一次满意的回答也算进问题里。
 */
function AnswerFeedbackBar({ runId }: { runId: string }) {
  const [feedback, setFeedback] = useState<AnswerFeedback | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [reasons, setReasons] = useState<FeedbackDownReason[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function send(
    rating: FeedbackRating,
    chosen: readonly FeedbackDownReason[],
    text: string,
  ): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const res = await apiPost<SubmitFeedbackResponse>(`/api/v1/ask-records/${runId}/feedback`, {
        rating,
        ...(rating === 'down'
          ? { reasons: chosen, note: text.trim() === '' ? null : text.trim() }
          : {}),
      });
      setFeedback(res.feedback);
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setSaving(false);
    }
  }

  function voteUp(): void {
    setPanelOpen(false);
    void send('up', [], '');
  }

  function voteDown(): void {
    // 已经踩过就沿用已保存的原因/说明，避免"再点一次把刚写的内容清空"。
    // 预设词表之外的键（历史数据）不往面板里塞 —— 面板只能表示当前这版词表。
    const chosen =
      feedback?.rating === 'down'
        ? feedback.reasons.filter((r): r is FeedbackDownReason =>
            FEEDBACK_DOWN_REASONS.some((x) => x.key === r),
          )
        : reasons;
    const text = feedback?.rating === 'down' ? (feedback.note ?? '') : note;
    setReasons(chosen);
    setNote(text);
    setPanelOpen(true);
    void send('down', chosen, text);
  }

  function toggleReason(key: FeedbackDownReason): void {
    setReasons((prev) =>
      prev.includes(key) ? prev.filter((r) => r !== key) : [...prev, key],
    );
  }

  return (
    <>
      <div className="feedback-bar">
        <span className="feedback-question">这条回答有帮助吗？</span>
        <button
          type="button"
          className={feedback?.rating === 'up' ? 'feedback-vote active' : 'feedback-vote'}
          aria-pressed={feedback?.rating === 'up'}
          disabled={saving}
          onClick={voteUp}
        >
          有帮助
        </button>
        <button
          type="button"
          className={feedback?.rating === 'down' ? 'feedback-vote active' : 'feedback-vote'}
          aria-pressed={feedback?.rating === 'down'}
          disabled={saving}
          onClick={voteDown}
        >
          没帮助
        </button>
        {/* 改投后这一行会跟着变 —— 用户要能确认"现在生效的是哪一票"。 */}
        {feedback !== null && (
          <span className="feedback-saved">
            已记录 · {feedback.rating === 'up' ? '有帮助' : '没帮助'}
          </span>
        )}
      </div>

      {error !== null && <ErrorNotice error={error} />}

      {panelOpen && (
        <div className="feedback-panel">
          <p>哪里没帮上？（可多选，也可以只写说明）</p>
          <div className="feedback-reasons">
            {FEEDBACK_DOWN_REASONS.map((r) => (
              <button
                key={r.key}
                type="button"
                className="feedback-reason"
                aria-pressed={reasons.includes(r.key)}
                onClick={() => toggleReason(r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <label className="field">
            <span>
              补充说明（选填，最多 {FEEDBACK_NOTE_MAX_CHARS} 字）
            </span>
            <textarea
              rows={2}
              maxLength={FEEDBACK_NOTE_MAX_CHARS}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：答的是另一篇论文 / 引用的段落里没有这句话"
            />
          </label>
          <p className="feedback-foot">
            <button type="button" disabled={saving} onClick={() => void send('down', reasons, note)}>
              {saving ? '正在保存…' : '保存原因'}
            </button>
            <span className="dim" style={{ fontSize: '0.8125rem' }}>
              不填也可以 —— 点「没帮助」时态度已经记下了。
            </span>
          </p>
        </div>
      )}
    </>
  );
}

/** 回答的几个"附带说明"区块。没有内容就整块不显示，不留空标题。 */
/**
 * 回答的附带说明（依据缺口 / 边界 / 注意事项 / 矛盾）。
 *
 * 【2026-10-17：四个独立提示框合并成一个折叠区】（「界面整理-new」§六.2）
 *   原先它们各自是一块 `.notice` 灰框，一次回答下面叠三四个 ——
 *   读完正文之后还要再滚过三屏"注意事项"，而其中多数时候只有一两条。
 *   合并之后：**一行摘要**常驻（带总条数），点开才展开明细。
 *
 * 【为什么"矛盾"默认展开】它是四类里唯一**可能改变结论**的一类：
 *   「资料之间互相矛盾」意味着正文里那个结论有一个同样有出处的反例，
 *   用户不点开就永远不知道。其余三类是"完备性说明"，收着更合适。
 */
export function AnswerNotes({ answer }: { answer: Answer }) {
  const blocks = answerNoteSections(answer);
  if (blocks.length === 0) return null;

  const total = blocks.reduce((n, b) => n + b.items.length, 0);
  const conflicts = answer.conflicts.length;

  return (
    <section className="answer-notes">
      <p className="notice-title">
        回答说明（{total} 项）
        {conflicts > 0 && <span className="pill warn">有 {conflicts} 处资料矛盾</span>}
      </p>
      {blocks.map((b) => (
        <AnswerList key={b.title} title={b.title} items={b.items} />
      ))}
    </section>
  );
}

function AnswerList({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="notice">
      <p className="notice-title">{title}</p>
      <ul className="notice-list">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
