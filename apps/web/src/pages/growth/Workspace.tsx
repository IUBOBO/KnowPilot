import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { canManageGrowthArchive, type GrowthPerson, type GrowthRecordView } from '@knowpilot/shared';
import { NavIcon } from '../../nav-icons.tsx';
import { useAuth } from '../../auth.tsx';
import { apiPost } from '../../api.ts';
import { Modal } from '../../components/Modal.tsx';
import { PageTitle } from '../../components/PageTitle.tsx';
import { ImportDialog } from './ImportDialog.tsx';
import { History } from './History.tsx';
import { Conditions } from './Conditions.tsx';
import { Advice } from './Advice.tsx';
import { base, Card, day, Notice, PersonPicker, personUrl, SourceLink, useAction, useRead } from './common.tsx';
import './growth.css';
const LegacyProfile = lazy(() => import('../ResearchGrowthPage.tsx'));
const LegacyAdvice = lazy(() => import('../ResearchAdvicePage.tsx'));
export default function Workspace({ advice = false }: { advice?: boolean }) {
  const [q] = useSearchParams();
  if (q.has('group') || q.has('legacy'))
    return (
      <Suspense fallback={<p>正在读取历史资料…</p>}>{advice ? <LegacyAdvice /> : <LegacyProfile />}</Suspense>
    );
  return <GrowthPage advice={advice} />;
}
function GrowthPage({ advice }: { advice: boolean }) {
  const { user } = useAuth();
  const [q, set] = useSearchParams(),
    read = useRead<GrowthPerson[]>(base + '/people'),
    [importing, openImport] = useState(false),
    [notice, setNotice] = useState(''),
    [rev, refresh] = useState(0);
  const people = read.data ?? [],
    visible = people.filter((p) => p.access !== 'recorder'),
    options = visible.length ? visible : people;
  const selected = q.has('person')
    ? options.find((p) => p.id === q.get('person'))
    : (options.find((p) => p.access === 'self') ?? options[0]);
  const title = advice ? '科研优化建议' : '个人成长档案';
  return (
    <section className="gr-workspace">
      <header className="page-head">
        <PageTitle icon={advice ? 'experience' : 'docs'}>{title}</PageTitle>
        {!advice && people.length > 0 && (
          <button className="btn-primary gr-import-action" disabled={!selected} onClick={() => openImport(true)}>
            <NavIcon name="upload" />
            导入组会意见
          </button>
        )}
      </header>
      <Notice message={read.error} retry={read.reload} />
      {!read.data && !read.error && <p role="status">正在读取学生名单…</p>}
      {!!options.length && (
        <PersonPicker
          people={options}
          value={selected?.id ?? ''}
          onChange={(id) => {
            set({ person: id });
            setNotice('');
          }}
        />
      )}
      {read.data && !selected && (
        <p>
          {options.length
            ? '当前学生档案不可访问，请重新选择。'
            : user?.role === 'admin'
              ? '暂无学生档案。请先在「人员主档」登记学生。'
              : '暂无可访问档案。请核对人员主档的账号绑定及现有指导关系。'}
        </p>
      )}
      {notice && (
        <p role="status" className="gr-ok">
          {notice}
        </p>
      )}
      {selected &&
        selected.access !== 'recorder' &&
        (advice ? (
          <Advice key={selected.id} person={selected} />
        ) : (
          <Profile key={selected.id} person={selected} revision={rev} refresh={() => refresh((n) => n + 1)} />
        ))}
      {selected?.access === 'recorder' && <p>你可以代为录入已指定学生的组会意见。</p>}
      {importing && selected && (
        <ImportDialog
          people={people}
          person={selected}
          close={() => openImport(false)}
          done={(n) => {
            openImport(false);
            setNotice('已归档，涉及 ' + n + ' 名学生。');
            refresh((v) => v + 1);
          }}
        />
      )}
    </section>
  );
}
function Profile({
  person,
  revision,
  refresh,
}: {
  person: GrowthPerson;
  revision: number;
  refresh: () => void;
}) {
  const [q, set] = useSearchParams(),
    read = useRead<GrowthRecordView>(personUrl(person.id), revision),
    v = read.data;
  const [delegating, setDelegating] = useState(false);
  const tab = q.get('entry') ? 'history' : (q.get('tab') ?? 'overview');
  function go(next: string, entry?: string) {
    const p = new URLSearchParams({ person: person.id, tab: next });
    if (entry) p.set('entry', entry);
    set(p);
  }
  return (
    <>
      <nav aria-label="档案视图" className="tabs">
        {[
          ['overview', '档案概览'],
          ['history', '变化记录'],
          ['conditions', '成果与毕业条件'],
        ].map(([k, label]) => (
          <button key={k} className={tab === k ? 'tab active' : 'tab'} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k!)}>
            {label}
          </button>
        ))}
      </nav>
      <Notice message={read.error} retry={read.reload} />
      {!v && !read.error && <p role="status">正在读取档案…</p>}
      {v &&
        (tab === 'conditions' ? (
          <Conditions view={v} refresh={refresh} />
        ) : tab === 'history' ? (
          <History
            view={v}
            entryId={q.get('entry')}
            revision={Number(q.get('rev')) || undefined}
            show={(id) => go('history', id)}
            refresh={refresh}
          />
        ) : (
          <Overview view={v} go={go} />
        ))}
      {v && (
        <div className="gr-tools">
          {v.past.length > 0 && (
            <button className="link-btn" onClick={() => go('history')}>
              查看既有组会记录（{v.past.length}）
            </button>
          )}
          {canManageGrowthArchive(person) && (
            <button className="link-btn" onClick={() => setDelegating(true)}>
              指定代记人
            </button>
          )}
        </div>
      )}
      {delegating && <Recorders person={person} close={() => setDelegating(false)} />}
    </>
  );
}
function Overview({ view, go }: { view: GrowthRecordView; go: (tab: string, id?: string) => void }) {
  const [patentStatus, setPatentStatus] = useState<string | null>(null);
  const latest = view.entries.find((e) => !e.versions[0]!.withdrawn),
    v = latest?.versions[0],
    c = view.conditions;
  const shownPatents = c.works.filter(work => work.kind === '专利' && work.status === patentStatus);
  const historical = view.past.find(
    (e) => e.kind === 'feedback' && (!latest || e.at.slice(0, 10) > latest.date),
  );
  return (
    <div className="gr-overview">
      <Card
        title={
          (historical ? day(historical.at) + ' ' : latest ? day(latest.date) + ' ' : '') + '最新导师意见'
        }
        icon="history"
      >
        {historical ? (
          <div className="gr-quote">
            <b>{historical.title}</b>
            <p>{historical.detail}</p>
            {historical.href && <SourceLink href={historical.href}>查看原始反馈</SourceLink>}
          </div>
        ) : v ? (
          <blockquote className="gr-quote">
            <p>{v.quote}</p>
            <footer>
              —— {v.by}
              {v.source === '导师亲录' || v.source === '导师确认' ? '' : ' · ' + v.source}
            </footer>
          </blockquote>
        ) : (
          <p>尚无组会意见，可从右上角导入。</p>
        )}
      </Card>
      <Card title="科研成果条件" icon="docs">
        <div className="gr-metrics">
          {(['论文', '专利'] as const).map((kind) => {
            const works = c.works.filter((w) => w.kind === kind),
              states = Array.from(new Set(works.map((w) => w.status)));
            return (
              <div key={kind}>
                <b>
                  <NavIcon name={kind === '论文' ? 'docs' : 'patents'} />
                  {kind}
                </b>
                {works.length === 0 ? <span>暂无登记</span> : kind === '专利' ? (
                  <div className="gr-patent-counts">
                    {states.map(status => (
                      <button type="button" key={status} className="link-btn gr-patent-count"
                        aria-haspopup="dialog" onClick={() => setPatentStatus(status)}>
                        {status} {works.filter(work => work.status === status).length} 件
                        <span aria-hidden="true">›</span>
                      </button>
                    ))}
                  </div>
                ) : <span>{states.map(status => status + ' ' + works.filter(work => work.status === status).length + ' 篇').join(' · ')}</span>}
              </div>
            );
          })}
        </div>
        <button className="link-btn gr-right" onClick={() => go('conditions')}>
          查看核对明细 ›
        </button>
      </Card>
      <Card title="近期变化" icon="usage">
        <ol className="gr-timeline">
          {view.entries.slice(0, 3).map((e) => (
            <li key={e.id}>
              <div>
                <b>{day(e.date)}</b>
                <button className="link-btn" onClick={() => go('history', e.id)}>
                  查看记录 ›
                </button>
              </div>
              <p>
                {e.versions[0]!.withdrawn ? '意见已撤回' : e.responses.at(-1)?.text || e.versions[0]!.quote}
              </p>
            </li>
          ))}
        </ol>
        {!view.entries.length &&
          (view.past.length ? (
            <>
              <p>
                {view.past[0]!.title} · {day(view.past[0]!.at)}
              </p>
              <button className="link-btn" onClick={() => go('history')}>
                查看历史变化 ›
              </button>
            </>
          ) : (
            <p>归档后可在这里查看历次变化。</p>
          ))}
      </Card>
      <Card title="大论文方向" icon="theses">
        <button className="link-btn" onClick={() => go('conditions')}>
          {c.direction.title}
        </button>
      </Card>
      {patentStatus !== null && (
        <Modal open title={'专利 · ' + patentStatus}
          onClose={() => setPatentStatus(null)}
          footer={<button type="button" onClick={() => setPatentStatus(null)}>关闭</button>}>
          <ul className="gr-patent-details">
            {shownPatents.map(work => (
              <li key={work.id}>
                <SourceLink href={work.href}>{work.title}</SourceLink>
                <p>
                  <span>专利号 {work.patent?.patentNo || '未登记'}</span>
                  {work.patent?.substantiveExamOn && (
                    <span>进入实审 <time dateTime={work.patent.substantiveExamOn}>{work.patent.substantiveExamOn}</time></span>
                  )}
                </p>
              </li>
            ))}
          </ul>
          {shownPatents.length === 0 && <p>暂无该状态的专利记录。</p>}
        </Modal>
      )}
    </div>
  );
}
function Recorders({ person, close }: { person: GrowthPerson; close: () => void }) {
  const url = personUrl(person.id) + '/recorders',
    read = useRead<{ id: string; name: string; username: string; assigned: number }[]>(url),
    a = useAction();
  return (
    <Modal
      open
      title={'指定代记人 · ' + person.name}
      onClose={close}
      footer={<button onClick={close}>完成</button>}
    >
      <p>选中成员后，即可为这名学生录入意见。</p>
      {read.data?.map((u) => (
        <label className="gr-check" key={u.id}>
          <input
            type="checkbox"
            checked={!!u.assigned}
            disabled={a.busy}
            onChange={(e) => {
              const enabled = e.target.checked;
              void a.run(async () => {
                await apiPost(url, { userId: u.id, enabled });
                read.reload();
              });
            }}
          />
          {u.name} · {u.username}
        </label>
      ))}
      {read.data?.length === 0 && <p>暂无可指定的成员。</p>}
      <Notice message={read.error ?? a.error} />
    </Modal>
  );
}
