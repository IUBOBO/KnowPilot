import { useId, useLayoutEffect, type FormEvent, type ReactNode, type RefObject } from 'react';
import { submitOnEnter } from './submit-on-enter.ts';
import { UiIcon } from '../../components/ui/controls.tsx';

interface AskComposerProps {
  question: string;
  questionInputRef: RefObject<HTMLTextAreaElement | null>;
  consent: boolean;
  loading: boolean;
  scopeReady?: boolean;
  isFollowUp: boolean;
  showSuggestions: boolean;
  suggestions: readonly string[];

  status?: ReactNode;
  onQuestionChange: (question: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onStop: () => void;
}

export function AskComposer({
  question, questionInputRef, consent, loading, scopeReady = true, isFollowUp, showSuggestions, suggestions, status,
  onQuestionChange, onSubmit, onStop,
}: AskComposerProps) {
  const hintId = useId();
  const ready = consent && scopeReady && !loading && question.trim() !== '';
  useLayoutEffect(() => {
    const input = questionInputRef.current;
    if (!input) return;
    input.style.height = '0px';
    input.style.height = `${Math.min(200, Math.max(isFollowUp ? 40 : 72, input.scrollHeight))}px`;
  }, [question, isFollowUp, questionInputRef]);
  return (
    <div className={'card research-question-composer'+(isFollowUp?' is-follow-up':'')}>
      <form className="ask-form" onSubmit={onSubmit}>
        <label className="field">
          <span className="composer-prompt">{isFollowUp ? '继续分析' : '你想查找或分析什么？'}</span>
          <textarea
            id="knowledge-question"
            maxLength={8000}
            ref={questionInputRef}
            rows={isFollowUp?1:3}
            value={question}
            aria-describedby={hintId}
            placeholder={isFollowUp ? '补充问题或要求，继续查找和分析…' : '输入问题，例如：比较这些方法的区别、适用条件和实验结果…'}
            onChange={(e) => onQuestionChange(e.target.value)}
            onKeyDown={event => submitOnEnter(event, ready)}
          />
        </label>
        <div className="ask-composer-actions">
        {/* 两个按钮必须有各自的 key，不能被 React 当成同一个节点来回改属性。
            原因不是样式，是一个真实的坑：
              「停止」是 type=button，点它会 abort；abort 让 loading 立刻变 false，
              React 于是在**这次点击的处理函数里**就把同一个节点改成了 type=submit。
              而浏览器的默认动作（提交表单）是在事件派发**之后**才执行的，
              它读到的已经是改过的 type —— 于是"点停止"会顺带把问题重问一遍：
              多一次云端调用、多一份数据出网、多一条记录，界面上却看不出来。
            给不同的 key，React 就会换一个新节点，被点击的那个节点始终是 type=button。 */}
        {loading ? (
          // 流式期间把它变成「停止」：一等等十几秒，用户得有个出路。
          // 点了之后服务端会收到断开、把这次运行记成 aborted 并立刻停止烧 token。
          <button key="stop" type="button" onClick={onStop}>
            停止
          </button>
        ) : (
          <button
            key="ask"
            type="submit"
            disabled={!ready}
            title={!consent?'请先确认云端授权':!scopeReady?'请先核对资料范围':undefined}
          >
            <span>{isFollowUp ? '继续分析' : '开始分析'}</span>
            <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none"><path d="M10 15V5m-4 4 4-4 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
        )}
        </div>
      </form>
      <div className="ask-composer-meta">
        <div className="ask-composer-status">{status}<span className="ask-keyboard-hint" id={hintId}>Enter 发送 · Shift + Enter 换行</span></div>

      </div>

      {/* 首屏的推荐问题：只在"还没问过任何东西"时出现。
          点一下**只填入输入框、不自动发送** —— 自动发送会让人在没看清问题、
          也没确认云端同意的情况下就把内容发出去。 */}
      {showSuggestions && suggestions.length > 0 && (
        <div className="suggest">
          <p className="suggest-title">试试这样问</p>
          <div className="suggest-list">
            {suggestions.map((q) => (
              <button
                key={q}
                type="button"
                className="suggest-chip"
                title={q}
                onClick={() => {
                  onQuestionChange(q);
                  questionInputRef.current?.focus();
                }}
              >
                <span>{q}</span><UiIcon name="right" size={14} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
