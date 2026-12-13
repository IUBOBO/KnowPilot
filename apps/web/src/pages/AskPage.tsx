import {ChatHistorySidebar, CurrentAnalysisHistory} from './ask/ChatHistorySidebar.tsx';
import {SourceReader, type ReaderSelection} from '../components/knowledge/SourceReader.tsx';
import { apiPost } from '../api.ts';
import { ResearchSession } from './ask/ResearchSession.tsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {SubmissionChangeCard} from './submissions/SubmissionChangeCard.tsx';
import { Link,useLocation,useSearchParams } from 'react-router-dom';
import {
  ASK_HISTORY_LIMIT, ASK_HISTORY_QUESTION_CHARS, ASK_HISTORY_ANSWER_CHARS, asksForSubmissionChange, isPersonalHistoryQuestion, routeTask, type SubmissionChangePreview,
  stripAnswerEvidenceMarkers,
  type AskHistoryTurn,
  type AskRecordSource,
  type AskResponse,
  type AskStreamEvent,
  type AskProcessV1,
  type Citation,
  type DocumentSummary,
  type ListDocumentsResponse,
  type Material,
  type OpenEvidence,
  type ResearchNote,
} from '@knowpilot/shared';
import { ApiError, apiGet, apiPostSse, isAbort, toApiError } from '../api.ts';
import { ConsentBar } from '../components/ConsentBar.tsx';
import { ErrorNotice } from '../components/ErrorNotice.tsx';
import { EvidenceViewer, useEvidenceViewer } from '../components/evidence/EvidenceViewer.tsx';
import { answerEvidenceSources, type EvidenceReaderSources } from '../components/evidence/evidence-reader.ts';
import { NavGlyph } from '../nav-icons.tsx';
import { useAuth } from '../auth.tsx';
import { selectedWorkspace } from '../workspace-selection.ts';
import { historyForAsk, readAskSession, writeAskSession, type AskActivity, type AskTabTurn } from '../ask-session.ts';
import { AnswerBody } from './ask/AnswerMarkdown.tsx';
import { AnswerSources, sourceHref } from './ask/AnswerSources.tsx';
import { groupCitationSources } from './ask/citation-sources.ts';
import { AskAnswer } from './ask/AskAnswer.tsx';
import { AskComposer } from './ask/AskConversation.tsx';
import { activityLabel, appendProcess, QueryDetails, ResearchProgress, type AskProcessProps, type TimelineStep } from './ask/AskProcess.tsx';
import { AskWorkspace } from './ask/AskWorkspace.tsx';
import {SourceDocumentList} from './ask/SourceDocumentList.tsx';
import {QuestionFollowups} from '../components/knowledge/QuestionFollowups.tsx';
import { ResearchNotesPanel,type ResearchRecordRequest } from './ask/ResearchNotesPanel.tsx';
import type {NoteDraft} from './ask/AskNoteActions.tsx';
import { searchContextLink, useAskDocumentScope } from './ask/useAskDocumentScope.ts';
import { historyDetail,loadAnalysisContext } from './ask/history-data.ts';
import { analysisContextIds,rememberAnalysisContext,readAnalysisThread,rememberAnalysisThread,readTopicThread,rememberTopicThread } from '../ask-session.ts';
import './ask/ask.css';

/**
 * 勾选确认的记住位置。
 *
 * 带版本号（`.v1`）：这段话的语义将来若要改（比如出网范围变了），
 * 旧版本记下的"已同意"就不能再算数了。改文案时把版本号加一，
 * 所有人会重新看到勾选框 —— 否则改完文案，用户那边还是"早就勾过了"。
 */
const CONSENT_KEY = 'knowpilot.ask.consent.v3';
const NO_DRAFT_CITATIONS: ReadonlyMap<string, Citation> = new Map();

/**
 * 知识问答页。
 *
 * 【为什么这是阶段 2 的核心界面】
 *   阶段 1 的检索要求用户自己想到关键词；这一页让用户直接问问题，
 *   系统自己去查。代价是答案由模型组织，所以**回答里的每一句都必须能点回原文**
 *   —— 引用卡片和正文里的 [E1] 链接就是这条承诺的落点。
 *   实验室的答案（学位要求、查重率、投稿流程）答错是要出事的，
 *   用户必须能自己翻开原文核对。
 */
export interface AskPageSlots {
  renderAnswerBlocks?: (props: { response: AskResponse; onOpenEvidence: OpenEvidence }) => ReactNode;
  renderProcess?: (props: AskProcessProps) => ReactNode;
  renderEvidenceReader?: (props: { citations: readonly Citation[] }) => ReactNode;
}

