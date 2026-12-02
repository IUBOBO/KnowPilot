import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { GrowthPerson, GrowthRecordView } from '@knowpilot/shared';
import { NavIcon } from '../../nav-icons.tsx';
import { useAuth } from '../../auth.tsx';
import { apiPost } from '../../api.ts';
import { Modal } from '../../components/Modal.tsx';
import { MeetingNotificationBadge } from '../../components/MeetingNotificationBadge.tsx';
import { ImportDialog } from './ImportDialog.tsx';
import { History } from './History.tsx';
import { Conditions } from './Conditions.tsx';
import { Advice } from './Advice.tsx';
import { base, Card, day, mentor, Notice, PersonPicker, personUrl, useAction, useRead } from './common.tsx';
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
    <section className={'gr-workspace' + (advice ? ' gr-advice-page' : '')}>
      <header className="gr-head">
        <h1>{title}</h1>
        {!advice && people.length > 0 && (
          <button className="gr-primary" disabled={!selected} onClick={() => openImport(true)}>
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
              ? '该账号没有可访问的学生档案。'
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
      <LegacyLinks advice={advice} />
    </section>
  );
}
function LegacyLinks({ advice }: { advice: boolean }) {
  const { user } = useAuth();
  return (
    <details className="gr-legacy">
      <summary>既有组会记录与工作区</summary>
      <nav>
        <Link to={advice ? '/research-advice?legacy=1' : '/research-history?legacy=1'}>
          {advice ? '原有建议与文献分析' : '原有科研历史与指标'}
        </Link>
        {user?.role !== 'admin' && (
          <Link to={user?.role === 'mentor' ? '/mentor-workspace' : '/student-workspace'}>
            {user?.role === 'mentor' ? '导师工作台' : '我的科研工作区'}
          </Link>
        )}
        <Link to="/meetings">组会安排</Link>
        <Link to="/research-progress">周期进展</Link>
        <Link to="/research-tasks">科研待办</Link>
        <Link to="/meeting-notifications">
          组会通知 <MeetingNotificationBadge />
        </Link>
      </nav>
    </details>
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
      <nav aria-label="档案视图" className="gr-tabs">
        {[
          ['overview', '档案概览'],
          ['history', '变化记录'],
          ['conditions', '成果与毕业条件'],
        ].map(([k, label]) => (
          <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k!)}>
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
            <button className="gr-text" onClick={() => go('history')}>
              查看既有组会记录（{v.past.length}）
            </button>
          )}
          {v.legacy.map((s) => (
            <Link
              key={s.groupId}
              to={'/research-history?' + new URLSearchParams({ group: s.groupId, owner: s.owner })}
            >
              {s.groupName} · 历史指标
            </Link>
          ))}
          {mentor(person) && (
            <button className="gr-text" onClick={() => setDelegating(true)}>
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
  const latest = view.entries.find((e) => !e.versions[0]!.withdrawn),
    v = latest?.versions[0],
    c = view.conditions;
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
            {historical.href && <a href={historical.href}>查看原始反馈 ›</a>}
          </div>
        ) : v ? (
          <blockquote className="gr-quote">
            <span aria-hidden="true">“</span>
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
                <span>
                  {works.length
                    ? states
                        .map(
                          (s) =>
                            s +
                            ' ' +
                            works.filter((w) => w.status === s).length +
                            (kind === '论文' ? ' 篇' : ' 件'),
                        )
                        .join(' · ')
                    : '暂无登记'}
                </span>
              </div>
            );
          })}
        </div>
        <button className="gr-link gr-right" onClick={() => go('conditions')}>
          查看核对明细 ›
        </button>
      </Card>
      <Card title="近期变化" icon="usage">
        <ol className="gr-timeline">
          {view.entries.slice(0, 3).map((e) => (
            <li key={e.id}>
              <div>
                <b>{day(e.date)}</b>
                <button className="gr-link" onClick={() => go('history', e.id)}>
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
              <button className="gr-link" onClick={() => go('history')}>
                查看历史变化 ›
              </button>
            </>
          ) : (
            <p>归档后可在这里查看历次变化。</p>
          ))}
      </Card>
      <Card title="大论文方向" icon="theses">
        <button className="gr-direction-link" onClick={() => go('conditions')}>
          {c.direction.title}
        </button>
      </Card>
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
