import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ChatHistoryGroup, HomeLibraryItem } from '@knowpilot/shared';
import { apiGet, isAbort } from '../../api.ts';
import { fmtDaysAgo } from '../../format.ts';
import { documentQuestion } from '../../search-links.ts';
import { historyUrl } from '../../pages/ask/history-data.ts';
import { UiIcon } from '../ui/controls.tsx';
import { SkeletonLines } from '../Skeleton.tsx';

function conversationLink(group: ChatHistoryGroup) {
  if (group.kind === 'quick' && group.latestId.startsWith('quick:')) {
    return '/workbench?turn=' + encodeURIComponent(group.latestId.slice('quick:'.length));
  }
  return '/workbench?mode=history&history=' + encodeURIComponent(group.latestId);
}

export function RecentConversations({ firstSource }: {firstSource?: HomeLibraryItem | undefined}) {
  const [items, setItems] = useState<ChatHistoryGroup[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    apiGet<{items: ChatHistoryGroup[]}>(historyUrl(3, 0, null), controller.signal, { cache: 'no-store' })
      .then(data => { if (!controller.signal.aborted) setItems(data.items); })
      .catch(reason => { if (!controller.signal.aborted && !isAbort(reason)) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);
  const sample = firstSource && documentQuestion(firstSource.title);
  return <section className="dashboard-card dashboard-conversations" aria-labelledby="recent-conversation-heading">
    <div className="dashboard-section-heading">
      <h2 id="recent-conversation-heading">最近对话</h2>
      {!!items?.length && <Link className="dashboard-more" to="/workbench?mode=history">查看历史<UiIcon name="right" size={14}/></Link>}
    </div>
    {failed ? <p className="dashboard-empty" role="status">暂时无法读取最近对话。
      <button type="button" className="link-btn" onClick={() => setAttempt(n => n + 1)}>重试</button></p> :
      !items ? <SkeletonLines rows={1}/> :
      items.length > 0 ? <ul className="dashboard-threads">
        {items.map(group => <li key={group.id}>
          <Link className="dashboard-thread" to={conversationLink(group)}>
            <span className="dashboard-thread-title">{group.title}</span>
            <span className="dashboard-thread-meta">
              {group.count} 轮对话<span aria-hidden="true"> · </span><time dateTime={group.latestAt}>{fmtDaysAgo(group.latestAt)}</time>
              <UiIcon name="right" size={14}/>
            </span>
          </Link>
        </li>)}
      </ul> : <div className="dashboard-conversation-empty"><p className="dashboard-empty">还没有知识对话。</p>
        {sample && <Link className="dashboard-suggested-question" to={sample.href}>{sample.question}<UiIcon name="right" size={14}/></Link>}
      </div>}
  </section>;
}
