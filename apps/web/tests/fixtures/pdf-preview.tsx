import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { EvidenceViewer, useEvidenceViewer } from '../../src/components/evidence/EvidenceViewer.tsx';
import type { EvidenceReaderSources } from '../../src/components/evidence/evidence-reader.ts';
import { cases } from './pdf-preview-cases.mjs';
import '../../src/index.css';
import '../../src/a-theme.css';
import '../../src/pages/ask/ask.css';
import '../../src/pages/ask/answer-markdown.css';

const sources: EvidenceReaderSources = cases.map(({ id, doc, version, quote }) => ({
  request: {
    version: 1, locator: { kind: 'document', chunkId: id, documentId: doc, sourceVersion: version ?? '4' },
    ...(id.startsWith('search') ? {} : { citation: { runId: 'synthetic-answer', citationId: id } }),
  },
  ...(quote === undefined ? {} : { quote }),
}));

function Fixture() {
  const viewer = useEvidenceViewer(sources, 'pdf-fixture');
  return <main style={{ padding: '1rem', marginInline: 'auto', maxWidth: '90rem' }}>
    <h1>PDF 预览合成验收</h1>
    <EvidenceViewer reader={viewer.reader}>
      <section aria-label="合成引用列表" className="card">
        {sources.map(({ request }, index) => <button type="button" key={index} className="link-btn"
          onClick={() => viewer.onOpenEvidence(request)}>引用 {cases[index]!.id}</button>)}
      </section>
      <div className="ask-conversation">
        <article className="card ask-answer-article" aria-label="合成长回答">
          <div className="ask-answer-copy">
            <p className="answer-body">{'用于检查问答宽度的合成中文段落，切换原文阅读模式不应修改回答。'.repeat(24)}</p>
            <ul className="ask-answer-list"><li>{'长英文标题和研究约束需要在可用宽度内换行。'.repeat(12)}</li></ul>
          </div>
        </article>
      </div>
    </EvidenceViewer>
  </main>;
}

createRoot(document.querySelector('#fixture-root')!).render(<MemoryRouter><Fixture /></MemoryRouter>);
