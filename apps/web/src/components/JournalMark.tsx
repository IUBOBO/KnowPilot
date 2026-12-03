import { useState } from 'react';
import type { Journal, JournalDetail } from '@knowpilot/shared';
import catalog from '../../public/journal-marks/catalog.json';
import { getJournalSubject, JournalSubjectMark } from './JournalSubjectMark.tsx';
import './journal-mark.css';

interface Mark {
  name: string;
  issns: string[];
  file: string;
  source: string;
  credit: string;
  license: string;
  licenseUrl?: string;
}

const byIssn = new Map<string, Mark>();
const byName = new Map<string, Mark>();
const normalizeName = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
for (const mark of catalog as Mark[]) {
  for (const issn of mark.issns) byIssn.set(issn.replace('-','').toUpperCase(),mark);
  byName.set(normalizeName(mark.name),mark);
}

function identify(journal: Journal | null | undefined) {
  if (!journal) return;
  const named = byName.get(normalizeName(journal.name));
  if (!journal.issn?.trim()) return named;
  // The catalogue stores print and electronic ISSNs together. Do not trust a
  // similar title when the supplied identifier belongs to another publication.
  const ids = journal.issn.toUpperCase().match(/\b\d{4}-?\d{3}[\dX]\b/g) ?? [];
  const matches = new Set(ids.map(id => byIssn.get(id.replace('-',''))).filter(mark => !!mark));
  if (matches.size !== 1) return;
  const identified = matches.values().next().value;
  if (!named || named === identified) return identified;
}

export function JournalMark({journal}: {journal: JournalDetail | null}) {
  const mark = identify(journal);
  const [failedFile, setFailedFile] = useState('');
  const subject = getJournalSubject(journal);
  const showImage = mark && failedFile !== mark.file;
  const kind = showImage ? 'journal' : subject.key === 'journal' ? 'generic' : 'subject';
  const label = showImage ? mark.name + ' · 期刊标识'
    : kind === 'subject' ? subject.label + ' · 学科图示' : journal ? '通用期刊图示' : '尚未选择期刊';
  return <span className="journal-mark" data-kind={kind} data-subject={subject.key}
    role="img" aria-label={label} title={label}>
    {showImage
      ? <img src={'/journal-marks/' + mark.file} alt="" decoding="async"
          onError={() => setFailedFile(mark.file)} />
      : <JournalSubjectMark subject={subject} />}
  </span>;
}

export function JournalMarkCredit({journal}: {journal: Journal}) {
  const mark = identify(journal);
  if (!mark) return null;
  return <p className="journal-mark-credit dim">刊标来源 · <a href={mark.source} target="_blank" rel="noreferrer">{mark.credit}</a>
    {' · '}{mark.licenseUrl ? <a href={mark.licenseUrl} target="_blank" rel="noreferrer">{mark.license}</a> : mark.license}</p>;
}
