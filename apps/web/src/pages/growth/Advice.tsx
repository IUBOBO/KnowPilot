import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { canActForGrowthStudent, type GrowthAdviceView, type GrowthCitation, type GrowthPerson } from '@knowpilot/shared';
import { apiPost } from '../../api.ts';
import { Card, day, Notice, personUrl, useAction, useRead } from './common.tsx';
const labels = {
  awaiting: '待授权',
  queued: '排队中',
  running: '生成中',
  ready: '已生成',
  failed: '生成失败',
  outdated: '依据已更新',
};
function sourceLink(person: string, s: GrowthCitation) {
  return '/research-history?' + new URLSearchParams({ person, entry: s.entry, rev: String(s.revision) });
}
export function Advice({ person }: { person: GrowthPerson }) {
  const url = personUrl(person.id) + '/advice',
    [q, set] = useSearchParams(),
    a = useAction();
  const [refresh, setRefresh] = useState(0),
    read = useRead<GrowthAdviceView>(url, refresh),
    data = read.data;
  const [approval, approve] = useState(''),
    chosen = Number(q.get('version')),
    current = data?.versions.find((a) => a.version === chosen) ?? data?.versions[0];
  const index = q.has('step') ? Number(q.get('step')) : -1,
    item = current?.items[index],
    source = current?.sources.find((s) => s.id === item?.sourceId);
  const meetingDate = current?.sources[0]?.date;
  const previousDate = data?.versions
    .flatMap((v) => v.sources.map((s) => s.date))
    .filter((s) => meetingDate && s < meetingDate)
    .sort()
    .at(-1);
  const waiting = data?.versions.some((v) => v.state === 'running' || v.state === 'queued');
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setRefresh((n) => n + 1), 900);
    return () => clearInterval(t);
  }, [waiting]);
  function select(v: number, step?: number) {
    const p = new URLSearchParams({ person: person.id, version: String(v) });
    if (step !== undefined) p.set('step', String(step));
    set(p);
    approve('');
  }
  function act(tail: string, body: object) {
    void a.run(async () => {
      await apiPost(url + '/' + current!.version + '/' + tail, body);
      approve('');
      setRefresh((n) => n + 1);
    });
  }
  const adopt = (i: number) => act('decision', { index: i, adopted: !current!.adopted.includes(i) });
  return (
    <>
      <Notice message={read.error ?? a.error} retry={read.reload} />
      {!data && !read.error && <p role="status">正在读取科研建议…</p>}
      {data && !current && <p className="card">归档首条组会意见后，可在这里查看建议和对应原文。</p>}
      {data && current && (
        <>
          <div className="gr-version">
            <label>
              依据版本{' '}
              <select value={current.version} onChange={(e) => select(Number(e.target.value))}>
                {data.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    档案 V{v.version} · {labels[v.state]}
                  </option>
                ))}
              </select>
            </label>
            <span>
              {meetingDate ? '依据 ' + day(meetingDate) + ' 组会意见' : ''}
              {previousDate ? '（上次组会：' + day(previousDate) + '）' : ''}
              {current.model ? ' · ' + current.model : ''}
            </span>
          </div>
          {item && source ? (
            <>
              <div className="gr-evidence">
                <div>
                  <h2>{item.title}</h2>
                  <Card title="执行步骤" icon="sop">
                    <ol className="gr-steps">
                      {item.steps.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  </Card>
                  <Card title="预期产出" icon="docs">
                    <p>{item.output}</p>
                  </Card>
                  {item.supplement && (
                    <Card title="可选补充" icon="experience">
                      <p>{item.supplement}</p>
                    </Card>
                  )}
                </div>
                <Card title="来源原文" icon="docs">
                  <p>
                    {source.date} · 组会意见 · V{source.revision}
                  </p>
                  <p>
                    {source.by} · {person.name} · {source.source}
                  </p>
                  <p className="gr-original">
                    {source.text.slice(0, source.text.indexOf(item.excerpt))}
                    <mark>{item.excerpt}</mark>
                    {source.text.slice(source.text.indexOf(item.excerpt) + item.excerpt.length)}
                  </p>
                  <Link to={sourceLink(person.id, source)}>查看组会原文 ›</Link>
                  {source.response && <p><b>{source.response.source}：</b>{source.response.text}</p>}
                </Card>
              </div>
              <div className="gr-controls gr-end">
                {canActForGrowthStudent(person) && current.current && (
                  <button className="btn-primary" disabled={a.busy} onClick={() => adopt(index)}>
                    {current.adopted.includes(index) ? '取消采纳' : '采纳建议'}
                  </button>
                )}
                <button onClick={() => select(current.version)}>返回建议列表</button>
              </div>
            </>
          ) : (
            <>
              {current.sources.map((s) => (
                <div className="gr-quote-bar" key={s.id}>
                  <p>
                    <b>{s.source === '导师亲录' || s.source === '导师确认' ? '导师原话' : s.source}：</b> “
                    {s.text}”
                  </p>
                  <Link to={sourceLink(person.id, s)}>查看原文</Link>
                  {s.response && <p><b>{s.response.source}：</b>{s.response.text}</p>}
                </div>
              ))}
              {current.info && <p role="status">{current.info}</p>}
              {current.state === 'ready' && current.items.length > 0 && (
                <p className="gr-muted">以下步骤由模型依据原文展开，供师生核对。</p>
              )}
              {current.state === 'ready' && current.items.length > 0 && (
                <>
                  <Card title="执行建议" icon="sop">
                    <ol className="gr-actions">
                      {current.items.map((s, i) => (
                        <li key={i}>
                          <b className="pill">{String(i + 1).padStart(2, '0')}</b>
                          <strong>{s.title}</strong>
                          <span>预期产出 · {s.output}</span>
                          <button onClick={() => select(current.version, i)}>
                            {current.adopted.includes(i) ? '已采纳 · 查看' : '展开建议'} ﹀
                          </button>
                        </li>
                      ))}
                    </ol>
                  </Card>
                  {current.items.some((s) => s.supplement) && (
                    <Card title="可选补充" icon="experience">
                      <p className="gr-muted">根据本次意见提出，供自行选择。</p>
                      {current.items.map((s, i) => s.supplement && <p key={i}>{s.supplement}</p>)}
                    </Card>
                  )}
                  {canActForGrowthStudent(person) && (
                    <button
                      className="link-btn"
                      disabled={a.busy}
                      onClick={() => act('decision', { shared: !current.shared })}
                    >
                      {current.shared ? '停止共享给导师' : '共享给导师'}
                    </button>
                  )}
                </>
              )}
              {current.current && ['awaiting', 'failed'].includes(current.state) && (
                <div className="card">
                  {!data.target.available ? (
                    <p>模型尚未配置，档案和原文可继续查看。</p>
                  ) : data.mayAuthorize ? (
                    <>
                      <label className="gr-check">
                        <input
                          type="checkbox"
                          checked={approval === data.digest}
                          onChange={(e) => approve(e.target.checked ? data.digest : '')}
                        />
                        同意本次将上述意见{current.sources.some(s => s.response) ? '及所列回应文字' : ''}发送至 {data.target.destination}（{data.target.model}）{data.batches > 1 ? `，共 ${data.batches} 批` : ''}。附件不随请求发送。
                      </label>
                      <button
                        disabled={a.busy || approval !== data.digest}
                        onClick={() => act('generate', { digest: data.digest, consent: true })}
                      >
                        {current.state === 'failed' ? '重试生成' : '授权生成建议'}
                      </button>
                    </>
                  ) : (
                    <p>请学生本人或拥有本次材料发送权限的录入者核对并授权。</p>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
