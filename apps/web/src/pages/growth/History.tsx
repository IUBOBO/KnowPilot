import { useState } from 'react';
import { canActForGrowthStudent, canManageGrowthArchive, type GrowthEntry, type GrowthRecordView } from '@knowpilot/shared';
import { apiPost, apiPostForm } from '../../api.ts';
import { Modal } from '../../components/Modal.tsx';
import { day, Notice, personUrl, SourceLink, useAction } from './common.tsx';
interface Props {
  view: GrowthRecordView;
  entryId: string | null;
  revision: number | undefined;
  show: (id?: string) => void;
  refresh: () => void;
}
export function History({ view, entryId, revision, show, refresh }: Props) {
  const i = view.entries.findIndex((e) => e.id === entryId),
    entry = view.entries[i],
    prev = view.entries.slice(i + 1).find((x) => !x.versions[0]!.withdrawn);
  return (
    <>
      <section className="card gr-card">
        <h2>历次变化</h2>
        {!view.entries.length && <p>暂无变化记录。</p>}
        <ol className="gr-timeline">
          {view.entries.map((e, i) => (
            <li key={e.id}>
              <button className="gr-history-row" onClick={() => show(e.id)}>
                <b>{day(e.date)}</b>
                <span>{e.versions[0]?.withdrawn ? '已撤回' : i === 0 ? '本次记录' : '组会记录'}</span> ›
              </button>
              <p>{e.versions[0]?.quote}</p>
            </li>
          ))}
        </ol>
      </section>
      {view.past.length > 0 && (
        <section className="card gr-card">
          <h2>既有组会时间线</h2>
          {view.past.map((e) => (
            <details key={e.id}>
              <summary>
                {e.at.slice(0, 10)} · {e.title}
              </summary>
              <p>{e.detail}</p>
              {e.href && <SourceLink href={e.href}>打开原始记录</SourceLink>}
            </details>
          ))}
        </section>
      )}
      {entryId && !entry && <Notice message="该记录不可访问。" />}
      {entry && (
        <EntryDrawer
          key={entry.id}
          entry={entry}
          previous={prev}
          revision={revision}
          view={view}
          refresh={refresh}
          close={() => show()}
        />
      )}
    </>
  );
}
function EntryDrawer({
  entry: e,
  previous,
  revision,
  view,
  refresh,
  close,
}: {
  entry: GrowthEntry;
  previous: GrowthEntry | undefined;
  revision: number | undefined;
  view: GrowthRecordView;
  refresh: () => void;
  close: () => void;
}) {
  const v = e.versions[0]!,
    selected = e.versions.find((x) => x.revision === revision) ?? v,
    p = view.person,
    url = personUrl(p.id) + '/entries/' + e.id;
  const [edit, setEdit] = useState(''),
    [input, setInput] = useState(v.quote),
    [reply, setReply] = useState(''),
    [file, setFile] = useState<File>(),
    a = useAction();
  const mutate = (action: string) =>
    void a.run(async () => {
      await apiPost(url, { action, revision: v.revision, quote: input });
      setEdit('');
      refresh();
    });
  return (
    <Modal
      open
      variant="drawer"
      title="本次变化"
      onClose={close}
      footer={<button onClick={close}>关闭</button>}
    >
      <div className="gr-drawer">
        <p className="gr-muted">
          {p.name} · {e.date} · 第 {selected.revision} 版
        </p>
        {v.withdrawn ? (
          <p>本条意见已撤回，原文和材料已停止展示。</p>
        ) : (
          <>
            <section>
              <h3>上次要求</h3>
              <p>{previous?.versions[0]?.quote ?? '这是首条可见记录。'}</p>
            </section>
            <section>
              <h3>本次进展</h3>
              {e.responses.length ? (
                e.responses.map((r) => (
                  <div key={r.id}>
                    <p>{r.text || '补充了材料'}</p>
                    <small>
                      实际填写人 · {r.by} · {r.at.slice(0, 10)}
                    </small>
                    {r.canWithdraw && (edit === 'response:' + r.id ? <p>
                      撤回后，这条回应、随附材料和引用它的建议将停止展示。
                      <button disabled={a.busy} onClick={() => void a.run(async () => {
                        await apiPost(url + '/responses/' + r.id + '/withdraw', {});
                        setEdit('');
                        refresh();
                      })}>确认撤回回应</button>
                      <button onClick={() => setEdit('')}>取消</button>
                    </p> : <button className="link-btn" onClick={() => setEdit('response:' + r.id)}>撤回回应</button>)}
                  </div>
                ))
              ) : (
                <p>学生尚未追加进展。</p>
              )}
            </section>
            <section>
              <h3>证据材料</h3>
              {!e.responses.some((r) => r.files.length) && <p>暂无材料。</p>}
              {e.responses
                .flatMap((r) => r.files)
                .map((f) => (
                  <p key={f.id}>
                    <a href={f.href}>{f.name}</a>{' '}
                    <button
                      className="link-btn"
                      disabled={a.busy}
                      onClick={() =>
                        void a.run(async () => {
                          await apiPost(f.href + '/withdraw', {});
                          refresh();
                        })
                      }
                    >
                      撤回材料
                    </button>
                  </p>
                ))}
            </section>
            <section>
              <h3>{selected.source.startsWith('管理员') ? '组会意见' : '导师调整'}</h3>
              <p>{selected.quote}</p>
              <small>
                {selected.source} · {selected.by} · {selected.at.slice(0, 10)}
              </small>
            </section>
            <details open={!!revision}>
              <summary>组会原文与修订历史</summary>
              {e.versions.map((x) => (
                <article key={x.revision}>
                  <b>
                    V{x.revision} · {x.source} · {x.by}
                  </b>
                  <p>{x.raw}</p>
                  {x.quote !== e.versions.at(-1)?.quote && <p>修订意见 · {x.quote}</p>}
                </article>
              ))}
            </details>
            {canManageGrowthArchive(p) && (
              <div className="gr-controls">
                <button
                  onClick={() => {
                    setEdit('revise');
                    setInput(v.quote);
                  }}
                >
                  修订意见
                </button>
                {v.source !== '导师亲录' && v.source !== '导师确认' && !(p.access === 'admin' && v.source === '管理员复核') && (
                  <button disabled={a.busy} onClick={() => mutate('confirm')}>
                    {p.access === 'admin' ? '管理员复核' : '导师确认'}
                  </button>
                )}
                <button onClick={() => setEdit('withdraw')}>撤回意见</button>
              </div>
            )}
            {edit === 'revise' && (
              <label>
                修订意见
                <textarea value={input} onChange={(x) => setInput(x.target.value)} />
                <button disabled={a.busy || !input.trim()} onClick={() => mutate('revise')}>
                  保存修订
                </button>
              </label>
            )}
            {edit === 'withdraw' && (
              <p>
                撤回后停止展示本条意见和关联建议。{' '}
                <button disabled={a.busy} onClick={() => mutate('withdraw')}>
                  确认撤回
                </button>{' '}
                <button onClick={() => setEdit('')}>取消</button>
              </p>
            )}
            {canActForGrowthStudent(p) && (
              <form
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const data = new FormData();
                  data.set('text', reply);
                  if (file) data.set('file', file);
                  const form = ev.currentTarget;
                  void a.run(async () => {
                    await apiPostForm(url + '/responses', data);
                    setReply('');
                    setFile(undefined);
                    form.reset();
                    refresh();
                  });
                }}
              >
                <h3>{p.access === 'admin' ? '代填学生进展' : '追加进展'}</h3>
                <label>
                  学生回应
                  <textarea value={reply} maxLength={4000} onChange={(x) => setReply(x.target.value)} />
                </label>
                <label>
                  证据材料（可选，4 MB 以内）
                  <input type="file" onChange={(x) => setFile(x.target.files?.[0])} />
                </label>
                <button disabled={a.busy || (!reply.trim() && !file)}>保存进展</button>
              </form>
            )}
          </>
        )}
        <Notice message={a.error} />
      </div>
    </Modal>
  );
}
