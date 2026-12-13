import {Link} from 'react-router-dom';
import {CitationDisclosure} from '../evidence/CitationDisclosure.tsx';
import {RECORD_TYPE_LABELS,type AskHistoryRecord,type AskRecordSource} from '@knowpilot/shared';
import {CNY_RATE_NOTE,formatCnyFromUsd} from '../../currency.ts';
import {fmtDateTime,formatAnswerQueryTimes} from '../../format.ts';
import {OUTCOME_LABELS,outcomeTone} from '../../outcome.ts';

type SourceClick=(source:AskRecordSource)=>boolean;
export function AskItem({ record, preview,showQuestion=true,onSource }: { record: AskHistoryRecord; preview: string | null;showQuestion?:boolean;onSource?:SourceClick }) {
  const sources = record.sources ?? null;
  return (
    <li className="ask-item">
      <div className="ask-head">
        {showQuestion&&<h3 className="ask-question">{record.question}</h3>}
        {record.outcome !== 'ok' && <span className={`pill ${outcomeTone(record.outcome)}`}>{OUTCOME_LABELS[record.outcome]}</span>}
        <time className="record-date-value ask-record-date" dateTime={record.askedAt}>{fmtDateTime(record.askedAt)}</time>
      </div>
      {preview !== null && (
        <p className="ask-history-preview"><strong>答案摘要</strong> {formatAnswerQueryTimes(preview)}</p>
      )}
      <p className="ask-meta" title={CNY_RATE_NOTE}>费用估算 <strong>{formatCnyFromUsd(record.usage.costUsd)}</strong></p>
      <div className="ask-history-sources">
        {(sources?.length??0)<2 && <span className="dim">引用来源</span>}
        {sources === null ? <span className="dim">未记录</span> : sources.length === 0
          ? <span className="dim">暂无可显示的引用</span>
          : <CitationDisclosure count={sources.length}><SourceList sources={sources} onSource={onSource}/></CitationDisclosure>}
      </div>
      {record.otherSources?.length > 0 && (
        <details className="ask-history-more">
          <summary>其他检索命中（{record.otherSources.length}）</summary>
          <SourceList sources={record.otherSources} onSource={onSource}/>
        </details>
      )}
    </li>
  );
}

function SourceList({ sources,onSource }: { sources: readonly AskRecordSource[];onSource?:SourceClick|undefined }) {
  return (
    <ul className="ask-history-source-list">
      {sources.map((source, index) => {
        const id = encodeURIComponent(source.id);
        const title = encodeURIComponent(source.title);
        const url = {
          wiki: `/library?read=${id}`,
          faq: `/library?read=${id}`,
          document: `/chunk/${id}`,
          'M-CODE': `/datasets?focus=${id}`,
          'M-JOURNAL': `/journals?q=${title}`,
          'M-PATENT': `/patents?q=${title}&focus=${id}`,
          'M-SUBMIT': `/submissions?focus=${id}`,
          'M-THESIS': `/theses?focus=${id}`,
          'M-PERSON': `/people?q=${title}&focus=${id}`,
        }[source.type];
        const label = source.type === 'wiki'||source.type === 'faq' ? '归档资料' : source.type === 'document' ? '文档' : RECORD_TYPE_LABELS[source.type];
        return (
          <li key={`${source.type}:${source.id}`}>
            <Link to={source.source ? `/library?read=${encodeURIComponent(source.source.sourceId)}&revision=${encodeURIComponent(source.source.revision)}` : url} title={`${label} · ${source.title}`}
              onClick={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&onSource?.(source))e.preventDefault();}}>
              <span className="ask-history-source-number">{index + 1}</span>
              <span className="ask-history-source-title">{source.title}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