export function AskPage({ active, scope, onActivity, slots,embedded=false }: {
  active: boolean;
  scope: string;
  onActivity: (activity: AskActivity) => void;
  slots?: AskPageSlots;
  embedded?:boolean;
}) {
  const { user } = useAuth();
  // Keep the active private execution partition scoped to its authenticated account and workspace.
  const topicStorageKey = 'knowpilot.research-session.v1:'+(selectedWorkspace()??'default')+':'+(user?.id??scope);
  const [storedTopicId, setTopicId] = useState<string | null>(() => {try{return sessionStorage.getItem(topicStorageKey);}catch{return null;}});
  const [reviewSources, setReviewSources] = useState<EvidenceReaderSources>([]);
  const [topicHistoryHost,setTopicHistoryHost]=useState<HTMLDivElement|null>(null);
  const [topicRefresh, setTopicRefresh] = useState(0);
  const [pendingResearch, setPendingResearch] = useState<{id:string;status:string;revision:number;started_at?:string}|null>(null);
  const restoreGuard=useRef(0);
  const requestForRetry=useRef<{signature:string;requestId:string;thread:string}|null>(null);
  const [loadedPartition,setLoadedPartition]=useState<string|null>(null);
  const applyTopic = useCallback((id:string|null) => {
    restoreGuard.current++;
    setTopicId(id);
    setLoadedPartition(null);
    setPendingResearch(null);
    setResult(null);
    setCurrentQuestion('');
    setError(null);
    lastRequest.current=null;
    try {
      if(id)sessionStorage.setItem(topicStorageKey,id);
      else sessionStorage.removeItem(topicStorageKey);
    } catch {/* Selection still works without browser storage. */}
  }, [topicStorageKey]);
  const forgetSession=useCallback(()=>{
    applyTopic(null);
    setError(toApiError(new Error('该会话已不可访问。')));
  },[applyTopic]);
  const [clearTopicLink,setClearTopicLink]=useState(false);
  const selectTopic = useCallback((id:string|null)=>{
    applyTopic(id);
    setClearTopicLink(true);
  },[applyTopic]);
  const showResearchResult = useCallback((response:AskResponse) => {setResult(response);setCurrentQuestion(response.question);setLoading(false);onActivity('answered');}, [onActivity]);
  const redactResearchResult=useCallback((id:string)=>setResult(prev=>prev?.runId===id?null:prev),[]);
  const receiveResearchPending = useCallback((run:{id:string;question:string;status:string;revision:number}|null) => {
    setPendingResearch(run);
    if(!run)onActivity('idle');
    else{
      setCurrentQuestion(run.question);
      onActivity(run.status==='running'||run.status==='admitted'?'running':'idle');
    }
  }, [onActivity]);
  const [routeParams,setRouteParams]=useSearchParams();
  const location=useLocation();
  const workspace=selectedWorkspace()??'default';
  const linkedRun=routeParams.get('run')||routeParams.get('runId')||null;
  const parentQuickTurn=routeParams.get('fromTurn');
  const linkedTopic=linkedRun?null:routeParams.get('topic')||null;
  const topicLink=active&&(linkedRun||linkedTopic)?JSON.stringify([topicStorageKey,linkedRun,linkedTopic]):null;
  const [settledLink,setSettledLink]=useState<string|null>(null);
  const [linkRetry,setLinkRetry]=useState(0);
  const restoringTopic=topicLink!==null&&topicLink!==settledLink;
  const topicId=restoringTopic?null:storedTopicId;
  const topicLinkUnavailable=topicLink!==null&&!topicId;
  const [topicCursors,setTopicCursors]=useState<Record<string,string>>({});
  const topicHistoryThread=topicId?(topicCursors[topicId]??readTopicThread(scope,workspace,topicId)):'legacy';
  const partitionKey=topicId?topicId+':'+topicHistoryThread:null;
  const partitionReady=!topicId||(loadedPartition===partitionKey&&!pendingResearch);
  const markPartitionLoaded=useCallback(()=>setLoadedPartition(partitionKey),[partitionKey]);
  const setTopicCursor=useCallback((topic:string,thread:string)=>{
    rememberTopicThread(scope,workspace,topic,thread);
    setTopicCursors(prev=>prev[topic]===thread?prev:{...prev,[topic]:thread});
  },[scope,workspace]);

  useLayoutEffect(()=>{
    if(!topicLink){setSettledLink(null);return;}
    setSettledLink(null);
    applyTopic(null);
    abortRef.current?.abort();
    abortRef.current=null;
    setLoading(false);setDraftText('');setSteps([]);setProcess(undefined);setProgress(null);setStopped(false);
    const ctrl=new AbortController(),generation=restoreGuard.current;
    const current=()=>!ctrl.signal.aborted&&generation===restoreGuard.current;
    async function restore(){
      try {
        if(linkedRun){
          const detail=await apiGet<{response:AskResponse|null;topicId:string;threadId?:string}>(
            '/api/v2/chat/history/'+encodeURIComponent('research:'+linkedRun),ctrl.signal);
          if(!current())return;
          setTopicCursor(detail.topicId,detail.threadId??'legacy');
          applyTopic(detail.topicId);
          if(detail.response)showResearchResult(detail.response);
        } else if(linkedTopic){
          const topic=await apiGet<{id:string;title:string}>('/api/v1/research-topics/'+encodeURIComponent(linkedTopic),ctrl.signal,{cache:'no-store'});
          if(!current())return;
          applyTopic(topic.id);
        }
        setSettledLink(topicLink);
      } catch(e){
        if(!current()||isAbort(e))return;
        setError(toApiError(e));
        setSettledLink(topicLink);
      }
    }
    void restore();
    return ()=>ctrl.abort();
  },[topicLink,linkedRun,linkedTopic,applyTopic,setTopicCursor,showResearchResult,linkRetry]);

  useEffect(()=>{
    if(!clearTopicLink)return;
    setClearTopicLink(false);
    if(!linkedTopic&&!linkedRun)return;
    const next=new URLSearchParams(routeParams);
    next.delete('topic');next.delete('run');next.delete('runId');
    setRouteParams(next,{replace:true,state:location.state});
  },[clearTopicLink,linkedTopic,linkedRun,routeParams,setRouteParams,location.state]);

  const [turns, setTurns] = useState(() => readAskSession(scope));
  const [allowFullDocumentRead,setAllowFullDocumentRead]=useState(false);
  const [consent, setConsent] = useState(() => localStorage.getItem(CONSENT_KEY) === '1');
  const [question, setQuestion] = useState('');
  const [changePreview,setChangePreview]=useState<{question:string;data:SubmissionChangePreview}>();
  const previewRequest=useRef<AbortController|null>(null);
  useEffect(()=>()=>previewRequest.current?.abort(),[]);
  const documentSelection = useAskDocumentScope(active, scope, user?.id, setQuestion);
  const researchThread = documentSelection.origin?.researchThread;
  const [analysisCursors,setAnalysisCursors]=useState<Record<string,string>>({});
  const cursorKey=JSON.stringify([scope,workspace,researchThread??'']);
  const analysisThreadId=useMemo(()=>analysisCursors[cursorKey]??readAnalysisThread(scope,workspace,researchThread),[scope,workspace,researchThread,analysisCursors,cursorKey]);
  function setAnalysisCursor(id:string){
    rememberAnalysisThread(scope,workspace,researchThread,id);setAnalysisCursors(prev=>({...prev,[cursorKey]:id}));
  }
  const relevantTurns = useMemo(() => turns.filter((turn) => turn.searchContext?.researchThread === researchThread
    && (!turn.analysisThreadId||turn.analysisThreadId===analysisThreadId)), [turns, researchThread,analysisThreadId]);
  const restoredTurn = relevantTurns.at(-1);
  const [currentQuestion, setCurrentQuestion] = useState(() => restoredTurn?.question ?? '');
  const [result, setResult] = useState<AskResponse | null>(() => restoredTurn?.response ?? null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [stopped, setStopped] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const lastRequest = useRef<{ question: string; context: readonly AskHistoryTurn[] } | null>(
    restoredTurn === undefined ? null : { question: restoredTurn.question, context: historyForAsk(relevantTurns.slice(0, -1)) },
  );
  /** 证据池累计条数。用来说明"它真的在干活"，也是检索慢时唯一的变化 */
  const [evidenceTotal, setEvidenceTotal] = useState(0);
  /** 本次运行已经发生的步骤（O9 步骤时间线）。随流式事件追加，不清空重排。 */
  const [steps, setSteps] = useState<TimelineStep[]>([]);
  const [process, setProcess] = useState<AskProcessV1>();
  /** 本次提问的起始时刻（performance.now），用于把事件换算成相对偏移 */
  const runStartedAtRef = useRef(0);
  const [terminalElapsed, setTerminalElapsed] = useState<number>();
  const freezeTimer = () => setTerminalElapsed(Math.max(0, performance.now()-runStartedAtRef.current));
  /**
   * 本次运行是否已经收到终态。
   *
   * 终态事件到达与流结束之间可能有延迟，流结束时据此保留答复状态。
   */
  const runEndedRef = useRef(false);
  /** 来源抽屉（O9）。点回答底部的「来源」打开，Esc / 遮罩 / 关闭按钮都能关。 */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [panelKind, setPanelKind] = useState<'history'|'sources'|'notes'|'followups'>('history');
  const [sourceSelection, setSourceSelection] = useState<ReaderSelection|null>(null);
  const [historyEvidence, setHistoryEvidence] = useState<{sources:EvidenceReaderSources; index:number; key:number}|null>(null);
  const priorPanel = useRef<typeof panelKind>('history');
  const historyTrigger = useRef<HTMLElement|null>(null);
  const panelTriggerRef = useRef<HTMLButtonElement|null>(null);
  const [recordRequest,setRecordRequest]=useState<ResearchRecordRequest|null>(null);
  const [,setRecordAvailable]=useState(false);
  const recordContextKey='knowpilot.research-record.v1:'+encodeURIComponent(selectedWorkspace()??'default')+':'+encodeURIComponent(user?.id??scope)+':'+encodeURIComponent(topicId??researchThread??'temporary');

  /** 抽屉关闭后焦点回这里 —— 不依赖"打开时谁碰巧有焦点"。 */
  const sourceButtonRef = useRef<HTMLButtonElement>(null);
  const sourcesTabRef = useRef<HTMLButtonElement>(null);
  /** 本次提问的原文；终态事件到达时用它追加一轮历史。`null` = 续跑，不追加。 */
  const questionRef = useRef<string | null>(null);
  const branchTurns=useRef<readonly AskTabTurn[]|null>(null);
  const searchContextRef = useRef(restoredTurn?.searchContext);
  const abortRef = useRef<AbortController | null>(null);
  /** 推荐问题点一下要落回输入框，所以输入框自己留一个 ref。 */
  const questionInputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{
    if(!active)return;
    const focus=()=>{setDrawerOpen(false);requestAnimationFrame(()=>questionInputRef.current?.focus());};
    window.addEventListener('knowpilot:focus-question',focus);
    window.knowpilotDesktop?.questionReady?.();
    return ()=>window.removeEventListener('knowpilot:focus-question',focus);
  },[active]);
  const currentQuestionRef = useRef<HTMLHeadingElement>(null);
  const previousThread = useRef(researchThread);
  useEffect(()=>{
    if(!active||topicId||topicLink||routeParams.get('new')||routeParams.get('q'))return;
    const ids=new Set(analysisContextIds(analysisThreadId));
    if(!ids.size||relevantTurns.some(turn=>turn.analysisThreadId===analysisThreadId))return;
    const ctrl=new AbortController(),generation=restoreGuard.current;
    void loadAnalysisContext(analysisThreadId,ASK_HISTORY_LIMIT,ctrl.signal).then(saved=>{
      if(ctrl.signal.aborted||abortRef.current||restoreGuard.current!==generation)return;
      const restored=saved.filter(t=>ids.has(t.response.runId)).map(t=>({...t,...(documentSelection.origin?{searchContext:documentSelection.origin}:{})}));
      if(!restored.length)return;
      const latest=restored.at(-1)!;
      setTurns(previous=>[...previous.filter(t=>t.analysisThreadId!==analysisThreadId),...restored].slice(-ASK_HISTORY_LIMIT));
      setResult(latest.response);setCurrentQuestion(latest.question);
      lastRequest.current={question:latest.question,context:historyForAsk(restored.slice(0,-1))};onActivity('answered');
    }).catch(e=>{if(!isAbort(e)&&!ctrl.signal.aborted)setError(toApiError(e));});
    return()=>ctrl.abort();
  },[active,scope,topicId,topicLink,analysisThreadId]);

  useEffect(()=>{
    const draft=location.state?.historyDraft??location.state?.topicMemoryDraft;
    const incoming=routeParams.get('q')??(draft?.ownerId===user?.id&&draft?.workspace===selectedWorkspace()&&typeof draft?.question==='string'?draft.question:null);
    if(!active||!incoming)return;
    setQuestion(incoming.slice(0,2000));
    if(!loading){setCurrentQuestion('');setResult(null);}
    if(routeParams.get('from')==='library')documentSelection.clear();
    const next=new URLSearchParams(routeParams);
    next.delete('q');next.delete('from');
    const state={...location.state};
    delete state.historyDraft;delete state.topicMemoryDraft;
    setRouteParams(next,{replace:true,state});
  },[active,location.key,user?.id]);

  useEffect(()=>{
    if(!active||!routeParams.get('new'))return;
    previewRequest.current?.abort();setChangePreview(undefined);
    documentSelection.clear();
    restoreGuard.current++;
    applyTopic(null);setPendingResearch(null);
    setAnalysisCursor(crypto.randomUUID());
    abortRef.current?.abort();abortRef.current=null;
    setCurrentQuestion('');setResult(null);setQuestion('');setDraftText('');setLoading(false);setStopped(false);setProgress(null);setSteps([]);setProcess(undefined);setError(null);setDrawerOpen(false);
    setTurns(previous=>previous.filter(turn=>turn.searchContext?.researchThread!==researchThread));
    lastRequest.current=null;questionRef.current=null;onActivity('idle');
    const next=new URLSearchParams(routeParams);next.delete('new');next.delete('topic');next.delete('run');next.delete('runId');setRouteParams(next,{replace:true});
  },[active,routeParams.get('new')]);

  useEffect(() => {
    if (previousThread.current === researchThread) return;
    previousThread.current = researchThread;
    if (abortRef.current !== null) {
      abortRef.current.abort();
      abortRef.current = null;
      onActivity('idle');
    }
    questionRef.current = null;
    const turn = relevantTurns.at(-1);
    searchContextRef.current = turn?.searchContext;
    lastRequest.current = turn === undefined ? null : {
      question: turn.question, context: historyForAsk(relevantTurns.slice(0, -1)),
    };
    setCurrentQuestion(turn?.question ?? '');
    setResult(turn?.response ?? null);
    setLoading(false);
    setDraftText('');
    setProgress(null);
    setEvidenceTotal(0);
    setError(null);
    setStopped(false);
    setSteps([]);
    setProcess(undefined);
    setDrawerOpen(false);
  }, [researchThread, relevantTurns, onActivity]);

  useEffect(() => {
    writeAskSession(scope,turns);
    const ids=turns.filter(t=>t.analysisThreadId===analysisThreadId).map(t=>t.response.runId);
    if(ids.length)rememberAnalysisContext(analysisThreadId,ids);
  }, [scope, turns,analysisThreadId]);
  useEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);
  useEffect(() => {
    if (!active) setDrawerOpen(false);
  }, [active]);

  /**
   * 推荐问题（O15）：最近入库文档 → 模板化问题，**不调模型**。
   *
   * 取不到就留空、不显示这一块 —— 它是进入问答的引子，不是主功能；
   * 为它弹一条错误提示只会让人在还没提问前先看到一次故障。
   */
  const [suggestions, setSuggestions] = useState<readonly string[]>([]);
  useEffect(() => {
    const ac = new AbortController();
    apiGet<ListDocumentsResponse>('/api/v1/documents?limit=8', ac.signal)
      .then((res) => setSuggestions(buildSuggestions(res.items)))
      .catch((err: unknown) => {
        if (isAbort(err)) return;
        setSuggestions(generalQuestions);
      });
    return () => ac.abort();
  }, []);

  /** 问答与续跑共用同一套事件渲染：两条链路的 SSE 事件形状完全一致。 */
  const handleStreamEvent = useCallback((event: AskStreamEvent) => {
    switch (event.type) {
      case 'status':
        if (event.state !== 'end') setProgress(activityLabel(event));
        if (event.process?.version === 1 && event.process.step !== undefined && event.process.counts !== undefined) {
          const observation = event.process;
          setProcess((previous) => appendProcess(previous, observation));
          return;
        }
        setSteps((prev) => {
          if (event.state === 'end' && event.stepId !== undefined) {
            return prev.map((step) => step.stepId === event.stepId
              ? { ...step, ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }) }
              : step);
          }
          return [...prev, {
            label: activityLabel(event),
            ...(event.stepId === undefined ? {} : { stepId: event.stepId }),
            atMs: event.atMs ?? performance.now() - runStartedAtRef.current,
            added: 0,
          }];
        });
        return;
      case 'evidence':
        // total 是累计值，直接覆盖。自己 += 的话，一旦漏收一帧
        // （比如某个 status 帧之后），数字就永久偏了。
        setEvidenceTotal(event.total);
        // 证据事件紧跟在某次查询工具结束之后 —— 归到最近一步，
        // 而不是新起一步（它没有自己的"开始"时刻）。
        setSteps((prev) => {
          if (prev.length === 0) return prev;
          const next = prev.slice();
          const last = next[next.length - 1];
          if (last !== undefined) {
            next[next.length - 1] = {
              ...last,
              added: last.added + event.added,
            };
          }
          return next;
        });
        return;
      case 'draft_delta':
        setDraftText((previous) => previous + event.text);
        setProgress('正在生成回答');
        return;
      case 'draft_reset':
        setDraftText('');
        return;
      // 三种终态共用一套渲染；具体怎么提示由 `response.delivery.status` 决定。
      case 'verified_final':
      case 'partial':
      case 'interrupted': {
        runEndedRef.current = true;
        setDraftText('');
        setResult(event.response);
        const asked = questionRef.current;
        questionRef.current = null;
        if (event.type !== 'interrupted') {
          const response = event.response;
          const branch=branchTurns.current;branchTurns.current=null;
          const resumedQuestion = lastRequest.current?.question;
          setTurns((previous) => {
            const taskId = response.delivery.taskId;
            const existing = asked === null && taskId !== undefined
              ? previous.find((turn) => turn.response.delivery.taskId === taskId)
              : undefined;
            if (existing !== undefined) {
              return previous.map((turn) => turn === existing ? { ...turn, response } : turn);
            }
            const original = asked ?? resumedQuestion;
            if (original === undefined) return previous;
            const searchContext = searchContextRef.current;
            const base=branch?[...previous.filter(t=>t.analysisThreadId!==analysisThreadId),...branch]:previous;
            return [...base, { question: original, response,analysisThreadId,
              ...(searchContext === undefined ? {} : { searchContext }) }].slice(-ASK_HISTORY_LIMIT);
          });
        }
        onActivity(event.type === 'interrupted' ? 'failed' : 'answered');
        return;
      }
      case 'failed':
        freezeTimer();
        // 服务端已经把原因推过来了，与走普通接口时是同一个错误体，
        // 因此这里可以直接造一个 ApiError 交给 ErrorNotice 渲染。
        runEndedRef.current = true;
        setDraftText('');
        setError(new ApiError(event.error));
        onActivity('failed');
        return;
    }
  }, [onActivity,analysisThreadId]);

  const ask = useCallback(
    async (text: string, previousContext?: readonly AskHistoryTurn[]) => {
      if (!documentSelection.ready||topicLinkUnavailable||!partitionReady) return;
      restoreGuard.current++;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      setCurrentQuestion(text);
      setLoading(true);
      setTerminalElapsed(undefined);
      onActivity('running');
      setError(null);
      setResult(null);
      setDraftText('');
      setStopped(false);
      setProgress(null);
      setEvidenceTotal(0);
      setSteps([]);
      setProcess(undefined);
      setDrawerOpen(false);
      runStartedAtRef.current = performance.now();
      runEndedRef.current = false;

      const selectedIndex=relevantTurns.findIndex(turn=>turn.response.runId===result?.runId);
      const selectedTurns=selectedIndex>=0?relevantTurns.slice(0,selectedIndex+1)
        :result?[{question:result.question,response:result,analysisThreadId}]:relevantTurns;
      branchTurns.current=!topicId&&result&&selectedIndex!==relevantTurns.length-1?selectedTurns:null;
      const context = [...(previousContext ?? historyForAsk(selectedTurns))].slice(-ASK_HISTORY_LIMIT);
      if(!context.length && parentQuickTurn){
        try {
          const parent=await historyDetail('quick:'+parentQuickTurn,ac.signal);
          if(abortRef.current!==ac)return;
          if(parent.status!=='completed'||!parent.answer||parent.answer.diagnostics.includes('source_changed'))throw new Error('原提问的依据暂时无法核对。可新建会话重新研究。');
          context.push({question:parent.question.slice(0,ASK_HISTORY_QUESTION_CHARS),
            answer:parent.answer.text.slice(0,ASK_HISTORY_ANSWER_CHARS)});
        }catch(reason){
          if(!isAbort(reason)&&abortRef.current===ac){setError(toApiError(reason));setLoading(false);abortRef.current=null;setQuestion(text);onActivity('failed');}
          return;
        }
      }
      lastRequest.current = { question: text, context };
      questionRef.current = text;
      searchContextRef.current = documentSelection.origin;

      const newDurableSession=!topicId&&!context.length&&!analysisContextIds(analysisThreadId).length&&
        (routeTask(text)==='multi_source'||/逐[份篇项条]|分步|可续跑/u.test(text));
      if (topicId || newDurableSession) {
        const signature=JSON.stringify([scope,workspace,topicId,topicHistoryThread,analysisThreadId,text,documentSelection.documentScope,allowFullDocumentRead]);
        if(requestForRetry.current?.signature!==signature){
          const thread=topicId?(topicHistoryThread==='legacy'?crypto.randomUUID():topicHistoryThread):analysisThreadId;
          requestForRetry.current={signature,thread,requestId:crypto.randomUUID()};
        }
        const {requestId,thread}=requestForRetry.current;
        const endpoint=topicId?'/api/v1/research-topics/'+encodeURIComponent(topicId)+'/ask'
          :'/api/v1/research-sessions/'+encodeURIComponent(thread)+'/ask';
        try {
          const submitted=await apiPost<{id:string;topicId:string;status:string}>(endpoint,{
            question:text,knowledgeProtocolVersion:3,consentVersion:3,allowFullDocumentRead,consentConfirmed:true,
            clientRequestId:requestId,historyThread:thread,
            ...(documentSelection.documentScope?{documentScope:documentSelection.documentScope}:{}),
          },ac.signal);
          if(abortRef.current!==ac)return;
          requestForRetry.current=null;
          const partition=submitted.topicId??topicId;
          if(!partition)throw new Error('研究会话未能建立。');
          if(!topicId){applyTopic(partition);setCurrentQuestion(text);}
          setTopicCursor(partition,thread);
          setPendingResearch({id:submitted.id,status:submitted.status,revision:1});
          if(linkedRun)setClearTopicLink(true);
          setTopicRefresh(value=>value+1);
        } catch (err) {
          if(!isAbort(err)&&abortRef.current===ac){freezeTimer();setQuestion(text);setError(toApiError(err));onActivity('failed');}
        } finally {
          if(abortRef.current===ac){setLoading(false);abortRef.current=null;questionRef.current=null;}
        }
        return;
      }

      try {
        await apiPostSse(
          '/api/v1/ask/stream',
          {
            question: text,knowledgeProtocolVersion:3,consentVersion:3,allowFullDocumentRead,
            consentConfirmed: true,
            ...(documentSelection.documentScope === undefined ? {} : { documentScope: documentSelection.documentScope }),
            ...(context.length > 0 ? { history: context } : {}),
          },
          (event) => {
            if (abortRef.current === ac) handleStreamEvent(event);
          },
          ac.signal,analysisThreadId,
        );
      } catch (err) {
        // 用户点「停止」不算错误：他要的就是停。报错会在界面上留下一句
        // 他无法理解的失败提示，而他刚刚做的恰恰是一件完全正常的事。
        if (isAbort(err) || abortRef.current !== ac) return;
        freezeTimer();
        runEndedRef.current = true;
        setError(toApiError(err));
        onActivity('failed');
      } finally {
        if (abortRef.current !== ac) return;
        abortRef.current = null;
        setLoading(false);
        setDraftText('');
        setProgress(null);
        if (!runEndedRef.current) onActivity('idle');
        // 中止/报错不会来终态事件；把这次的问题标记清掉，避免误导下一次运行。
        questionRef.current = null;
      }
    },
    [result?.runId,parentQuickTurn,topicId,topicHistoryThread,topicLinkUnavailable,partitionReady,scope,workspace,linkedRun,applyTopic,setTopicCursor,documentSelection.ready, documentSelection.documentScope, documentSelection.origin, handleStreamEvent, onActivity, relevantTurns,analysisThreadId,allowFullDocumentRead],
  );

  /**
   * 继续一次被中断的调查（S7/X1b）。
   *
   * 不再提交问题文本：问题与已完成的步骤都在服务端检查点里，页面刷新后
   * 仍能续跑。必须由用户显式点击 —— 断线不等于"我愿意再花一次钱"。
   */
  const resume = useCallback(
    async (taskId: string) => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      setLoading(true);
      onActivity('running');
      setError(null);
      setResult(null);
      setDraftText('');
      setStopped(false);
      setProgress(null);
      setEvidenceTotal(0);
      setSteps([]);
      setProcess(undefined);
      setDrawerOpen(false);
      runStartedAtRef.current = performance.now();
      runEndedRef.current = false;

      // 续跑不是新的一轮：终态到达时不得往对话历史里再追加一条。
      questionRef.current = null;

      try {
        await apiPostSse(
          `/api/v1/agent-tasks/${encodeURIComponent(taskId)}/resume`,
          {},
          (event) => {
            if (abortRef.current === ac) handleStreamEvent(event);
          },
          ac.signal,
        );
      } catch (err) {
        if (isAbort(err) || abortRef.current !== ac) return;
        runEndedRef.current = true;
        freezeTimer();
        setError(toApiError(err));
        onActivity('failed');
      } finally {
        if (abortRef.current !== ac) return;
        abortRef.current = null;
        setLoading(false);
        setDraftText('');
        setProgress(null);
        if (!runEndedRef.current) onActivity('idle');
      }
    },
    [handleStreamEvent, onActivity],
  );

  function stopRun() {
    freezeTimer();
    abortRef.current?.abort();
    setStopped(true);
    setDraftText('');
    setLoading(false);
    onActivity('idle');
  }

  async function previewChange(text:string){
    previewRequest.current?.abort();
    const ctrl=new AbortController();
    previewRequest.current=ctrl;
    setError(null);setChangePreview(undefined);
    try{
      const preview=await apiPost<SubmissionChangePreview>('/api/v2/chat/submission-change-preview',{query:text},ctrl.signal);
      if(!ctrl.signal.aborted)setChangePreview({question:text,data:preview});
    }catch(e){if(!ctrl.signal.aborted)setError(toApiError(e));}
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || loading) return;
    if(isPersonalHistoryQuestion(text)){
      const next=new URLSearchParams(routeParams);next.set('mode','history');next.delete('history');
      setRouteParams(next,{state:{...location.state,historyQuery:text}});
      switchPanel('history');setQuestion('');return;
    }
    if(asksForSubmissionChange(text)){void previewChange(text);return;}
    if (!consent || !documentSelection.ready || topicLinkUnavailable || !partitionReady) return;
    previewRequest.current?.abort();setChangePreview(undefined);
    setQuestion('');
    void ask(text);
  }

  function onConsentChange(checked: boolean) {
    setConsent(checked);
    // 只记"同意"，不记"取消"。取消勾选时清掉记录，下次进来仍需重新确认 ——
    // 记住了"他拒绝过"没有任何用处，而那会让下次的默认状态变得难以解释。
    if (checked) localStorage.setItem(CONSENT_KEY, '1');
    else localStorage.removeItem(CONSENT_KEY);
  }

  const closeReader = () => {
    setPanelKind('history');
    setDrawerOpen(false);
    requestAnimationFrame(() => panelTriggerRef.current?.focus({preventScroll:true}));
  };

  function retryLastRequest() {
    const request = lastRequest.current;
    if (consent && documentSelection.ready && request !== null &&
      searchContextRef.current?.researchThread === researchThread) {
      void ask(request.question, request.context);
    }
  }

  function clearHistory() {
    restoreGuard.current++;rememberAnalysisContext(analysisThreadId,[]);
    setTurns((previous) => previous.filter((turn) => turn.searchContext?.researchThread !== researchThread));
  }

  async function continueAnalysisHistory(thread:string,historyId?:string,runId?:string){
    if(loading||pendingResearch?.status==='running'||pendingResearch?.status==='admitted')return;
    const generation=++restoreGuard.current;
    let restored=await loadAnalysisContext(thread,ASK_HISTORY_LIMIT);
    if(historyId&&runId){
      const index=restored.findIndex(turn=>turn.response.runId===runId);
      if(index>=0)restored=restored.slice(0,index+1);
      else{
        const selected=await historyDetail(historyId);
        if(selected.threadId!==thread||!selected.response)throw new Error('这轮提问暂时无法继续。');
        restored=[{question:selected.question,response:selected.response,analysisThreadId:thread}];
      }
    }
    if(abortRef.current||generation!==restoreGuard.current)return;
    const scoped=restored.map(turn=>({...turn,...(documentSelection.origin?{searchContext:documentSelection.origin}:{})}));
    selectTopic(null);
    setAnalysisCursor(thread);
    setTurns(scoped);setQuestion('');setError(null);setStopped(false);setProcess(undefined);setSteps([]);
    const latest=scoped.at(-1);
    setResult(latest?.response??null);setCurrentQuestion(latest?.question??'');
    lastRequest.current=latest?{question:latest.question,context:historyForAsk(scoped.slice(0,-1))}:null;
    onActivity(latest?'answered':'idle');
  }

  function showTurn(turn: AskTabTurn) {
    setResult(turn.response);
    setCurrentQuestion(turn.question);
    setSteps([]);
    setProcess(undefined);
    setError(null);
    setStopped(false);
    setDrawerOpen(false);
    const match = relevantTurns.findIndex(item=>item.response.runId===turn.response.runId);
    searchContextRef.current = relevantTurns[match]?.searchContext??turn.searchContext;
    lastRequest.current = match < 0 ? null : { question: turn.question, context: historyForAsk(relevantTurns.slice(0, match)) };
    currentQuestionRef.current?.focus({ preventScroll: true });
    currentQuestionRef.current?.scrollIntoView({ block: 'center' });
  }

  const latestTurn = relevantTurns.at(-1);
  const visibleTurn = turns.find((turn) => turn.response.runId === result?.runId);
  const resultOrigin = visibleTurn === undefined ? searchContextRef.current : visibleTurn.searchContext;
  const answerSearch = resultOrigin ?? { query: result?.followUpRewrite?.rewritten ?? currentQuestion };
  const isFollowUp = relevantTurns.length > 0;
  const resumedDocuments = result?.documentScope?.documents;
  const currentDocuments = documentSelection.documentScope?.documents;
  const canResumeInScope = documentSelection.ready &&
    resultOrigin?.researchThread === researchThread &&
    (resumedDocuments === undefined
    ? currentDocuments === undefined
    : resumedDocuments.length === currentDocuments?.length &&
      resumedDocuments.every((doc) => currentDocuments.some((item) => item.id === doc.id && item.version === doc.version)));

  const byId = new Map<string, Citation>(
    (result?.answer.citations ?? []).map((c) => [c.id, c]),
  );
  const sources = result?.answer.citations ?? [];
  const sourceGroups = useMemo(() => groupCitationSources(result?.answer.citations ?? []), [result?.answer.citations]);
  const catalog = useMemo(
    () => !active ? [] : [...reviewSources, ...(result === null ? [] : answerEvidenceSources(result.runId, result.answer.citations, sourceHref))],
    [active, result, reviewSources],
  );
  const evidence = useEvidenceViewer(catalog, JSON.stringify([active, scope, result?.runId, topicId]));
  const hasDocument = !!(evidence.reader || sourceSelection || historyEvidence);
  const visiblePanelKind = hasDocument ? 'sources' : panelKind;
  const clearDocument = () => {
    evidence.reader?.onClose();
    setSourceSelection(null);
    setHistoryEvidence(null);
  };
  const openEvidence: OpenEvidence = request => {
    if (!evidence.onOpenEvidence(request)) return false;
    priorPanel.current = panelKind;
    setSourceSelection(null);
    setHistoryEvidence(null);
    setDrawerOpen(true);
    return true;
  };
  function switchPanel(kind: typeof panelKind) {
    clearDocument();
    setPanelKind(kind);
    setDrawerOpen(true);
  }
  function closeDocument() {
    const citationLink = evidence.reader?.trigger.current;
    clearDocument();
    setPanelKind(priorPanel.current);
    if(priorPanel.current==='history')requestAnimationFrame(()=>historyTrigger.current?.focus({preventScroll:true}));
    if(priorPanel.current==='sources')requestAnimationFrame(()=>(
      citationLink?.isConnected ? citationLink : sourcesTabRef.current
    )?.focus({preventScroll:true}));
  }
  function openHistorySource(selection: ReaderSelection) {
    clearDocument();
    priorPanel.current = 'history';
    historyTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSourceSelection({...(selection.reference?.kind==='document'?{view:'original' as const}:{}),...selection});
    setDrawerOpen(true);
  }
  function openHistoryCitation(response: AskResponse, citation: Citation) {
    clearDocument();
    priorPanel.current = 'history';
    historyTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const items = answerEvidenceSources(response.runId, response.answer.citations, sourceHref);
    const index = items.findIndex(item=>item.request.citation?.citationId===citation.id);
    if(index>=0)setHistoryEvidence({sources:items,index,key:performance.now()});
    setDrawerOpen(true);
  }
  const historicalReader = historyEvidence && historyEvidence.sources[historyEvidence.index] ? {
    key:historyEvidence.key, sources:historyEvidence.sources, source:historyEvidence.sources[historyEvidence.index]!,
    trigger:historyTrigger, onClose:closeDocument,
    onSelect:(index:number)=>setHistoryEvidence(old=>old && old.sources[index]?{...old,index,key:performance.now()}:old),
  } : null;
  function openSources() {
    panelTriggerRef.current=sourceButtonRef.current;
    switchPanel('sources');
    requestAnimationFrame(() => sourcesTabRef.current?.focus());
  }
  function showSavedNote(note:ResearchNote) {
    panelTriggerRef.current=document.activeElement instanceof HTMLButtonElement?document.activeElement:null;
    setRecordRequest({id:crypto.randomUUID(),contextKey:recordContextKey,kind:'saved',note});
    switchPanel('notes');
  }
  function appendToRecord(draft:NoteDraft){
    panelTriggerRef.current=document.activeElement instanceof HTMLButtonElement?document.activeElement:null;
    setRecordRequest({id:crypto.randomUUID(),contextKey:recordContextKey,kind:'append',draft,title:result?.question??'研究记录'});
    switchPanel('notes');
  }
  const requestedHistory = routeParams.get('history');
  const allHistory = routeParams.get('mode') === 'history';
  const showFollowups=routeParams.get('mode')==='followups'||routeParams.has('memory');
  const openedWatch=routeParams.get('watch');
  useEffect(()=>{
    if(active && (requestedHistory || allHistory))switchPanel('history');
  },[active,requestedHistory,allHistory]);
  useEffect(()=>{
    setSourceSelection(null);
    setHistoryEvidence(null);
    setPanelKind('history');
  }, [scope,topicId,analysisThreadId]);
  useEffect(()=>{
    if(active&&showFollowups)switchPanel('followups');
  },[active,showFollowups,scope,topicId,analysisThreadId]);
  const consentControl=<ConsentBar compact checked={consent} onCheckedChange={onConsentChange}
    pending="问题与相关上下文将发送至 DeepSeek（云端）" granted="DeepSeek · 云端已授权">
    <p style={{margin:0}}>你的问题、检索命中的资料及其摘录，以及补齐的所属父段、定义、条件与例外会发送至 <b>DeepSeek</b> 处理，即离开实验室内部网络。<br/>若问题涉及<b>投稿中的稿件</b>，请注意期刊的保密要求；已发表论文与公开制度无此风险。</p>
    <label style={{display:'flex',gap:8,marginTop:12}}><input type="checkbox" checked={allowFullDocumentRead} disabled={loading} onChange={e=>setAllowFullDocumentRead(e.target.checked)}/>允许本轮研究按需连续阅读所定位文档的整篇解析文本，并将读到的内容发送至模型。默认仅处理相关段落及必要上下文。</label>
  </ConsentBar>;
  // 只有服务端明确说"可续跑"时才给按钮：任务可能已过期、已被别的请求接管、
  // 或本次是正常结束 —— 这些都由 resumeAvailable 表达，前端不自行推断。
  const resumeTaskId =
    result?.delivery.resumeAvailable === true ? result.delivery.taskId : undefined;

  const processProps: AskProcessProps = result === null
    ? { steps, process, elapsedMs:stopped || error ? terminalElapsed : undefined, runningSince: active && loading && !error && !stopped ? runStartedAtRef.current : undefined,
        endState: stopped ? 'cancelled' : error === null ? undefined : 'failed' }
    : { steps, process: result.process, elapsedMs: result.answer.durationMs, retrievalMs: result.answer.retrievalDurationMs, warnings: result.answer.warnings,
        showUnavailable: true };

  const topicRunning = pendingResearch?.status==='admitted' || pendingResearch?.status==='running';
  const busy = loading || topicRunning;
  const started = Date.parse(pendingResearch?.started_at ?? '');
  const topicClock = Number.isFinite(started) ? started - performance.timeOrigin : runStartedAtRef.current || undefined;
  function openLegacyDocument(source:AskRecordSource,runId:string){
    if(source.type!=='document'||!source.documentId)return false;
    clearDocument();priorPanel.current='history';
    historyTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    setHistoryEvidence({sources:[{title:source.title,request:{version:1,locator:{kind:'document',documentId:source.documentId,chunkId:source.id,sourceVersion:source.sourceVersion??''},
      ...(source.citationId?{citation:{runId,citationId:source.citationId}}:{})}}],index:0,key:performance.now()});
    setDrawerOpen(true);return true;
  }
  const historyActions = {onOpenSource:openHistorySource, onOpenCitation:openHistoryCitation,onOpenLegacy:openLegacyDocument};
  const sidebar = <>
    <nav className="research-side-tabs" aria-label="侧栏内容">
      <button type="button" aria-pressed={visiblePanelKind==='history'} onClick={()=>switchPanel('history')}>历史记录</button>
      <button type="button" ref={sourcesTabRef} aria-pressed={visiblePanelKind==='sources'} onClick={()=>switchPanel('sources')}>源文档</button>
      <button type="button" aria-pressed={visiblePanelKind==='followups'} onClick={()=>switchPanel('followups')}>我的跟进</button>
      {(visiblePanelKind==='notes')&&<button type="button" className="side-return" onClick={closeReader}>返回历史</button>}
    </nav>
    <div className="research-side-body" hidden={visiblePanelKind!=='history'}>
      {active && <ChatHistorySidebar current={topicLinkUnavailable ? <p role="status">{restoringTopic?'正在读取会话…':'此研究链接暂不可用。'}</p> : topicId ? <div ref={setTopicHistoryHost}/> :
        <CurrentAnalysisHistory threadId={analysisThreadId} turns={relevantTurns} selectedRunId={result?.runId}
          refresh={String(loading)+':'+(result?.runId??'')} busy={busy} onSelect={showTurn} onClear={clearHistory} {...historyActions}/>}
        initialRange={allHistory?'all':'current'} initialId={requestedHistory==='current'?null:requestedHistory}
        initialQuery={location.state?.historyQuery??routeParams.get('historyQuery')??''} onContinue={continueAnalysisHistory} busy={busy} {...historyActions}/>}
    </div>
    {openedWatch&&visiblePanelKind==='history'&&requestedHistory?.startsWith('analysis:')&&
      <QuestionFollowups key={requestedHistory} turnId={requestedHistory.slice('analysis:'.length)} openId={openedWatch} onOpenSource={openHistorySource}/>}
    {visiblePanelKind==='followups'&&active&&<div className="research-side-body"><QuestionFollowups onOpenSource={selection=>{
      clearDocument();priorPanel.current='followups';setSourceSelection(selection);
    }}/></div>}
    {visiblePanelKind==='sources' && <div className="research-side-body">
      {hasDocument && <button type="button" className="source-reading-back" onClick={closeDocument}>← 返回{priorPanel.current==='history'?'历史记录':priorPanel.current==='followups'?'我的跟进':priorPanel.current==='notes'?'研究记录':'资料列表'}</button>}
      {historicalReader || evidence.reader ? <EvidenceViewer inline reader={historicalReader ?? evidence.reader}/> :
        sourceSelection && <SourceReader docked embedded selection={sourceSelection} onOpen={setSourceSelection} onClose={closeDocument}/>}
      {sources.length > 0 ? panelKind==='sources' && <div hidden={hasDocument}>{slots?.renderEvidenceReader?.({citations:sources}) ??
          <AnswerSources key={result?.runId} groups={sourceGroups} {...(result?{citationOpen:{runId:result.runId,onOpenEvidence:openEvidence}}:{})}/>}</div> :
        !hasDocument && <SourceDocumentList onOpen={selection=>{priorPanel.current='sources';setSourceSelection(selection);}}/>}
    </div>}
    {visiblePanelKind==='notes' && user && <div className="research-side-body"><h2>研究记录</h2>
      <ResearchNotesPanel key={recordContextKey} contextKey={recordContextKey} ownerId={user.id} request={recordRequest} onAvailable={setRecordAvailable}/></div>}
  </>;
  return (
    <AskWorkspace sidebar={sidebar} mobileSide={drawerOpen} onMobileChange={setDrawerOpen}>
      {!embedded&&<div className="page-head">
        <div className="page-head-main">
          <div className="page-title"><span className="page-title-icon"><NavGlyph name="ask" size={32} /></span>{embedded?<h2>深入分析</h2>:<h1>智能问答</h1>}</div>
          <p className="lead">检索资料、研究成果或投稿进展。</p>
        </div>
      </div>}

      {topicId&&<ResearchSession key={topicId+':'+topicHistoryThread} active={active} selected={topicId}
        {...(linkedRun?{focusedRunId:linkedRun}:{})}
        historyHost={topicHistoryHost} historyThread={topicHistoryThread} historyActions={historyActions}
        onHistorySelected={()=>setDrawerOpen(false)} onUnavailable={forgetSession} onLoaded={markPartitionLoaded}
        onResult={showResearchResult} onRedacted={redactResearchResult} onPending={receiveResearchPending} refresh={topicRefresh} consent={consent}/>}
      <div className="research-composer-area">
       {documentSelection.kind !== 'all' && <details className="research-scope-options" open={!documentSelection.ready}><summary>资料范围 · 已选 {documentSelection.selectedIds.length} 份</summary><section className="card ask-scope" aria-label="问答资料范围">
        <h2>仅检索所选资料</h2>
        {documentSelection.pending&&<p role="status">正在核对资料范围…</p>}
        {!documentSelection.pending&&!documentSelection.ready&&<p role="alert">选定资料不可用或版本已变化。请移除失效资料、重新选择，或主动改为全库检索。</p>}
        {documentSelection.selectedIds.length>0&&<ul>{documentSelection.selectedIds.map((id,index)=>{const title=documentSelection.items.get(id)?.title??`资料 ${index+1}`;return <li key={id}><span>{title}</span>{' '}<button type="button" disabled={loading} onClick={()=>documentSelection.remove(id)} aria-label={`移除${title}`}>移除</button></li>;})}</ul>}
        <Link {...searchContextLink(documentSelection.origin??{query:''},user?.id)}>返回检索选资料</Link>{' '}<button type="button" disabled={loading} onClick={documentSelection.clear}>改为全库检索</button>
       </section></details>}
       {!consent&&consentControl}
       <AskComposer question={question} questionInputRef={questionInputRef} consent={consent||isPersonalHistoryQuestion(question)||asksForSubmissionChange(question)} loading={loading}
        scopeReady={documentSelection.ready&&!topicLinkUnavailable&&partitionReady}
        isFollowUp={currentQuestion!==''||isFollowUp} showSuggestions={result===null&&relevantTurns.length===0&&!loading}

        status={consent?consentControl:null}
        suggestions={suggestions} onQuestionChange={setQuestion} onSubmit={onSubmit} onStop={stopRun}/>
      </div>
      <div className="research-content" role="region" aria-label="研究回答" tabIndex={0}>
      {changePreview && <SubmissionChangeCard key={changePreview.question} preview={changePreview.data} reload={()=>void previewChange(changePreview.question)} onDismiss={()=>setChangePreview(undefined)}/>}
      {currentQuestion !== '' && (
        <div className="ask-current-head">
          <h2 ref={currentQuestionRef} tabIndex={-1}>{currentQuestion}</h2>
          {result !== null && latestTurn !== undefined && turns.some((turn) => turn.response.runId === result.runId) &&
            result.runId !== latestTurn.response.runId && (
              <button type="button" className="link-btn" onClick={() => showTurn(latestTurn)}>返回最新问答</button>
            )}
        </div>
      )}
      {loading && result === null && error === null && !stopped && (
        <div className="card ask-live" aria-label="回答进度">
          <div className="ask-live-head">
            <span className="ask-live-dot" aria-hidden="true" />
            <span role="status">{progress ?? '正在开始查询'}</span>
          </div>
          {process === undefined && evidenceTotal > 0 && <p className="ask-live-meta">已找到 {evidenceTotal} 条资料线索</p>}
          <ResearchProgress process={process}/>
          {slots?.renderProcess === undefined ? <QueryDetails {...processProps} /> : slots.renderProcess(processProps)}
          {draftText.trim() !== '' && (
            <section className="ask-live-draft" aria-label="回答草稿">
              <p className="ask-draft-label">回答草稿，内容可能更新</p>
              <AnswerBody text={stripAnswerEvidenceMarkers(draftText)} byId={NO_DRAFT_CITATIONS} />
            </section>
          )}
        </div>
      )}
      {topicRunning && !loading && !result && <QueryDetails steps={[]} runningSince={active?topicClock:undefined}/>}
      {stopped && <p className="ask-answer-note" role="status">已停止本次查询。</p>}

      {error !== null && <ErrorNotice error={error} onRetry={topicLinkUnavailable?()=>setLinkRetry(attempt=>attempt+1):retryLastRequest} />}
      {result === null && (stopped || error !== null) &&
        (slots?.renderProcess === undefined ? <QueryDetails {...processProps} /> : slots.renderProcess(processProps))}

      {result !== null && (
        <>
          {slots?.renderProcess?.(processProps) ?? <QueryDetails {...processProps}/>}
          <AskAnswer
            result={result}
            onOpenEvidence={openEvidence} onReviewSources={setReviewSources}
            onNoteSaved={showSavedNote}
            onAppendToRecord={appendToRecord}
            byId={byId}
            consent={consent}
            reviewActive={active}
            sourceCount={sourceGroups.size}
            sourceButtonRef={sourceButtonRef}
            onOpenSources={openSources}
            onRetry={retryLastRequest}
            documentSearchLink={(id) => searchContextLink(answerSearch, user?.id, id)}
            blocks={slots?.renderAnswerBlocks?.({ response: result, onOpenEvidence: openEvidence })}

          />

          {active&&<QuestionFollowups key={result.runId} runId={result.runId} openId={linkedRun===result.runId?openedWatch:null} onOpenSource={openHistorySource}/>}
          {resumeTaskId !== undefined && !canResumeInScope && (
            <p className="ask-answer-note">原任务的检索范围与当前不同。请切回原范围，或用当前范围重新提问。</p>
          )}
          {resumeTaskId !== undefined && canResumeInScope && (
            <div className="ask-resume-line">
              <span>本次检索尚未完成</span>
              <button type="button" onClick={() => void resume(resumeTaskId)}>继续检索</button>
            </div>
          )}



        </>
      )}


      </div>
    </AskWorkspace>
  );
}

