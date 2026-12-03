export type GrowthSource =
  | '导师亲录' | '他人代记' | '学生转述' | '导师确认'
  | '管理员代录导师意见' | '管理员代录学生转述' | '管理员复核';
export type GrowthEntrySide = 'mentor' | 'student';
export interface GrowthPerson {
  id: string;
  name: string;
  studentNo: string | null;
  grade: string | null;
  degree: string | null;
  direction: string | null;
  access: 'self' | 'mentor' | 'recorder' | 'admin';
}
export function canManageGrowthArchive(p: GrowthPerson) {
  return p.access === 'mentor' || p.access === 'admin';
}
export function canActForGrowthStudent(p: GrowthPerson) {
  return p.access === 'self' || p.access === 'admin';
}
export interface GrowthMatch {
  raw: string;
  quote: string;
  name: string;
  candidates: string[];
}
export interface ModelTarget {
  available: boolean;
  model: string;
  destination: string;
  endpointKey: string;
}
export interface GrowthPreview {
  rows: GrowthMatch[];
  digest: string;
  target: ModelTarget;
}
export interface GrowthRevision {
  revision: number;
  raw: string;
  quote: string;
  source: GrowthSource;
  by: string;
  at: string;
  withdrawn: boolean;
}
export interface GrowthFile {
  id: string;
  name: string;
  href: string;
}
export interface GrowthResponse {
  id: string;
  text: string;
  by: string;
  at: string;
  files: GrowthFile[];
  canWithdraw?: boolean;
}
export interface GrowthEntry {
  id: string;
  date: string;
  versions: GrowthRevision[];
  responses: GrowthResponse[];
}
export interface ProgramRule {
  stage: '录用' | '发表' | '实审' | '授权';
  count: number;
  maxRank: number | null;
  proof: boolean;
}
export interface GrowthProgram {
  id: string;
  institution: string;
  degree: string;
  cohort: string;
  edition: string;
  reference: string;
  rules: ProgramRule[];
}
export interface GrowthWork {
  id: string;
  kind: '论文' | '专利';
  title: string;
  status: string;
  href: string;
  rank: number | null;
  proof: GrowthFile | null;
  patent?: Pick<import('./patents.ts').Patent, 'patentNo' | 'substantiveExamOn'>;
}
export interface RuleResult {
  rule: ProgramRule;
  state: '已满足' | '未满足' | '材料不足';
  count: number;
  works: GrowthWork[];
}
export interface ThesisDirection {
  title: string;
  chapters: string;
  reusable: string;
  gaps: string;
  sources: { title: string; href: string }[];
}
export interface ThesisEdit extends ThesisDirection {
  revision: number;
  author: string;
  at: string;
}
export interface GrowthConditions {
  programs: GrowthProgram[];
  selected: string | null;
  works: GrowthWork[];
  results: RuleResult[];
  direction: ThesisDirection;
  edits: ThesisEdit[];
}
export interface GrowthRecordView {
  person: GrowthPerson;
  version: number;
  entries: GrowthEntry[];
  conditions: GrowthConditions;
  legacy: { groupId: string; groupName: string; owner: string }[];
  past: import('./research-history.ts').HistoryEvent[];
}
export interface GrowthStep {
  title: string;
  steps: string[];
  output: string;
  supplement: string;
  sourceId: string;
  excerpt: string;
}
export interface GrowthCitation {
  id: string;
  entry: string;
  revision: number;
  date: string;
  by: string;
  source: GrowthSource;
  text: string;
  response?: { id: string; text: string; source: '学生自述' | '管理员代录学生进展' };
}
export type GrowthJobState = 'awaiting' | 'queued' | 'running' | 'ready' | 'failed' | 'outdated';
export interface GrowthAdvice {
  version: number;
  state: GrowthJobState;
  info: string;
  current: boolean;
  model: string | null;
  adopted: number[];
  shared: boolean;
  items: GrowthStep[];
  sources: GrowthCitation[];
}
export interface GrowthAdviceView {
  versions: GrowthAdvice[];
  target: ModelTarget;
  digest: string;
  sources: GrowthCitation[];
  mayAuthorize: boolean;
  batches: number;
}
