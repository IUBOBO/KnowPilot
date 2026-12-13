import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AskRecord, HomeLibraryItem, HomeLibrarySummary, HomeOverviewResponse, MePendingSummary } from '@knowpilot/shared';
import { apiGet, isAbort, toApiError, type ApiError } from '../api.ts';
import { EmptyState } from '../components/EmptyState.tsx';
import { PageTitle } from '../components/PageTitle.tsx';
import { ErrorNotice } from '../components/ErrorNotice.tsx';
import { SkeletonList } from '../components/Skeleton.tsx';
import { SystemHealth } from '../components/SystemHealth.tsx';
import { useAuth } from '../auth.tsx';
import { useDocumentUploads } from '../components/DocumentUploads.tsx';
import { Button } from '../components/ui/controls.tsx';
import { DOCUMENT_FILE_ACCEPT } from '../document-parsing.ts';
import { fmtDateTime, fmtDuration } from '../format.ts';

const DocumentsPage = lazy(() => import('./DocumentsPage.tsx').then(m => ({ default: m.DocumentsPage })));

export function HomePage() {
  return (
    <>
      <header className="kp-page-heading"><div>
        <PageTitle icon="home">工作概览</PageTitle>
        <p>查看待办、最近问答和知识库收录情况。</p>
      </div></header>

      <MyOverview />
      <SystemHealth />
    </>
  );
}

type OverviewState =
  | { kind: 'loading' }
  | { kind: 'ok'; data: HomeOverviewResponse }
  | { kind: 'error'; error: ApiError };

function MyOverview() {
  const [state, setState] = useState<OverviewState>({ kind: 'loading' });

  const [attempt, setAttempt] = useState(0);
  const { documentListRevision } = useDocumentUploads();

  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = await apiGet<HomeOverviewResponse>('/api/v1/me/overview?view=home', ac.signal);
        if (ac.signal.aborted) return;
        setState({ kind: 'ok', data });
        if (data.library?.recent.some(item => item.status === 'processing')) timer = setTimeout(load, 5000);
      } catch (err) {
        if (!isAbort(err) && !ac.signal.aborted) setState({ kind: 'error', error: toApiError(err) });
      }
    }
    void load();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [attempt, documentListRevision]);

  if (state.kind === 'loading') {
    // 骨架照着**最终页面的样子**搭：三张卡，标题照常显示，只把数据区换成骨架。
    // 标题来自常量、不来自接口，加载期间显示它不但不撒谎，还能让整页高度
    // 一次到位 —— 内容到达时只有数据区在换，页面不会往下撑一截。
    return (
      <div className="home-overview">
        <div className="card home-workbench">
          <h2>待我处理</h2>
          <SkeletonList rows={3} />
        </div>
        <div className="card home-recent-asks">
          <h2>最近问答</h2>
          <SkeletonList rows={3} />
        </div>
        <div className="card home-knowledge">
          <h2>知识库</h2>
          <SkeletonList rows={3} />
        </div>
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div className="card">
        <ErrorNotice error={state.error} onRetry={() => setAttempt(n => n + 1)} />
      </div>
    );
  }

  const { askRecords, pending, library } = state.data;

  return (
    <div className="home-overview">
      <WorkbenchCard pending={pending} />
      <RecentAsksCard records={askRecords} />
      <KnowledgeCard library={library} />
    </div>
  );
}

