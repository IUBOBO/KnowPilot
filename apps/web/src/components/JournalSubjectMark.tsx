import { rankingDimension, type Journal, type JournalRanking } from '@knowpilot/shared';

// Locally drawn, 24-unit subject pictograms. They indicate a field of research, not a journal brand.
const subjects = {
  ai: ['人工智能', 'M6 6 18 12 6 18M6 6v12 M8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M8 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M20 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0'],
  software: ['软件工程', 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16'],
  information: ['信息系统', 'M4 6c0-4 16-4 16 0s-16 4-16 0zm0 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0'],
  computing: ['计算机科学', 'M6 6h12v12H6zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3M10 10h4v4h-4z'],
  automation: ['自动化与控制', 'M3 7h7m4 0h7M3 17h2m4 0h12M10 4h4v6h-4zm-5 10h4v6H5z'],
  robotics: ['机器人', 'M4 21h10M6 21v-3l3-3m2-3 4-5m2 1 1 3 3 1m-6-8 3 1 2-2M12 14a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m6-8a2 2 0 1 1-4 0 2 2 0 1 1 4 0'],
  telecom: ['通信', 'm8 21 4-11 4 11m-6-4h4M8 6a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 3a10 10 0 0 0 0 14M19 3a10 10 0 0 1 0 14'],
  sensing: ['遥感', 'm9 9 5-5 6 6-5 5zm-5 2 3-3 3 3-3 3zm11 7 3-3 3 3-3 3zM3 17a4 4 0 0 1 4 4m-4-8a8 8 0 0 1 8 8'],
  earth: ['地球科学', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c5 5 5 13 0 18m0-18c-5 5-5 13 0 18'],
  environment: ['环境科学与生态学', 'M4 17C3 9 11 4 21 4c-1 9-6 16-14 14M3 21l13-12m-7 7v-5m3 2h4'],
  agriculture: ['农林科学', 'M12 21V9m0 4C8 13 5 10 5 7c4 0 7 2 7 6Zm0 5c-4 0-7-3-7-6 4 0 7 2 7 6Zm0-5c4 0 7-3 7-6-4 0-7 2-7 6Zm0 5c4 0 7-3 7-6-4 0-7 2-7 6Zm0-9c-3-2-3-5 0-8 3 3 3 6 0 8Z'],
  math: ['数学', 'M4 20V4m0 16h17M6 15c3 0 4-9 7-9s3 10 7 10'],
  medicine: ['医学', 'M8 3v4H4v10h4v4h8v-4h4V7h-4V3zM3 12h5l2-3 3 6 2-3h6'],
  biology: ['生物学', 'M7 2c0 5 3 7 5 10s5 5 5 10M17 2c0 5-3 7-5 10s-5 5-5 10M8 5h8M9 8h6m-6 8h6m-7 3h8'],
  chemistry: ['化学', 'M9 3h6m-5 0v6l-6 10a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3M7 15h10'],
  physics: ['物理与天文', 'M3 12c0-5 18-5 18 0s-18 5-18 0Zm4-8c4-3 13 13 9 16S3 7 7 4Zm10 0c4 3-5 19-9 16S13 1 17 4Z'],
  engineering: ['工程技术', 'm3 17 14-14 4 4L7 21l-4-4Zm10-10 2 2m-5 1 2 2m-5 1 2 2'],
  materials: ['材料科学', 'm2 8 10-5 10 5-10 5Zm0 4 10 5 10-5M2 16l10 5 10-5'],
  social: ['人文与社会科学', 'M10 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0m10-1a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M2 20v-3a5 5 0 0 1 10 0v3m2-7a4.5 4.5 0 0 1 8 3v4'],
  economics: ['经济与管理', 'M3 21h18M5 17v-4h3v4m3 0V9h3v8m3 0V4h3v13'],
  general: ['综合性期刊', 'M3 6l9-3 9 3-9 3zm0 6 9 3 9-3M3 18l9 3 9-3'],
  journal: ['通用期刊', 'M5 3h14v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 14h14M8 7h7m-7 3h5'],
} as const;

type SubjectKey = keyof typeof subjects;
export interface JournalSubject { key: SubjectKey; label: string }
type SourceJournal = Pick<Journal, 'field'> & {
  rankings?: readonly Pick<JournalRanking,'system'|'category'|'categoryLevel'|'year'>[];
};

// Match recorded subjects only. Ordering places exact specialties ahead of their umbrella discipline.
const categories: readonly [SubjectKey, RegExp][] = [
  ['ai', /^(?:人工智能|(?:COMPUTER SCIENCE, )?ARTIFICIAL INTELLIGENCE)$/i],
  ['software', /^(?:软件工程|(?:COMPUTER SCIENCE, )?SOFTWARE ENGINEERING)$/i],
  ['information', /^(?:信息系统|(?:COMPUTER SCIENCE, )?INFORMATION SYSTEMS|INFORMATION SCIENCE & LIBRARY SCIENCE)$/i],
  ['automation', /^(?:自动化与控制系统?|自动化|AUTOMATION & CONTROL SYSTEMS|COMPUTER SCIENCE, CYBERNETICS)$/i],
  ['robotics', /^(?:机器人(?:学)?|ROBOTICS)$/i],
  ['telecom', /^(?:通信|电信|TELECOMMUNICATIONS)$/i],
  ['sensing', /^(?:遥感|REMOTE SENSING)$/i],
  ['computing', /^(?:计算机科学|COMPUTER SCIENCE(?:, .+)?)$/i],
  ['earth', /^(?:地球科学|地学|地理学|GEO(?:SCIENCES|GRAPHY|CHEMISTRY)(?:[, &].*)?)$/i],
  ['environment', /^(?:环境科学与生态学|环境科学|生态学|ENVIRONMENTAL SCIENCES|ECOLOGY)$/i],
  ['math', /^(?:数学|应用数学|统计学|MATHEMATICS(?:, .*)?|STATISTICS & PROBABILITY)$/i],
  ['agriculture', /^(?:农林科学|农学|林学|AGRONOMY|FORESTRY|AGRICULTURE(?:, .*)?)$/i],
  ['medicine', /^(?:医学|临床医学|MEDICINE(?:, .*)?|NEUROSCIENCES)$/i],
  ['biology', /^(?:生物学|生命科学|BIOLOGY|BIOCHEMISTRY & MOLECULAR BIOLOGY)$/i],
  ['chemistry', /^(?:化学|CHEMISTRY(?:, .*)?)$/i],
  ['physics', /^(?:物理与天体物理|物理与天文|物理学|天文学|PHYSICS(?:, .*)?|ASTRONOMY & ASTROPHYSICS|OPTICS|ACOUSTICS)$/i],
  ['materials', /^(?:材料科学|MATERIALS SCIENCE(?:, .*)?)$/i],
  ['engineering', /^(?:工程技术|工学|工程学|ENGINEERING(?:, .*)?|IMAGING SCIENCE & PHOTOGRAPHIC TECHNOLOGY|INSTRUMENTS & INSTRUMENTATION|ERGONOMICS)$/i],
  ['economics', /^(?:经济学|管理学|BUSINESS(?:, .*)?|ECONOMICS|MANAGEMENT|OPERATIONS RESEARCH & MANAGEMENT SCIENCE)$/i],
  ['social', /^(?:社会学|法学|文学|历史学|哲学|艺术学|教育学|心理学|政治学|人文科学|社会科学|SOCIAL SCIENCES(?:, .*)?|LAW|LINGUISTICS|ANTHROPOLOGY)$/i],
  ['general', /^(?:综合性期刊|综合性|综合类|MULTIDISCIPLINARY SCIENCES)$/i],
];

const specialties = new Set<SubjectKey>(['ai', 'software', 'information', 'automation', 'robotics', 'telecom', 'sensing']);
function matchCategory(name: string) {
  return categories.find(([,pattern]) => pattern.test(name.trim()))?.[0];
}

export function getJournalSubject(journal?: SourceJournal | null): JournalSubject {
  const rows = journal?.rankings ?? [];
  const latestYear = rows.reduce((year, row) => Math.max(year, row.year), 0);
  const candidates = rows.filter(row => row.year === latestYear).flatMap(row => {
    if (row.system !== '中科院' && row.system !== 'JCR') return [];
    const {level, name} = rankingDimension(row.system, row.category, row.categoryLevel);
    const key = matchCategory(name);
    if (!key) return [];
    // A recognized specialty can be illustrated before its parent field. CAS major fields,
    // including older untagged records, break broad-category ties ahead of JCR categories.
    const order = specialties.has(key) ? (row.system === '中科院' ? 0 : 1)
      : level === 'major' ? 2 : row.system === '中科院' ? 3 : 5;
    return [{key, order}];
  });
  const field = matchCategory(journal?.field ?? '');
  if (field) candidates.push({key:field, order:4});
  candidates.sort((a,b) => a.order-b.order || a.key.localeCompare(b.key,'en'));
  const key = candidates[0]?.key ?? 'journal';
  return {key, label: subjects[key][0]};
}

export function JournalSubjectMark({subject}: {subject: JournalSubject}) {
  return <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={subjects[subject.key][1]} />
  </svg>;
}
