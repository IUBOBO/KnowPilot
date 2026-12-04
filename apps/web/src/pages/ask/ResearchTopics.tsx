import type { EvidenceReaderSources } from "../../components/evidence/evidence-reader.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AskResponse,
  EvidenceLocator,
  OpenEvidence,
} from "@knowpilot/shared";
import {
  apiGet,
  apiPatch,
  apiPost,
  toApiError,
  type ApiError,
} from "../../api.ts";
import { ErrorNotice } from "../../components/ErrorNotice.tsx";
interface Topic {
  id: string;
  title: string;
  revision: number;
}
interface Run {
  id: string;
  question: string;
  status: string;
  revision: number;
  error: string | null;
  response: AskResponse | null;
  started_at: string;
}
interface Memory {
  id: string;
  kind: string;
  body: { text: string; conditions?: string[]; sourceRunId?: string };
  dependencies: EvidenceLocator[];
  valid?: boolean;
  level: string;
  revision: number;
  disabled: number;
}
interface Page<T> {
  items: T[];
  nextOffset: number | null;
}
const base = "/api/v1/research-topics";
/** History and memory live on the server; browsing never resumes a model task. */
export function ResearchTopics({
  owner,
  active,
  selected,
  onSelect,
  onResult,
  refresh,
  consent,
  onPending,
  onMemorySources,
  onOpenEvidence,
}: {
  owner: string;
  active: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onResult: (response: AskResponse) => void;
  refresh: number;
  consent: boolean;
  onPending: (run: Run | null) => void;
  onMemorySources: (sources: EvidenceReaderSources) => void;
  onOpenEvidence: OpenEvidence;
}) {
  const [topics, setTopics] = useState<Topic[]>([]),
    [topicNext, setTopicNext] = useState<number | null>(null);
  const [title, setTitle] = useState(""),
    [runs, setRuns] = useState<Run[]>([]),
    [historyNext, setHistoryNext] = useState<number | null>(null);
  const [memories, setMemories] = useState<Memory[]>([]),
    [memoryNext, setMemoryNext] = useState<number | null>(null),
    [showMemory, setShowMemory] = useState(false);
  const [error, setError] = useState<ApiError | null>(null),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{
    id: string;
    revision: number;
    text: string;
  } | null>(null);
  const memoryCatalog = useMemo<EvidenceReaderSources>(
    () =>
      memories.flatMap((memory) =>
        (memory.dependencies ?? []).map((locator) => ({
          request: { version: 1 as const, locator },
          requireMatchingVersion: true,
        })),
      ),
    [memories],
  );
  useEffect(() => {
    onMemorySources(showMemory ? memoryCatalog : []);
    return () => onMemorySources([]);
  }, [memoryCatalog, showMemory, onMemorySources]);
  const lastTerminal = useRef<string | null>(null),
    generation = useRef(0);
  const pending = runs.find((r) =>
    ["admitted", "running", "paused", "failed"].includes(r.status),
  );
  const loadTopics = useCallback(async (at = 0) => {
    const p = await apiGet<Page<Topic>>(`${base}?offset=${at}`);
    setTopics((prev) => (at ? [...prev, ...p.items] : p.items));
    setTopicNext(p.nextOffset);
  }, []);
  useEffect(() => {
    if (active) void loadTopics().catch((e) => setError(toApiError(e)));
  }, [active, owner, loadTopics]);
  const load = useCallback(
    async (id: string, at = 0, signal?: AbortSignal) => {
      const stamp = generation.current;
      const page = await apiGet<Page<Run>>(
        `${base}/${id}/history?offset=${at}`,
        signal,
        { cache: "no-store" },
      );
      if (stamp !== generation.current) return;
      setRuns((prev) =>
        at
          ? [
              ...new Map(
                [...prev, ...page.items].map((r) => [r.id, r]),
              ).values(),
            ]
          : page.items,
      );
      setHistoryNext(page.nextOffset);
      const latest = page.items[0];
      if (
        !at &&
        latest?.status === "completed" &&
        latest.response &&
        lastTerminal.current !== latest.id
      ) {
        lastTerminal.current = latest.id;
        onResult(latest.response);
      }
      if (!at)
        onPending(
          page.items.find((r) =>
            ["admitted", "running", "paused", "failed"].includes(r.status),
          ) ?? null,
        );
    },
    [onResult, onPending],
  );
  useEffect(() => {
    generation.current++;
    lastTerminal.current = null;
    setRuns([]);
    setMemories([]);
    setEditing(null);
    setError(null);
    onPending(null);
    if (!selected || !active) return;
    const ac = new AbortController();
    void load(selected, 0, ac.signal).catch((e) => {
      if (!ac.signal.aborted) setError(toApiError(e));
    });
    return () => ac.abort();
  }, [selected, active, owner, load, onPending]);
  useEffect(() => {
    if (selected && active)
      void load(selected).catch((e) => setError(toApiError(e)));
  }, [refresh, selected, active, load]);
  // Poll only while an execution may change. Paused/terminal history is idle.
  useEffect(() => {
    if (
      !selected ||
      !active ||
      !runs.some((r) => ["admitted", "running"].includes(r.status))
    )
      return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible")
        void load(selected, 0, ac.signal).catch((e) => {
          if (!ac.signal.aborted) setError(toApiError(e));
        });
    }, 2000);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [selected, active, runs, load]);
  useEffect(() => {
    if (!selected || !active) return;
    const focus = () => {
      void load(selected).catch((e) => setError(toApiError(e)));
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [selected, active, load]);
  async function mutate(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      if (selected) await load(selected);
      await loadTopics();
    } catch (e) {
      setError(toApiError(e));
    } finally {
      setBusy(false);
    }
  }
  async function readMemories(at = 0) {
    if (!selected) return;
    const p = await apiGet<Page<Memory>>(
      `${base}/${selected}/memories?offset=${at}`,
    );
    setMemories((prev) => (at ? [...prev, ...p.items] : p.items));
    setMemoryNext(p.nextOffset);
  }
  return (
    <section className="card research-topics" aria-label="私有科研主题">
      <div className="research-topic-selector">
        <label>
          科研主题{" "}
          <select
            aria-label="科研主题"
            value={selected ?? ""}
            onChange={(e) => onSelect(e.target.value || null)}
          >
            <option value="">临时问答</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </label>
        {topicNext !== null && (
          <button type="button" onClick={() => void loadTopics(topicNext)}>
            更多主题
          </button>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            void mutate(async () => {
              const t = await apiPost<Topic>(base, { title: title.trim() });
              setTitle("");
              await loadTopics();
              onSelect(t.id);
            });
          }}
        >
          <input
            aria-label="新主题名称"
            placeholder="新主题名称"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button disabled={busy || !title.trim()}>新建主题</button>
        </form>
      </div>
      <p className="dim">
        主题与记忆仅本人可读。切换页面或断线不会取消正在运行的任务；暂停任务须点击继续。
      </p>
      {error && <ErrorNotice error={error} />}
      {selected && (
        <>
          {pending && (
            <div className="research-task-status" role="status">
              <strong>
                {pending.status === "running" || pending.status === "admitted"
                  ? "正在运行"
                  : pending.status === "paused"
                    ? "已暂停"
                    : "未完成"}
              </strong>
              ：{pending.question}
              {pending.error && <p>{pending.error}</p>}
              {["paused", "failed", "running"].includes(pending.status) && (
                <button
                  type="button"
                  disabled={busy || !consent}
                  onClick={() =>
                    void mutate(() =>
                      apiPost(`/api/v1/research-runs/${pending.id}/resume`, {
                        revision: pending.revision,
                        consentConfirmed: true,
                      }),
                    )
                  }
                >
                  继续任务
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void mutate(() =>
                    apiPost(`/api/v1/research-runs/${pending.id}/cancel`, {}),
                  )
                }
              >
                取消任务
              </button>
            </div>
          )}
          <details>
            <summary>服务端历史（{runs.length} 条已加载）</summary>
            <ol>
              {runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    disabled={!r.response}
                    onClick={() => r.response && onResult(r.response)}
                  >
                    {r.question}
                  </button>
                  <span className="dim">
                    {" "}
                    ·{" "}
                    {r.status === "completed"
                      ? "已完成"
                      : r.status === "cancelled"
                        ? "已取消"
                        : r.status === "paused"
                          ? "已暂停"
                          : "处理中"}
                  </span>
                </li>
              ))}
            </ol>
            {historyNext !== null && (
              <button
                type="button"
                onClick={() =>
                  void load(selected, historyNext).catch((e) =>
                    setError(toApiError(e)),
                  )
                }
              >
                加载更早的历史
              </button>
            )}
          </details>
          <button
            type="button"
            aria-expanded={showMemory}
            onClick={() => {
              setShowMemory(!showMemory);
              if (!showMemory)
                void readMemories().catch((e) => setError(toApiError(e)));
            }}
          >
            科研记忆
          </button>
          {showMemory && (
            <div className="research-memory">
              <p>
                候选记忆不等于事实。修改或停用会使旧摘要失效；停用后不再召回，历史执行记录与备份可能保留旧版本。
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void mutate(async () => {
                    await apiPost(`${base}/${selected}/memories`, {
                      kind: "constraint",
                      text: draft,
                      confirmed: true,
                    });
                    setDraft("");
                    await readMemories();
                  });
                }}
              >
                <label>
                  补充研究约束{" "}
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={8000}
                  />
                </label>
                <button disabled={busy || !draft.trim()}>保存约束</button>
              </form>
              <ul>
                {memories.map((m) => (
                  <li key={m.id}>
                    <span>
                      {m.kind} ·{" "}
                      {m.disabled
                        ? "已停用"
                        : m.level === "user_confirmed"
                          ? "本人确认"
                          : "待核实候选"}{" "}
                      · v{m.revision}
                    </span>
                    {editing?.id === m.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void mutate(async () => {
                            await apiPatch(
                              `${base}/${selected}/memories/${m.id}`,
                              {
                                revision: editing.revision,
                                text: editing.text,
                              },
                            );
                            setEditing(null);
                            await readMemories();
                          });
                        }}
                      >
                        <textarea
                          aria-label="修正记忆"
                          value={editing.text}
                          onChange={(e) =>
                            setEditing({ ...editing, text: e.target.value })
                          }
                        />
                        <button disabled={busy}>保存修正</button>
                        <button type="button" onClick={() => setEditing(null)}>
                          取消修改
                        </button>
                      </form>
                    ) : (
                      <>
                        <p>{m.body.text}</p>
                        {m.valid === false && (
                          <p className="dim">
                            来源已变化或不可访问，本项不再参与模型召回。
                          </p>
                        )}
                        {m.body.conditions?.length ? (
                          <p className="dim">
                            适用条件：{m.body.conditions.join("；")}
                          </p>
                        ) : null}
                        {(m.dependencies ?? []).length === 0 ? (
                          <small className="dim">本人输入或无来源候选</small>
                        ) : (
                          <div aria-label="记忆来源">
                            {m.dependencies.map((locator, index) => (
                              <button
                                type="button"
                                key={JSON.stringify(locator)}
                                onClick={() =>
                                  onOpenEvidence({ version: 1, locator })
                                }
                              >
                                来源 {index + 1} · v{locator.sourceVersion}
                              </button>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              id: m.id,
                              revision: m.revision,
                              text: m.body.text,
                            })
                          }
                        >
                          修正
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void mutate(async () => {
                          await apiPatch(
                            `${base}/${selected}/memories/${m.id}`,
                            { revision: m.revision, disabled: !m.disabled },
                          );
                          await readMemories();
                        })
                      }
                    >
                      {m.disabled ? "重新启用" : "停用"}
                    </button>
                  </li>
                ))}
              </ul>
              {memoryNext !== null && (
                <button
                  type="button"
                  onClick={() =>
                    void readMemories(memoryNext).catch((e) =>
                      setError(toApiError(e)),
                    )
                  }
                >
                  更多记忆
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void mutate(async () => {
                    await apiPost(`${base}/${selected}/compact`, {});
                    await readMemories();
                  })
                }
              >
                整理主题状态
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