function WorkbenchCard({ pending }: { pending: MePendingSummary }) {
  const items = [
    {
      key: 'overdue',
      label: '超期投稿',
      hint: '超过各自阈值、还没处理的稿件',
      count: pending.overdueSubmissions,
      unit: '篇',
      to: '/submissions?filter=overdue',
    },
    {
      key: 'knowledge',
      label: '待确认的知识草案',
      hint: '你提交、还没确认入库的条目',
      count: pending.proposedKnowledge,
      unit: '条',
      to: '/knowledge',
    },
    {
      key: 'upload',
      label: '未完成的上传',
      hint: '还没传完的数据集文件',
      count: pending.unfinishedUploads,
      unit: '个',
      to: '/datasets/upload',
    },
  ] as const;

  // 只有"三项都拿得到且都是 0"才能说"今天没有需要处理的事"。
  // 有拿不到的那一项时继续列行、写「无权查看」——"没有事"与"不许看"不能混成一句。
  const allClear = items.every((item) => item.count === 0);

  return (
    <div className="card home-workbench">
      <h2>待我处理</h2>
      {allClear ? (
        <EmptyState icon="home" illustration="all-clear">
          今天没有需要处理的事。新的超期、草案与未完成上传会出现在这里。
        </EmptyState>
      ) : (
        <ul className="workbench-list">
          {items.map((item) => {
            const main = (
              <span className="workbench-main">
                <span className="workbench-label">{item.label}</span>
                <span className="workbench-hint">{item.hint}</span>
              </span>
            );
            const tail =
              item.count === null ? (
                <span className="workbench-none">无权查看</span>
              ) : item.count === 0 ? (
                <span className="workbench-none">0 {item.unit}</span>
              ) : (
                <span className="workbench-count">
                  {item.count}
                  <span className="unit">{item.unit}</span>
                </span>
              );
            return (
              <li key={item.key}>
                {item.count !== null && item.count > 0 ? (
                  <Link className="workbench-item" data-kind={item.key} to={item.to}>
                    {main}
                    {tail}
                  </Link>
                ) : (
                  <div className="workbench-item">
                    {main}
                    {tail}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RecentAsksCard({ records }: { records: readonly AskRecord[] }) {
  return (
    <div className="card home-recent-asks">
      <h2>
        最近问答
        <span className="card-actions">
          <Link className="link-btn" to="/asks">问答记录</Link>
        </span>
      </h2>
      {records.length === 0 ? (
        <EmptyState
          icon="ask"
          action={<Link className="link-btn" to="/ask">去提第一个问题</Link>}
        >
          你还没有提过问题。在「知识问答」里就着库里的材料问一句，
          回答会带着引用与出处。
        </EmptyState>
      ) : (
        <ul className="sub-list">
          {records.map((r) => (
            <li key={r.runId} className="sub-item">
              <AskLine record={r} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const statusLabels: Record<HomeLibraryItem['status'], string> = {
  ready: '可提问', processing: '处理中', failed: '处理失败',
  review: '待核对', withdrawn: '已撤回', unavailable: '暂不可提问',
};

function KnowledgeCard({ library }: { library: HomeLibrarySummary | null }) {
  const { can } = useAuth();
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const canImport = library !== null && can('material.upload');
  const empty = library?.recent.length === 0;
  const importButton = canImport ? (
    <Button variant={empty ? 'primary' : 'secondary'} size="small"
      onClick={() => picker.current?.click()}>
      {empty ? '导入第一份资料' : '导入资料'}
    </Button>
  ) : null;

  return (
    <section className="card home-knowledge" aria-labelledby="home-library-heading">
      <header className="home-library-header">
        <h2 id="home-library-heading">知识库</h2>
        {library !== null && !empty && (
          <span className="card-actions">
            <Link className="link-btn" to={library.collection === 'documents' || library.total === 0 ? '/library?view=tools' : '/library'}>查看全部</Link>
          </span>
        )}
      </header>
      {library === null ? (
        <p className="dim">当前账号没有查看知识库的权限。</p>
      ) : empty ? (
        <EmptyState icon="docs" action={importButton}>知识库还没有资料</EmptyState>
      ) : (
        <>
          {library.total > 0 && <p className="home-library-total">已收录 <strong>{library.total.toLocaleString('zh-CN')}</strong> 份资料</p>}
          <h3 className="home-sub">最近资料</h3>
          <ul className="home-library-list">
            {library.recent.map(item => {
              const id = encodeURIComponent(item.id);
              const url = item.target === 'source' ? '/library?read=' + id : '/library?view=tools&focus=' + id;
              return (
                <li key={item.id}>
                  <Link className="home-library-title" to={url}>{item.title}</Link>
                  {item.status === 'failed' ? (
                    <details className="home-library-failure">
                      <summary aria-label={item.title + '，处理失败，查看原因'}>处理失败 · 查看原因</summary>
                      <p>{item.failureReason || '未记录具体原因。'}</p>
                    </details>
                  ) : (
                    <span className="home-library-status" data-status={item.status}>{statusLabels[item.status]}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {importButton}
        </>
      )}
      {canImport && (
        <input ref={picker} type="file" hidden multiple accept={DOCUMENT_FILE_ACCEPT} onChange={event => {
          const selected = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (selected.length) setFiles(selected);
        }} />
      )}
      {canImport && files.length > 0 && (
        <Suspense fallback={<p role="status">正在打开导入窗口…</p>}>
          <DocumentsPage embedded uploadOnly initialFiles={files} onUploadClose={() => setFiles([])} />
        </Suspense>
      )}
    </section>
  );
}

function AskLine({ record }: { record: AskRecord }) {
  return (
    <>
      <p className="sub-meta" style={{ margin: '0 0 4px' }}>
        {fmtDateTime(record.askedAt)} · {record.deliveryStatus === 'partial' ? '需核对 · ' : ''}引用 {record.citationCount} 条 · 耗时{' '}
        {fmtDuration(record.durationMs)}
      </p>
      <span className="sub-title">{record.question}</span>
    </>
  );
}
