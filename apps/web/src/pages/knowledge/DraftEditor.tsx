import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  KNOWLEDGE_CLAIM_LABELS, KNOWLEDGE_KINDS, KNOWLEDGE_KIND_LABELS,
  KNOWLEDGE_MAX_EVIDENCE_CHARS, KNOWLEDGE_MAX_INPUT_CHARS, needsDraftDocumentEvidence,
  type KnowledgeEntry, type KnowledgeKind,
} from '@knowpilot/shared';
import { apiPatch, toApiError, type ApiError } from '../../api.ts';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';

const SOURCE_LABELS = { manual: '手动输入', ask: '问答选段', note: '研究笔记', document: '上传文档' };

export function DraftProvenance({ entry }: { entry: KnowledgeEntry }) {
  const origin = entry.note?.draftSource;
  const details = entry.note?.draftDetails;
  const context = origin?.kind === 'document' ? origin.documentContext : undefined;
  if (origin === undefined && details === undefined) return null;
  return <>
    {context !== undefined && origin?.kind === 'document' && <div className="kb-draft-source">
      {context.heading && context.heading !== context.title && <p><strong>原文标题或章节</strong> {context.heading}</p>}
      <p><strong>原资料</strong> {context.title}
        {context.page !== null && <> · 第 {context.page} 页</>}
        {' · '}<Link to={'/chunk/' + encodeURIComponent(origin.chunkId)}>查看原文上下文</Link>
      </p>
    </div>}
    <details className="kb-note">
      <summary>{origin === undefined ? '来源摘要' : SOURCE_LABELS[origin.kind]}
        {details?.evidenceCheckedByAuthor ? ' · 已人工核对原文'
          : details === undefined ? '' : ' · ' + KNOWLEDGE_CLAIM_LABELS[details.claim]}</summary>
      {details?.evidenceCheckedByAuthor && details.evidence && <>
        <p>已核对的原文摘录</p><blockquote>{details.evidence}</blockquote>
      </>}
      {origin !== undefined && <>
        {origin.kind === 'ask' && origin.excerptVerification === 'submitted' &&
          <p>摘录由作者提交，原答复未独立核验。</p>}
        {origin.kind === 'document' && context === undefined && <p>
          <Link to={'/chunk/' + encodeURIComponent(origin.chunkId)}>查看原文上下文</Link>
        </p>}
        <p>来源版本 {origin.version.length > 40 ? origin.version.slice(0, 12) : origin.version}</p>
        <blockquote>{origin.excerpt}</blockquote>
      </>}
      {details?.question !== undefined && <p>问题：{details.question}</p>}
      {details?.conclusion !== undefined && <p>结论：{details.conclusion}</p>}
      {details?.conditions !== undefined && <p>适用条件：{details.conditions}</p>}
      {details?.tags !== undefined && <p>标签：{details.tags.join('、')}</p>}
    </details>
  </>;
}

export function DraftEvidenceNotice({entry}: {entry: KnowledgeEntry}) {
  const needsDocumentEvidence = needsDraftDocumentEvidence(entry);
  if (entry.status !== 'proposed' || (!needsDocumentEvidence && entry.note?.draftDetails?.claim !== 'unclassified')) return null;
  const details = entry.note?.draftDetails;
  return <aside className="notice warn kb-evidence-notice" aria-label="待补充依据">
    <strong>待补充依据 · 暂不能入库</strong>
    {needsDocumentEvidence ? <>
      <p>{details?.evidence ? '这条草稿有候选原文摘录，需要作者核对摘录和上下文是否支持改写后的表述。'
        : '这条草稿缺少经核对的原文摘录。'}</p>
      <p>点「补充依据」，保留或粘贴原文中支持这一条的完整句子或连续数行。核对研究对象、数字和适用条件，再勾选并保存。</p>
    </> : <p>请编辑草稿，补齐你能确认的对象、事实和适用条件，再保存。</p>}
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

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

  if (!editing) return <button type="button" className={needsEvidence ? 'btn-outline kb-evidence-cta' : 'link-btn'} onClick={() => {
    setContent(entry.content);
    setKind(entry.kind);
    setRevision(entry.note?.revision ?? 1);
    setEvidence(entry.note?.draftDetails?.evidence ?? '');
    setEvidenceReviewed(false);
    setError(null);
    setEditing(true);
  }}>{needsEvidence ? '补充依据' : '编辑草稿'}</button>;

  return <form className="kb-draft-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <label className="field"><span>知识类型</span>
      <select value={kind} onChange={(event) => {
        const value = KNOWLEDGE_KINDS.find((option) => option === event.target.value);
        if (value !== undefined) setKind(value);
      }}>
        {KNOWLEDGE_KINDS.map((option) => <option key={option} value={option}>{KNOWLEDGE_KIND_LABELS[option]}</option>)}
      </select>
    </label>
    <label className="field"><span>草稿正文</span>
      <textarea value={content} onChange={(event) => { setContent(event.target.value); setEvidenceReviewed(false); }} maxLength={KNOWLEDGE_MAX_INPUT_CHARS}
        rows={4} required readOnly={busy} />
    </label>
    {document && <div className="kb-evidence-fields">
      <label className="field"><span>原文摘录</span>
        <textarea value={evidence} rows={4} readOnly={busy} maxLength={KNOWLEDGE_MAX_EVIDENCE_CHARS}
          placeholder="粘贴引用段落或同页正文里支持这条知识的原句"
          onChange={event => { setEvidence(event.target.value); setEvidenceReviewed(false); }} />
      </label>
      <p className="kb-hint"><Link to={'/chunk/' + encodeURIComponent(document.chunkId)} target="_blank" rel="noopener noreferrer">打开原文核对（新标签页）</Link>
        {' · '}摘录应包含支撑草稿表述的内容。核对前后文里的否定、限定条件和例外后，勾选并保存摘录。</p>
      <label className="kb-evidence-check">
        <input type="checkbox" checked={evidenceReviewed} disabled={busy || evidence.trim() === ''}
          onChange={event => setEvidenceReviewed(event.target.checked)} />
        我已核对原文及上下文，摘录支持这条草稿的表述
      </label>
    </div>}
    {error !== null && <ErrorNotice error={error} />}
    <div className="note-buttons">
      <button type="submit" disabled={busy}>{busy ? '保存中…' : evidenceReviewed ? '保存并标记已核对' : '保存修改'}</button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)}>取消</button>
    </div>
  </form>;
}
