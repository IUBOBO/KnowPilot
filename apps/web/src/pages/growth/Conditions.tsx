import { useState } from 'react';
import { canManageGrowthArchive, type GrowthRecordView, type GrowthWork, type ProgramRule, type ThesisDirection } from '@knowpilot/shared';
import { apiGet, apiPost, apiPostForm } from '../../api.ts';
import { Modal } from '../../components/Modal.tsx';
import { Card, Notice, personUrl, SourceLink, useAction } from './common.tsx';
const emptyRule = (): ProgramRule => ({ stage: '发表', count: 1, maxRank: null, proof: false });
export function Conditions({ view, refresh }: { view: GrowthRecordView; refresh: () => void }) {
  const c = view.conditions,
    url = personUrl(view.person.id),
    program = c.programs.find((x) => x.id === c.selected);
  const [form, set] = useState<'' | 'program' | 'thesis' | 'link'>(''),
    [work, setWork] = useState<GrowthWork>(),
    a = useAction();
  const [search, setSearch] = useState(''),
    [matches, setMatches] = useState<GrowthWork[]>();
  const newCredit = !!work && !c.works.some((w) => w.kind === work.kind && w.id === work.id);
  const done = () => {
    set('');
    setWork(undefined);
    refresh();
  };
  return (
    <div className="gr-conditions">
      <Card title="科研成果要求核对表" icon="submissions">
        <div className="gr-row">
          <p>
            {program
              ? [program.institution, program.cohort + '级', program.degree, program.edition].join(' · ')
              : '正式培养方案待配置'}
          </p>
          {canManageGrowthArchive(view.person) && <button onClick={() => set('program')}>配置培养方案</button>}
        </div>
        {program && (
          <>
            <small>方案依据 · {program.reference}</small>
            <div className="gr-table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>要求</th>
                    <th>已登记成果</th>
                    <th>核对状态</th>
                    <th>依据</th>
                  </tr>
                </thead>
                <tbody>
                  {c.results.map((r, i) => (
                    <tr key={i}>
                      <th>
                        {r.rule.stage}
                        {['录用', '发表'].includes(r.rule.stage) ? '论文' : '专利'} {r.rule.count}{' '}
                        {['录用', '发表'].includes(r.rule.stage) ? '篇' : '件'}
                        {r.rule.maxRank && <small>顺位 ≤ {r.rule.maxRank}</small>}
                        {r.rule.proof && <small>须有证明</small>}
                      </th>
                      <td>
                        {r.works.map((w) => w.status).join('、') || '暂无登记'}
                        <small>符合 {r.count} 项</small>
                      </td>
                      <td>
                        <span
                          className={
                            'pill ' + (r.state === '已满足' ? 'ok' : r.state === '未满足' ? 'err' : 'warn')
                          }
                        >
                          {r.state}
                        </span>
                      </td>
                      <td>
                        {r.works.map((w) => (
                          <SourceLink key={w.id} href={w.href}>
                            {w.title}
                          </SourceLink>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="gr-muted">本表仅核对已登记的科研成果条件，毕业资格以学校正式审核为准。</p>
        <details>
          <summary>成果顺位与证明材料（{c.works.length}）</summary>
          {c.works.map((w) => (
            <div className="gr-work" key={w.kind + w.id}>
              <SourceLink href={w.href}>{w.title}</SourceLink>
              <p>
                {w.status} · {w.rank ? '顺位 ' + w.rank : '顺位待核实'} ·{' '}
                {w.proof ? <a href={w.proof.href}>{w.proof.name}</a> : '尚无证明'}
              </p>
              <button onClick={() => setWork(w)}>登记顺位或证明</button>
            </div>
          ))}
          {!c.works.length && <p>暂无通过人员主档绑定的可见成果。</p>}
        </details>
        <button
          className="link-btn"
          onClick={() => {
            set('link');
            setMatches(undefined);
            setSearch('');
          }}
        >
          关联共同署名成果
        </button>
      </Card>
      <Card title="大论文方向建议" icon="theses" className="gr-thesis">
        <h3>{c.direction.title}</h3>
        <dl>
          {(['chapters', 'reusable', 'gaps'] as const).map((k, i) => (
            <div key={k}>
              <dt>{['章节衔接', '可复用成果', '待补证据'][i]}</dt>
              <dd>{c.direction[k]}</dd>
            </div>
          ))}
        </dl>
        <div className="gr-sources">
          {c.direction.sources.map((s) => (
            <SourceLink key={s.href} href={s.href}>
              {s.title}
            </SourceLink>
          ))}
        </div>
        <div className="gr-controls">
          <button onClick={() => set('thesis')}>修订方向建议</button>
          {c.edits.length > 0 && (
            <details>
              <summary>修订历史（{c.edits.length}）</summary>
              {c.edits.map((e) => (
                <article key={e.revision}>
                  <b>
                    V{e.revision} · {e.author} · {e.at.slice(0, 10)}
                  </b>
                  <p>{[e.title, e.chapters, e.reusable, e.gaps].join('\n')}</p>
                </article>
              ))}
            </details>
          )}
        </div>
      </Card>
      {form === 'program' && <ProgramForm view={view} close={() => set('')} done={done} />}
      {form === 'thesis' && <DirectionForm view={view} close={() => set('')} done={done} />}
      {form === 'link' && (
        <Modal open title="关联共同署名成果" onClose={() => set('')}>
          <form
            className="gr-form"
            onSubmit={(e) => {
              e.preventDefault();
              void a.run(async () =>
                setMatches(await apiGet<GrowthWork[]>(url + '/works?q=' + encodeURIComponent(search))),
              );
            }}
          >
            <label>
              成果标题关键词
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setMatches(undefined);
                }}
              />
            </label>
            <button disabled={a.busy || !search.trim()}>查找台账</button>
            <Notice message={a.error} />
          </form>
          {matches?.map((w) => (
            <p key={w.kind + w.id}>
              <button
                onClick={() => {
                  set('');
                  setWork(w);
                }}
              >
                {w.kind} · {w.title}
              </button>
            </p>
          ))}
          {matches?.length === 0 && <p>没有匹配的可见台账记录。</p>}
        </Modal>
      )}
      {work && (
        <Modal open title={'成果证明 · ' + work.kind} onClose={() => setWork(undefined)}>
          <form
            className="gr-form"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              data.set('work', work.id);
              data.set('kind', work.kind);
              if (newCredit) data.set('linkTitle', work.title);
              const f = data.get('file');
              if (f instanceof File && !f.size) data.delete('file');
              void a.run(async () => {
                await apiPostForm(url + '/proof', data);
                done();
              });
            }}
          >
            <p>{work.title}</p>
            <label>
              {work.kind === '论文' ? '作者' : '发明人'}实际顺位
              <input
                name="rank"
                type="number"
                min="1"
                max="99"
                required={newCredit}
                defaultValue={work.rank ?? ''}
              />
            </label>
            <label>
              证明文件（4 MB 以内）
              <input name="file" type="file" required={newCredit} />
            </label>
            <Notice message={a.error} />
            <button disabled={a.busy}>保存证明</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
function DirectionForm({
  view,
  close,
  done,
}: {
  view: GrowthRecordView;
  close: () => void;
  done: () => void;
}) {
  const c = view.conditions,
    [draft, set] = useState<ThesisDirection>(c.direction),
    a = useAction();
  return (
    <Modal open title="修订大论文方向建议" wide onClose={close}>
      <form
        className="gr-form"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await apiPost(personUrl(view.person.id) + '/direction', {
              ...draft,
              revision: c.edits[0]?.revision ?? 0,
            });
            done();
          });
        }}
      >
        {(['title', 'chapters', 'reusable', 'gaps'] as const).map((k, i) => (
          <label key={k}>
            {['大论文方向', '章节衔接', '可复用成果', '待补证据'][i]}
            <textarea required value={draft[k]} onChange={(e) => set({ ...draft, [k]: e.target.value })} />
          </label>
        ))}
        <Notice message={a.error} />
        <button disabled={a.busy}>保存新版本</button>
      </form>
    </Modal>
  );
}
function ProgramForm({ view, close, done }: { view: GrowthRecordView; close: () => void; done: () => void }) {
  const c = view.conditions,
    [selected, choose] = useState(c.selected ?? (c.programs.length ? '' : 'new')),
    [rules, setRules] = useState([emptyRule()]),
    a = useAction();
  function update(i: number, r: Partial<ProgramRule>) {
    setRules((all) => all.map((s, j) => (i === j ? { ...s, ...r } : s)));
  }
  return (
    <Modal open wide title="适用培养方案" onClose={close}>
      <form
        className="gr-form"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          void a.run(async () => {
            await apiPost(
              personUrl(view.person.id) + '/program',
              selected === 'new' ? { ...fields, rules } : { id: selected || null },
            );
            done();
          });
        }}
      >
        <label>
          方案版本
          <select value={selected} onChange={(e) => choose(e.target.value)}>
            <option value="">待配置</option>
            {c.programs.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.institution, p.degree, p.cohort, p.edition].join(' · ')}
              </option>
            ))}
            <option value="new">登记新版本</option>
          </select>
        </label>
        {selected === 'new' && (
          <>
            <div className="gr-pair">
              {[
                ['institution', '培养单位'],
                ['degree', '学位类型'],
                ['cohort', '适用年级'],
                ['edition', '方案版本'],
                ['reference', '正式文件名称及条款出处'],
              ].map(([k, label]) => (
                <label key={k}>
                  {label}
                  <input type="text" required name={k} />
                </label>
              ))}
            </div>
            {rules.map((r, i) => (
              <fieldset key={i}>
                <legend>科研成果条件 {i + 1}</legend>
                <div className="gr-pair">
                  <label>
                    要求阶段
                    <select
                      value={r.stage}
                      onChange={(e) => update(i, { stage: e.target.value as ProgramRule['stage'] })}
                    >
                      {['录用', '发表', '实审', '授权'].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    最低数量
                    <input
                      type="number"
                      required
                      min="1"
                      max="100"
                      value={r.count || ''}
                      onChange={(e) => update(i, { count: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    最高顺位（可空）
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={r.maxRank ?? ''}
                      onChange={(e) => update(i, { maxRank: e.target.value ? Number(e.target.value) : null })}
                    />
                  </label>
                </div>
                <label className="gr-check">
                  <input
                    type="checkbox"
                    checked={r.proof}
                    onChange={(e) => update(i, { proof: e.target.checked })}
                  />
                  须有证明文件
                </label>
                {rules.length > 1 && (
                  <button type="button" onClick={() => setRules((s) => s.filter((_, j) => i !== j))}>
                    移除此项
                  </button>
                )}
              </fieldset>
            ))}
            <button type="button" onClick={() => setRules((s) => [...s, emptyRule()])}>
              增加条件
            </button>
          </>
        )}
        <Notice message={a.error} />
        <button disabled={a.busy}>保存适用方案</button>
      </form>
    </Modal>
  );
}
