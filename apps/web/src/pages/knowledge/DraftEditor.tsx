import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  KNOWLEDGE_KINDS, KNOWLEDGE_KIND_LABELS,
  KNOWLEDGE_MAX_EVIDENCE_CHARS, KNOWLEDGE_MAX_INPUT_CHARS, needsDraftDocumentEvidence,
  type KnowledgeDraftEvidencePreview, type KnowledgeEntry, type KnowledgeKind,
} from '@knowpilot/shared';
import { apiGet, apiPatch, toApiError, type ApiError } from '../../api.ts';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Modal } from '../../components/Modal.tsx';

export function DraftSource({ entry }: { entry: KnowledgeEntry }) {
  const origin = entry.note?.draftSource;
  const details = entry.note?.draftDetails;
  const context = origin?.kind === 'document' ? origin.documentContext : undefined;
  if (origin?.kind === 'document') {
    return <p className="kb-draft-source">
      {context && <span>{context.heading || context.title}
        {context.page !== null && <> · 第 {context.page} 页</>}
      </span>}
      <Link to={'/chunk/' + encodeURIComponent(origin.chunkId)}>查看原文上下文</Link>
      {details?.evidenceCheckedByAuthor && <span>已人工核对原文</span>}
    </p>;
  }
  if (origin?.kind === 'ask') {
    return <p className="kb-draft-source">{origin.excerptVerification === 'submitted'
      ? '问答选段 · 原答复待核验' : '问答选段'}</p>;
  }
  return null;
}

export function DraftSourceRecord({ entry }: { entry: KnowledgeEntry }) {
  const origin = entry.note?.draftSource;
  const details = entry.note?.draftDetails;
  const quote = details?.evidence ?? origin?.excerpt;
  const context = origin?.kind === 'document' ? origin.documentContext : undefined;
  return <>
    {context?.heading && context.title !== context.heading && <p>原文件 <strong>{context.title}</strong></p>}
    {origin?.kind === 'note' && <p>来源 研究笔记</p>}
    {origin?.kind === 'manual' && <p>来源 手动输入</p>}
    {quote && quote.trim() !== entry.content.trim() && <div className="kb-record-quote">
      <strong>{details?.evidenceCheckedByAuthor ? '已核对的原文摘录' : '来源摘录'}</strong>
      <blockquote>{quote}</blockquote>
    </div>}
    {details?.conditions && !entry.content.includes(details.conditions) && <p>适用条件 {details.conditions}</p>}
  </>;
}

export function DraftEvidenceNotice({entry}: {entry: KnowledgeEntry}) {
  const needsDocumentEvidence = needsDraftDocumentEvidence(entry);
  if (entry.status !== 'proposed' || (!needsDocumentEvidence && entry.note?.draftDetails?.claim !== 'unclassified')) return null;
  return <aside className="notice warn kb-evidence-notice" aria-label="待补充依据">
    {needsDocumentEvidence ? '先核对支持这条表述的原文，再确认入库。'
      : '先补齐对象、事实和适用条件，再确认入库。'}
  </aside>;
}