const generalQuestions = [
  '现有资料中，哪些研究方法适合相互比较？',
  '实验室有哪些常用制度，分别适用于什么情况？',
];

const questionTemplates: Record<Material, (title: string) => string> = {
  paper: title => title + '采用了哪些研究方法，实验结果如何？',
  template: title => title + '需要填写哪些信息？',
  experience: title => title + '总结了哪些经验，适用于什么情况？',
  knowledge: title => title + '涉及哪些核心概念，它们之间有什么联系？',
  sop: title => title + '规定了哪些操作步骤和注意事项？',
  rule: title => title + '有哪些要求，适用于哪些人？',
};

function buildSuggestions(docs: readonly DocumentSummary[]): string[] {
  const specific = new Set<string>();
  // Prefer named papers, protocols and policies over automatically titled pasted notes.
  for (const doc of docs.toSorted((a,b)=>Number(a.material==='knowledge')-Number(b.material==='knowledge'))) {
    if (!doc.chunkCount) continue;
    const candidates = doc.material === 'knowledge' && doc.title !== doc.fileName
      ? [] : [doc.title, doc.fileName ?? ''];
    const title = candidates.map(value => value.trim().replace(/\.(pdf|docx?|pptx?|md|txt)$/iu,'').trim())
      .find(value => value.length > 1 && value.length <= 160 && !/[\r\n…]|\.{3}|[。！？]|^「|」$|》期刊中/u.test(value));
    if (!title) continue;
    const name = title.startsWith('《') && title.endsWith('》') ? title : '《' + title + '》';
    specific.add(questionTemplates[doc.material](name));
    if (specific.size >= 2) break;
  }
  return [...specific, ...generalQuestions];
}
