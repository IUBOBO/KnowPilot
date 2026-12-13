import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { HomeLibraryItem, HomeOverviewResponse, MaterialReviewItem } from '@knowpilot/shared';
import { apiGet, isAbort, toApiError, type ApiError } from '../api.ts';
import { useDocumentUploads } from '../components/DocumentUploads.tsx';
import { LedgerDeletionActivity } from '../components/LedgerDeletionActivity.tsx';
import { ErrorNotice } from '../components/ErrorNotice.tsx';
import { SkeletonLines } from '../components/Skeleton.tsx';
import { UiIcon } from '../components/ui/controls.tsx';
import { fmtDate } from '../format.ts';
import { NavGlyph } from '../nav-icons.tsx';
import { useAuth } from '../auth.tsx';
import { RecentConversations } from '../components/knowledge/ChatContext.tsx';
import {questionWatchLink} from '../search-links.ts';
import './home-page.css';

const longDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
const libraryStatus: Record<HomeLibraryItem['status'], string> = {
  ready: '可检索', processing: '处理中', failed: '处理失败', review: '待核对', withdrawn: '已撤回', unavailable: '暂不可检索',
};
const reviewLabels: Record<MaterialReviewItem['kind'], string> = {
  objection: '收到资料质疑', draft: '待确认入库', conflict: '待裁决冲突', parse: '待核对解析', watch: '你的问题有了新依据',
};
const PAGE_SIZE = 8;

function reviewLink(item: MaterialReviewItem) {
  const id = encodeURIComponent(item.id);
  switch (item.kind) {
    case 'watch': return questionWatchLink(item);
    case 'draft': return '/drafts?focus=' + id;
    case 'conflict': return '/drafts?tab=conflicts&focus=' + id;
    case 'parse': return '/library?parse=' + encodeURIComponent(item.sourceId);
    case 'objection': return '/library?read=' + encodeURIComponent(item.sourceId) + '&objection=' + id;
  }
}

function ReviewList({items}: {items: MaterialReviewItem[]}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  if (!items.length) return <p className="dashboard-empty"><UiIcon name="check" size={20}/>当前没有需要你处理的资料。</p>;
  return <>
    <ul className="dashboard-list">
      {items.slice(0, visible).map(item => <li key={item.kind + ':' + item.id}>
        <Link to={reviewLink(item)} className="dashboard-review">
          <span className="dashboard-doc-body">
            <span className="dashboard-review-meta">
              <span className={'dashboard-review-kind kind-' + item.kind}>{reviewLabels[item.kind]}</span>
              <time dateTime={item.createdAt}>{fmtDate(item.createdAt)}</time>
            </span>
            <strong>{item.title}</strong>
            {item.description && <span className="dashboard-review-description">{item.description}</span>}
          </span>
          <UiIcon name="right" size={15}/>
        </Link>
      </li>)}
    </ul>
    {items.length > visible && <button type="button" className="link-btn" onClick={() => setVisible(n => n + PAGE_SIZE)}>显示更多待办（剩余 {items.length - visible} 项）</button>}
  </>;
}

function RecentItem({ item }: { item: HomeLibraryItem }) {
  const id = encodeURIComponent(item.id);
  const path = item.target === 'source' ? '/library?read=' + id : '/library?view=tools&focus=' + id;
  return <li><Link className="dashboard-document" to={path}>
    <span className="dashboard-doc-icon"><NavGlyph name="docs" size={21}/></span>
    <span className="dashboard-doc-body">
      <strong>{item.title}</strong>
      <small>{item.ingestedAt && <><time dateTime={item.ingestedAt}>{fmtDate(item.ingestedAt)}</time><span aria-hidden="true"> · </span></>}
        <span className={'dashboard-doc-status status-' + item.status}>{libraryStatus[item.status]}</span>
      </small>
    </span>
    <UiIcon name="right" size={15}/>
  </Link></li>;
}