export function DraftEditor({ entry, onSaved }: { entry: KnowledgeEntry; onSaved: () => Promise<void> }) {
  const origin = entry.note?.draftSource;
  const document = origin?.kind === 'document' ? origin : undefined;
  const needsEvidence = needsDraftDocumentEvidence(entry);
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(entry.content);
  const [kind, setKind] = useState<KnowledgeKind>(entry.kind);
  const [revision, setRevision] = useState(entry.note?.revision ?? 1);
  const [evidence, setEvidence] = useState('');
  const [evidenceReviewed, setEvidenceReviewed] = useState(false);
  const [preview, setPreview] = useState<KnowledgeDraftEvidencePreview | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const hasDocument = document !== undefined;
  const loadingPreview = hasDocument && preview === null && !previewFailed;
  const sourcePage = preview?.page ?? document?.documentContext?.page;

  useEffect(() => {
    if (!editing || !hasDocument) return;
    const controller = new AbortController();
    const path = `/api/v1/knowledge/${encodeURIComponent(entry.id)}/draft/evidence?revision=${revision}`;
    void apiGet<KnowledgeDraftEvidencePreview>(path,controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPreview(result);
      const excerpt = result.excerpt;
      if (excerpt !== null) setEvidence(current => current || excerpt);
    }, () => {
      if (!controller.signal.aborted) setPreviewFailed(true);
    });
    return () => controller.abort();
  }, [editing,hasDocument,entry.id,revision]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiPatch<{ entry: KnowledgeEntry }>(`/api/v1/knowledge/${encodeURIComponent(entry.id)}/draft`, {
        content, kind, revision, ...(evidenceReviewed ? {evidence, evidenceReviewed: true} : {}),
      });
      setEditing(false);
      await onSaved();
    } catch (failure) {
      setError(toApiError(failure));
    } finally {
      setBusy(false);
    }
  }

  const label = needsEvidence ? '补充依据' : '编辑草稿';
  return <>
    <button type="button" className={needsEvidence ? 'btn-primary btn-sm' : 'link-btn'} onClick={() => {
      setContent(entry.content);
      setKind(entry.kind);
      setRevision(entry.note?.revision ?? 1);
      const previous = entry.note?.draftDetails;
      setEvidence(previous?.evidenceCheckedByAuthor ? previous.evidence ?? '' : '');
      setEvidenceReviewed(false);
      setPreview(null);
      setPreviewFailed(false);
      setError(null);
      setEditing(true);
    }}>{label}</button>
    <Modal open={editing} title={label} onClose={() => { if (!busy) setEditing(false); }}>
    <form className="kb-draft-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <label className="field"><span>知识类型</span>
      <select value={kind} onChange={(event) => {
        const value = KNOWLEDGE_KINDS.find((option) => option === event.target.value);
        if (value !== undefined) { setKind(value); setEvidenceReviewed(false); }
      }}>
        {KNOWLEDGE_KINDS.map((option) => <option key={option} value={option}>{KNOWLEDGE_KIND_LABELS[option]}</option>)}
      </select>
    </label>
    <label className="field"><span>草稿正文</span>
      <textarea value={content} onChange={(event) => { setContent(event.target.value); setEvidenceReviewed(false); }} maxLength={KNOWLEDGE_MAX_INPUT_CHARS}
        rows={needsEvidence ? 2 : 4} required readOnly={busy} />
    </label>
    {document && <div className="kb-evidence-fields">
      <div className="kb-evidence-source">
        <strong>{preview?.title ?? document.documentContext?.title ?? '来源文档'}
          {sourcePage != null && <> · 第 {sourcePage} 页</>}
        </strong>
        <Link to={'/chunk/' + encodeURIComponent(document.chunkId)} target="_blank" rel="noopener noreferrer">打开原文（新标签页）</Link>
      </div>
      <p className="kb-hint" role="status">
        {loadingPreview ? '正在定位原文…'
          : previewFailed ? '暂时无法读取原文。你可以打开原文核对后填写摘录。'
            : preview?.excerpt ? '已定位摘录，请结合前后文核对数字、条件和例外。'
              : '未能定位到明确摘录。请从下方原文或原文页面中选择支持草稿的文字。'}
      </p>
      {preview && <div className="kb-evidence-context" role="region" aria-label="原文前后文" tabIndex={0}>
        {preview.before}{preview.excerpt && <mark>{preview.excerpt}</mark>}{preview.after}
      </div>}
      <label className="field"><span>原文摘录</span>
        <textarea value={evidence} rows={3} readOnly={busy || loadingPreview} maxLength={KNOWLEDGE_MAX_EVIDENCE_CHARS}
          placeholder="粘贴引用段落或同页正文里支持这条知识的原句"
          onChange={event => { setEvidence(event.target.value); setEvidenceReviewed(false); }} />
      </label>
      <label className="kb-evidence-check">
        <input type="checkbox" checked={evidenceReviewed} disabled={busy || loadingPreview || evidence.trim() === ''}
          onChange={event => setEvidenceReviewed(event.target.checked)} />
        我已核对原文及上下文，摘录支持这条草稿的表述
      </label>
    </div>}
    {error !== null && <ErrorNotice error={error} />}
    <div className="note-buttons">
      <button type="submit" disabled={busy}>{busy ? '保存中…' : evidenceReviewed ? '保存并标记已核对' : '保存修改'}</button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)}>取消</button>
    </div>
    </form>
    </Modal>
  </>;
}
