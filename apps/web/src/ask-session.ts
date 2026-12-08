import {
  ASK_HISTORY_ANSWER_CHARS,
  ASK_HISTORY_LIMIT,
  ASK_HISTORY_QUESTION_CHARS,
  type AskHistoryTurn,
  type AskResponse,
  type SearchAskHandoffV1,
} from '@knowpilot/shared';

const SESSION_KEY = 'knowpilot.ask.tab.v1';

export const ASK_SCOPE_SESSION_KEY = 'knowpilot.ask.document-scope.v1';
export type SearchContext = Pick<SearchAskHandoffV1, 'query' | 'kind' | 'material' | 'documentId'> & {
  /** Scope conversation context for a note handoff without replacing tab history. */
  researchThread?: string;
  noteResearchTopic?: string;
};
export interface NoteSearchState {
  ownerId: string;
  noteResearchTopic: string;
  researchThread?: string;
  submittedQuery?: string;
}

export function readResearchThread(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9_-]{1,80}$/iu.test(value) ? value : undefined;
}

export function readNoteSearchState(value: unknown, ownerId: string | undefined): NoteSearchState | undefined {
  if (ownerId === undefined || value === null || typeof value !== 'object') return undefined;
  const state = value as Partial<NoteSearchState>;
  if (state.ownerId !== ownerId || typeof state.noteResearchTopic !== 'string') return undefined;
  const researchThread = readResearchThread(state.researchThread);
  if (state.researchThread !== undefined && researchThread === undefined) return undefined;
  return { ownerId, noteResearchTopic: state.noteResearchTopic.slice(0, 100),
    ...(researchThread === undefined ? {} : { researchThread }),
    ...(typeof state.submittedQuery === 'string' ? { submittedQuery: state.submittedQuery.trim().slice(0, 100) } : {}) };
}

export type AskActivity = 'idle' | 'running' | 'answered' | 'failed';
export interface AskTabTurn {
  question: string;
  response: AskResponse;
  searchContext?: SearchContext;
  analysisThreadId?: string;
}

/** The browser keeps a cursor. The service holds the complete list of turns. */
export function readAnalysisThread(account:string,workspace:string,origin?:string){
  const key='knowpilot.ask.analysis-thread.v1:'+JSON.stringify([workspace,account,origin??'']);
  try{
    const existing=sessionStorage.getItem(key);
    if(existing&&/^[0-9a-f-]{36}$/i.test(existing))return existing;
    const id=crypto.randomUUID();sessionStorage.setItem(key,id);return id;
  }catch{return crypto.randomUUID();}
}
export function rememberAnalysisThread(account:string,workspace:string,origin:string|undefined,id:string){
  try{sessionStorage.setItem('knowpilot.ask.analysis-thread.v1:'+JSON.stringify([workspace,account,origin??'']),id);}catch{/* Tab state remains available. */}
}
const contextKey=(thread:string)=>'knowpilot.ask.analysis-context.v1:'+thread;
const topicThreadKey=(account:string,workspace:string,topic:string)=>'knowpilot.ask.topic-history.v1:'+JSON.stringify([workspace,account,topic]);
export function readTopicThread(account:string,workspace:string,topic:string){
  try{return sessionStorage.getItem(topicThreadKey(account,workspace,topic))??'legacy';}catch{return 'legacy';}
}
export function rememberTopicThread(account:string,workspace:string,topic:string,thread:string){
  try{sessionStorage.setItem(topicThreadKey(account,workspace,topic),thread);}catch{/* The component also keeps the selection in memory. */}
}
export function analysisContextIds(thread:string):string[]{
  try{const ids:unknown=JSON.parse(sessionStorage.getItem(contextKey(thread))??'[]');
    return Array.isArray(ids)?ids.filter((id):id is string=>typeof id==='string').slice(-ASK_HISTORY_LIMIT):[];
  }catch{return [];}
}
export function rememberAnalysisContext(thread:string,ids:string[]){
  try{sessionStorage.setItem(contextKey(thread),JSON.stringify(ids.slice(-ASK_HISTORY_LIMIT)));}catch{/* Storage is optional. */}
}

export function readAskSession(scope: string): AskTabTurn[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as {
      scope: string;
      turns: AskTabTurn[];
    } | null;
    if (stored?.scope !== scope || !Array.isArray(stored.turns)) return [];
    return stored.turns.filter((turn) => typeof turn?.question === 'string' &&
      typeof turn?.response?.answer?.answer === 'string' &&
      typeof turn?.response?.runId === 'string' && turn?.response?.delivery != null).slice(-ASK_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export function writeAskSession(scope: string, turns: readonly AskTabTurn[]): void {
  // Server-backed answers are reread with current source permissions after a reload.
  const legacy=turns.filter(turn=>!turn.analysisThreadId);
  try {
    if (legacy.length === 0) sessionStorage.removeItem(SESSION_KEY);
    else sessionStorage.setItem(SESSION_KEY, JSON.stringify({ scope, turns: legacy.slice(-ASK_HISTORY_LIMIT) }));
  } catch {
    // 禁用浏览器存储时，已挂载的会话仍可以跨站内页面使用。
  }
}

export function forgetAskSession(): void {
  writeAskSession('', []);
  try { sessionStorage.removeItem(ASK_SCOPE_SESSION_KEY); } catch { /* Browser storage disabled. */ }
}

export function historyForAsk(turns: readonly AskTabTurn[]): AskHistoryTurn[] {
  return turns.slice(-ASK_HISTORY_LIMIT).map(({ question, response }) => {
    const answer = response.delivery.status === 'verified' ||
        (response.answer.verification.status === 'not_checked' && response.answer.citations.length > 0 &&
          response.answer.warnings.length === 0)
      ? response.answer.answer
      : response.answer.verification.claims.filter((claim) => claim.verdict === 'supported')
          .map((claim) => claim.text).join('\n');
    return {
      question: question.slice(0, ASK_HISTORY_QUESTION_CHARS),
      answer: (answer.trim() || '这轮没有可确认的结论。').slice(0, ASK_HISTORY_ANSWER_CHARS),
    };
  });
}
