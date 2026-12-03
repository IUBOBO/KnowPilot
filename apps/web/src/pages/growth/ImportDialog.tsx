import { useState } from 'react';
import { canActForGrowthStudent, canManageGrowthArchive, type GrowthEntrySide, type GrowthPerson, type GrowthPreview } from '@knowpilot/shared';
import { Modal } from '../../components/Modal.tsx';
import { apiPost } from '../../api.ts';
import { base, Notice, useAction } from './common.tsx';

export function ImportDialog({
  people,
  person,
  done,
  close,
}: {
  people: GrowthPerson[];
  person: GrowthPerson;
  done: (count: number) => void;
  close: () => void;
}) {
  const bulk = people.some((x) => x.access !== 'self'),
    [mode, modeSet] = useState(bulk ? 'batch' : 'personal');
  const [text, setText] = useState(''),
    [date, setDate] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
  const [preview, setPreview] = useState<GrowthPreview>(),
    [choices, setChoices] = useState<(string | null | undefined)[]>([]),
    [consent, setConsent] = useState(false);
  const action = useAction(),
    safeClose = () => {
      if (!action.busy) close();
    };
  const [recipient, setRecipient] = useState(person.id);
  const [entrySide, setEntrySide] = useState<GrowthEntrySide>('mentor');
  const admin = person.access === 'admin';
  const payload = { mode, person: recipient, date, text, ...(admin ? { entrySide } : {}) };
  function edit() {
    setPreview(undefined);
    setConsent(false);
    setChoices([]);
    action.clear();
  }
  async function previewRows() {
    const p = await apiPost<GrowthPreview>(base + '/preview', payload);
    setPreview(p);
    setChoices(p.rows.map((r) => (r.candidates.length === 1 ? r.candidates[0] : undefined)));
  }
  const pending = choices.filter((x) => x === undefined).length,
    selected = choices.filter(Boolean);
  const maySend =
    selected.length > 0 &&
    selected.every((id) => people.some((p) => p.id === id && (canManageGrowthArchive(p) || canActForGrowthStudent(p))));
  return (
    <Modal
      open
      title="导入组会意见"
      wide
      onClose={safeClose}
      footer={
        <>
          <span className="gr-count" role="status">
            {preview
              ? pending
                ? '还有 ' + pending + ' 条需要确认'
                : '已选择 ' + selected.length + ' 条'
              : '预览后确认归档'}
          </span>
          <button onClick={safeClose} disabled={action.busy}>
            取消
          </button>
          {preview ? (
            <button className="btn-primary"
              disabled={action.busy || pending > 0 || !selected.length}
              onClick={() =>
                void action.run(async () => {
                  const result = await apiPost<{ versions: Record<string, number> }>(base + '/import', {
                    ...payload,
                    choices,
                    digest: preview.digest,
                    consent: maySend && consent,
                    model: preview.target.model,
                    destination: preview.target.destination,
                    endpointKey: preview.target.endpointKey,
                  });
                  done(Object.keys(result.versions).length);
                })
              }
            >
              确认归档
            </button>
          ) : (
            <button className="btn-primary" disabled={action.busy || !text.trim()} onClick={() => void action.run(previewRows)}>
              预览归档
            </button>
          )}
        </>
      }
    >
      <div className="gr-modal">
        <div className="tabs">
          {(bulk ? ['batch', 'personal'] : ['personal']).map((m) => (
            <button
              disabled={action.busy}
              className={mode === m ? 'tab active' : 'tab'}
              aria-pressed={mode === m}
              key={m}
              onClick={() => {
                modeSet(m);
                edit();
              }}
            >
              {m === 'batch' ? '批量导入' : '个人导入'}
            </button>
          ))}
        </div>
        <div className="gr-meta">
          {admin && (
            <label>
              内容来源
              <select
                value={entrySide}
                disabled={action.busy}
                onChange={(e) => {
                  setEntrySide(e.target.value === 'student' ? 'student' : 'mentor');
                  edit();
                }}
              >
                <option value="mentor">导师意见（管理员代录）</option>
                <option value="student">学生转述（管理员代录）</option>
              </select>
            </label>
          )}
          <label>
            组会日期
            <input
              disabled={action.busy}
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                edit();
              }}
            />
          </label>
          {mode === 'personal' && (
            <label>
              归档学生
              <select
                disabled={action.busy}
                value={recipient}
                onChange={(e) => {
                  setRecipient(e.target.value);
                  edit();
                }}
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.studentNo ? ' · ' + p.studentNo : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="gr-import-grid">
          <section>
            <h3>组会原文</h3>
            <textarea
              autoFocus
              aria-label="组会原文"
              disabled={action.busy}
              value={text}
              maxLength={32000}
              onChange={(e) => {
                setText(e.target.value);
                edit();
              }}
              placeholder={
                mode === 'batch'
                  ? '每行一条，末尾注明系统姓名，例如：\n补充分季节验证，并解释冬季误差。——林澄'
                  : '粘贴这次组会的导师意见或后续安排。'
              }
            />
            <label className="gr-file">
              读取文本文件
              <input
                type="file"
                disabled={action.busy}
                accept=".txt,.md,text/plain,text/markdown"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f)
                    void action.run(async () => {
                      if (f.size > 128000) throw Error('请选择 128 KB 以内的文本文件。');
                      setText(await f.text());
                      edit();
                    });
                }}
              />
            </label>
          </section>
          <section>
            <h3>归档预览</h3>
            {!preview && <p>填写原文后点击「预览归档」，核对每条意见的归属。</p>}
            {preview?.rows.map((r, i) => (
              <div key={i} className="gr-match">
                <strong>{r.name || '姓名待更正'}</strong>
                <span className={r.candidates.length === 1 ? "pill ok" : "pill warn"}>
                  {r.candidates.length === 1 ? '已匹配' : r.candidates.length ? '有重名' : '未匹配'}
                </span>
                <p>{r.quote}</p>
                <select
                  aria-label={'第 ' + (i + 1) + ' 条归属'}
                  disabled={action.busy}
                  value={choices[i] === null ? 'exclude' : (choices[i] ?? '')}
                  onChange={(e) => {
                    const val = e.target.value;
                    setChoices((c) =>
                      c.map((v, j) => (j === i ? (val === 'exclude' ? null : val || undefined) : v)),
                    );
                    setConsent(false);
                  }}
                >
                  <option value="">请选择</option>
                  {r.candidates.map((id) => {
                    const p = people.find((p) => p.id === id);
                    return (
                      <option key={id} value={id}>
                        {p?.name} · {p?.studentNo ?? id.slice(-6)}
                      </option>
                    );
                  })}
                  <option value="exclude">排除此条</option>
                </select>
              </div>
            ))}
          </section>
        </div>
        {preview?.target.available && maySend && (
          <label className="gr-check">
            <input
              type="checkbox"
              checked={consent}
              disabled={action.busy}
              onChange={(e) => setConsent(e.target.checked)}
            />
            同意将以上选中意见发往 {preview.target.destination}（{preview.target.model}
            ），归档后自动生成本次建议。
          </label>
        )}
        <Notice message={action.error} />
      </div>
    </Modal>
  );
}