export function HomePage() {
  const { can, user } = useAuth();
  const { documentListRevision } = useDocumentUploads();
  const [data, setData] = useState<HomeOverviewResponse>();
  const [error, setError] = useState<ApiError>();
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  const [now, setNow] = useState(() => new Date());
  const today = fmtDate(now.toISOString());
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    let timer: number;
    async function refresh() {
      if (document.hidden || loading) return;
      loading = true;
      window.clearTimeout(timer);
      setNow(new Date());
      setError(undefined);
      let interval = 60_000;
      try {
        const result = await apiGet<HomeOverviewResponse>('/api/v1/me/overview?view=home', controller.signal, { cache: 'no-store' });
        if (!controller.signal.aborted) {
          setData(result);
          if (result.library?.recent.some(item => item.status === 'processing')) interval = 5_000;
        }
      } catch (reason) {
        if (!controller.signal.aborted && !isAbort(reason)) {
          setData(undefined);
          setError(toApiError(reason));
        }
      } finally {
        loading = false;
        if (!controller.signal.aborted && !document.hidden) timer = window.setTimeout(refresh, interval);
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [attempt, documentListRevision]);
  const library = data?.library;

  return <div className="dashboard">
    <header className="dashboard-heading">
      <div className="dashboard-intro"><time dateTime={today}>{longDate.format(now)}</time><h1>首页</h1></div>
      <div className="dashboard-heading-actions">
        {library && <Link className="dashboard-library-count" to="/library">
          <strong>{library.total.toLocaleString('zh-CN')}</strong><span>份可见资料</span>
        </Link>}
        <Link className="btn" to="/tasks"><UiIcon name="task" size={17}/>任务中心</Link>
        {can('chat.use') && <Link className="btn primary" to="/workbench"><NavGlyph name="search" size={17}/>知识检索</Link>}
      </div>
    </header>
    {error && <ErrorNotice error={error} onRetry={reload}/>}
    <div className="dashboard-grid">
      <section className="dashboard-card dashboard-agenda" aria-labelledby="today-heading">
        <div className="dashboard-section-heading">
          <div className="dashboard-calendar" aria-hidden="true"><span>{now.getMonth() + 1} 月</span><strong>{now.getDate()}</strong></div>
          <h2 id="today-heading">今天待办</h2>
          {Array.isArray(data?.reviewQueue) && <span className="dashboard-task-count">{data.reviewQueue.length} 项</span>}
        </div>
        {error ? <p className="dashboard-empty">暂时无法读取待办。</p> : !data ? <SkeletonLines rows={2}/> : Array.isArray(data.reviewQueue) ? <ReviewList items={data.reviewQueue}/> :
          <p className="dashboard-empty" role="status">资料待办暂时不可用。<button type="button" className="link-btn" onClick={reload}>重试</button></p>}
      </section>
      <section className="dashboard-card" aria-labelledby="recent-heading">
        <div className="dashboard-section-heading"><h2 id="recent-heading">最近消息</h2><Link className="dashboard-more" to="/library">查看资料库<UiIcon name="right" size={14}/></Link></div>
        <h3 className="dashboard-message-heading">最近入库</h3>
        {error ? <p className="dashboard-empty">暂时无法读取入库记录。</p> : !data ? <SkeletonLines rows={3}/> : !library ? <p className="dashboard-empty">当前账号没有资料库访问权限。</p> :
          library.recent.length === 0 ? <p className="dashboard-empty">资料库暂无入库记录。</p> :
          <ul className="dashboard-list">{library.recent.map(item => <RecentItem key={item.id} item={item}/>)}</ul>}
        {can('ledger.deletions.read') && <LedgerDeletionActivity canRestore={can('ledger.delete.all')}/>}
      </section>
    </div>
    {can('chat.use') && <RecentConversations key={user?.id}
      firstSource={library?.recent.find(item => item.target === 'source' && item.status === 'ready')}/>}
  </div>;
}
