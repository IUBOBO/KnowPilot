import { researchInputs, type RunInputs } from './provenance.ts';
import { cursorColumn } from '../db/dialect.ts';
import { filterAsync } from '../db/async-collections.ts';
import { everyAsync } from '../db/async-collections.ts';
import { randomUUID } from "node:crypto";
import { AppError, type AuthUser } from "@knowpilot/shared";
import { withWriteTransaction, type Db } from "../db/index.ts";
import { PgDatabase } from '../db/pg-database.ts';
import { sourceValid, type SourceDependency } from "./sources.ts";
import { now, topicFor } from "./repo.ts";
export const MEMORY_KINDS = [
  "goal",
  "constraint",
  "object",
  "claim",
  "query",
  "unresolved",
  "next_action",
  "summary",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export interface MemoryBody {
  text: string;
  aliases?: string[];
  conditions?: string[];
  unresolved?: string[];
  sourceRunId?: string;
  trackedInputs?: boolean;
  budgetRef?: string;
  corpusVersion?: string;
  outcome?: "found" | "none" | "partial";
}
export interface MemoryRow {
  id: string;
  topic_id: string;
  owner_id: string;
  kind: MemoryKind;
  body_json: string;
  dependencies_json: string;
  level: "candidate" | "user_confirmed";
  revision: number;
  disabled: number;
  created_at: string;
  updated_at: string;
}
export async function listMemories(
  db: Db,
  owner: string,
  topic: string,
  offset = 0,
): Promise<MemoryRow[]> {
  (await topicFor(db, owner, topic));
  return (await db
    .prepare(
      "SELECT * FROM research_memories WHERE owner_id=? AND topic_id=? ORDER BY updated_at DESC,id LIMIT 50 OFFSET ?",
    )
    .all(owner, topic, offset)) as unknown as MemoryRow[];
}
async function indexMemory(db: Db, row: MemoryRow): Promise<void> {
  // PG queries authoritative private memory inside the owner/topic scope; it never enters the team knowledge index.
  if(db instanceof PgDatabase)return;
  (await db.prepare("DELETE FROM research_memory_fts WHERE id=? AND owner_id=?").run(
    row.id,
    row.owner_id,
  ));
  if (!row.disabled) {
    const body = JSON.parse(row.body_json) as MemoryBody;
    (await db.prepare(
      "INSERT INTO research_memory_fts(id,topic_id,owner_id,text) VALUES(?,?,?,?)",
    ).run(
      row.id,
      row.topic_id,
      row.owner_id,
      [
        body.text,
        ...(body.aliases ?? []),
        ...(body.conditions ?? []),
        ...(body.unresolved ?? []),
      ].join(" "),
    ));
  }
}
export async function remember(
  db: Db,
  owner: string,
  topic: string,
  kind: MemoryKind,
  body: MemoryBody,
  dependencies: readonly SourceDependency[] = [],
  level: MemoryRow["level"] = "candidate",
): Promise<MemoryRow> {
  (await topicFor(db, owner, topic));
  if (
    !MEMORY_KINDS.includes(kind) ||
    !body.text.trim() ||
    body.text.length > (kind === "summary" ? 24000 : 8000) ||
    dependencies.length > (kind === "summary" ? 200 : 40)
  )
    throw new AppError("invalid_argument", "科研记忆内容或来源格式无效。");
  return (await withWriteTransaction(db, async () => {
    const id = randomUUID(),
      at = now();
    (await db.prepare(
      "INSERT INTO research_memories(id,topic_id,owner_id,kind,body_json,dependencies_json,level,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      topic,
      owner,
      kind,
      JSON.stringify(body),
      JSON.stringify(dependencies),
      level,
      at,
      at,
    ));
    const row = (await db
      .prepare("SELECT * FROM research_memories WHERE id=?")
      .get(id)) as unknown as MemoryRow;
    (await indexMemory(db, row));
    return row;
  }));
}
export async function editMemory(
  db: Db,
  owner: string,
  topic: string,
  id: string,
  revision: number,
  patch: { text?: string; conditions?: string[]; disabled?: boolean; confirmed?: boolean },
): Promise<MemoryRow> {
  (await topicFor(db, owner, topic));
  return (await withWriteTransaction(db, async () => {
    const row = (await db
      .prepare(
        "SELECT * FROM research_memories WHERE id=? AND owner_id=? AND topic_id=?",
      )
      .get(id, owner, topic)) as unknown as MemoryRow | undefined;
    if (!row) throw new AppError("not_found", "科研记忆不存在。");
    if (row.revision !== revision)
      throw new AppError(
        "invalid_argument",
        "科研记忆已更新，请刷新后重新修改。",
        { httpStatus: 409 },
      );
    if (
      patch.text !== undefined &&
      (!patch.text.trim() || patch.text.length > 8000)
    )
      throw new AppError("invalid_argument", "记忆文本须为 1–8000 字。");
    if (row.kind === "summary" && (patch.text !== undefined || patch.conditions !== undefined))
      throw new AppError("invalid_argument", "请更正原始记忆，再重新压缩。");
    const body = JSON.parse(row.body_json) as MemoryBody;
    if (patch.text !== undefined) body.text = patch.text;
    if (patch.conditions !== undefined) body.conditions = patch.conditions;
    const changed = (await db.prepare(
      "UPDATE research_memories SET body_json=?,disabled=?,level=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND topic_id=? AND revision=?",
    ).run(
      JSON.stringify(body),
      patch.disabled === undefined ? row.disabled : Number(patch.disabled),
      patch.confirmed
        ? "user_confirmed"
        : patch.text === undefined && patch.conditions === undefined
          ? row.level
          : "candidate",
      now(),
      id,
      owner,
      topic,
      revision,
    )).changes;
    if (!changed) throw new AppError("invalid_argument", "科研记忆已更新，请刷新后重新修改。", { httpStatus: 409 });
    (await db.prepare("INSERT INTO research_memory_events VALUES(?,?,?,?,?,?)").run(
      randomUUID(),
      id,
      owner,
      revision + 1,
      patch.disabled ? "disable" : "correct",
      now(),
    ));
    // Derived summaries depend on memory revision, and are disabled on any correction.
    const summaries = (await db
      .prepare(
        "SELECT * FROM research_memories WHERE owner_id=? AND topic_id=? AND kind='summary' AND disabled=0",
      )
      .all(owner, topic)) as unknown as MemoryRow[];
    for (const s of summaries) {
      (await db.prepare(
        "UPDATE research_memories SET disabled=1,revision=revision+1,updated_at=? WHERE id=? AND owner_id=?",
      ).run(now(), s.id, owner));
      (await indexMemory(db, { ...s, disabled: 1 }));
    }
    (await db.prepare(
      "UPDATE research_topics SET state_json='{}',revision=revision+1,updated_at=? WHERE id=? AND owner_id=?",
    ).run(now(), topic, owner));
    const result = (await db
      .prepare("SELECT * FROM research_memories WHERE id=? AND owner_id=?")
      .get(id, owner)) as unknown as MemoryRow;
    (await indexMemory(db, result));
    return result;
  }));
}
export async function memorySourcesValid(
  db: Db,
  user: AuthUser,
  row: MemoryRow,
  codeRoots: readonly string[],
): Promise<boolean> {
  if (row.owner_id !== user.id) return false;
  const body = JSON.parse(row.body_json) as MemoryBody;
  if (body.sourceRunId && !body.trackedInputs) {
    // Keep legacy derived memory only when its retained dependencies account for the original context.
    const origin = await db.prepare(
      "SELECT id,owner_id,topic_id,updated_at,projection_json,evidence_json FROM research_runs WHERE id=? AND topic_id=? AND owner_id=?",
    ).get(body.sourceRunId, row.topic_id, user.id) as RunInputs | undefined;
    const original = origin && await researchInputs(db, user, origin);
    const retained = new Set((JSON.parse(row.dependencies_json) as SourceDependency[]).map(dep => JSON.stringify(dep)));
    if (!original || !original.every(dep => retained.has(JSON.stringify(dep)))) return false;
  }
  if (!(await everyAsync(JSON.parse(row.dependencies_json) as SourceDependency[],
    dep => sourceValid(db, user, dep, codeRoots)))) return false;
  if (row.kind !== "summary") return true;
  if (row.disabled) return false;
  let entries: { id: string; revision: number; body?: MemoryBody }[];
  try { entries = JSON.parse(body.text); } catch { return false; }
  if (!Array.isArray(entries) || entries.some(e => !e || !e.id)) return false;
  for (const entry of entries) {
    const current = await db.prepare(
      "SELECT * FROM research_memories WHERE id=? AND owner_id=? AND topic_id=? AND kind<>'summary'",
    ).get(entry.id, user.id, row.topic_id) as unknown as MemoryRow | undefined;
    if (!current || current.disabled || current.revision !== entry.revision) return false;
    if (entry.body?.sourceRunId && !entry.body.trackedInputs &&
        !await memorySourcesValid(db, user, current, codeRoots)) return false;
  }
  return true;
}

/** Return only the current public projection, including for mutation responses. */
export async function publicMemory(db: Db, user: AuthUser, row: MemoryRow, codeRoots: readonly string[] = []) {
  const valid = await memorySourcesValid(db, user, row, codeRoots);
  const { body_json, dependencies_json, ...metadata } = row;
  const { trackedInputs: _tracked, ...body } = JSON.parse(body_json) as MemoryBody;
  return {
    ...metadata,
    body: valid ? body : { text: "来源已变化或不可访问，内容已隐藏。" },
    dependencies: valid ? (JSON.parse(dependencies_json) as SourceDependency[]).filter(dep => dep.kind !== "memory") : [],
    valid,
  };
}
export async function recall(
  db: Db,
  user: AuthUser,
  topic: string,
  query: string,
  codeRoots: readonly string[] = [],
): Promise<MemoryRow[]> {
  (await topicFor(db, user.id, topic));
  // Owner and topic restrictions apply inside SQL, before ranking and limits.
  const terms = [...new Set(query.match(/[\p{L}\p{N}_-]{2,32}/gu) ?? [])].slice(
    0,
    8,
  );
  const match = terms
    .filter((t) => t.length >= 3)
    .map((t) => '"' + t.replaceAll('"', '""') + '"')
    .join(" OR ");
  const ranked = db instanceof PgDatabase
    ? await db.prepare(`SELECT m.* FROM research_memories m WHERE m.owner_id=? AND m.topic_id=? AND m.disabled=0 AND m.kind<>'summary'
       AND EXISTS(SELECT 1 FROM json_each(?) term WHERE instr(lower(m.body_json),lower(term.value))>0) ORDER BY m.updated_at DESC,m.id LIMIT 20`)
        .all(user.id,topic,JSON.stringify(terms)) as unknown as MemoryRow[]
    : match
    ? ((await db
        .prepare(
          `SELECT m.* FROM research_memory_fts f JOIN research_memories m ON m.id=f.id
 WHERE research_memory_fts MATCH ? AND m.owner_id=? AND m.topic_id=? AND m.disabled=0 AND m.kind<>'summary' ORDER BY rank LIMIT 20`,
        )
        .all(match, user.id, topic)) as unknown as MemoryRow[])
    : [];
  const stable = (await db
    .prepare(
      "SELECT * FROM research_memories WHERE owner_id=? AND topic_id=? AND disabled=0 AND kind IN ('goal','constraint','object','unresolved','next_action') ORDER BY updated_at DESC LIMIT 201",
    )
    .all(user.id, topic)) as unknown as MemoryRow[];
  if (stable.length > 200)
    throw new AppError(
      "invalid_argument",
      "主题状态条目过多，请停用过时记忆或拆分主题；未静默丢弃约束与未解决事项。",
    );
  const current = (await filterAsync([
    ...new Map([...stable, ...ranked].map((row) => [row.id, row])).values(),
  ], async (row) => !row.disabled && (await memorySourcesValid(db, user, row, codeRoots))));
  const summary = (await db
    .prepare(
      `SELECT * FROM research_memories WHERE owner_id=? AND topic_id=? AND kind='summary' AND disabled=0 ORDER BY updated_at DESC,${cursorColumn(db)} DESC LIMIT 1`,
    )
    .get(user.id, topic)) as unknown as MemoryRow | undefined;
  let result = current;
  if (summary && (await memorySourcesValid(db, user, summary, codeRoots))) {
    const entries = JSON.parse(
      (JSON.parse(summary.body_json) as MemoryBody).text,
    ) as { id: string; revision: number }[];
    result = [
      summary,
      ...current.filter(
        (row) =>
          !entries.some(
            (entry) => entry.id === row.id && entry.revision === row.revision,
          ),
      ),
    ];
  }
  if (
    JSON.stringify(
      result.map((row) => ({
        kind: row.kind,
        body: JSON.parse(row.body_json),
        level: row.level,
        dependencies: JSON.parse(row.dependencies_json),
      })),
    ).length > 30000
  )
    throw new AppError(
      "context_overflow",
      "研究状态超过可安全携带的上下文，请停用过时记忆或拆分主题；未删除关键信息。",
    );
  return result;
}
/** Deterministic compaction: no extra model request, no semantic promotion, no dropped conditions. */
export async function compactResearch(
  db: Db,
  user: AuthUser,
  topic: string,
  codeRoots: readonly string[] = [],
): Promise<MemoryRow> {
  (await topicFor(db, user.id, topic));
  const rows = (await filterAsync((
    (await db
      .prepare(
        "SELECT * FROM research_memories WHERE owner_id=? AND topic_id=? AND disabled=0 AND kind<>'summary' ORDER BY created_at,id",
      )
      .all(user.id, topic)) as unknown as MemoryRow[]
  ), async (r) => !r.disabled && (await memorySourcesValid(db, user, r, codeRoots))));
  const serialized = rows.map((r) => ({
    id: r.id,
    revision: r.revision,
    kind: r.kind,
    level: r.level,
    body: JSON.parse(r.body_json),
    dependencies: JSON.parse(r.dependencies_json),
  }));
  // Refuse to silently truncate semantic state; callers may split topics or disable obsolete entries.
  if (JSON.stringify(serialized).length > 24000)
    throw new AppError(
      "invalid_argument",
      "主题状态过长，请先整理记忆或拆分主题；未截断条件和未解决事项。",
    );
  return (await remember(
    db,
    user.id,
    topic,
    "summary",
    { text: JSON.stringify(serialized) },
    [
      ...new Map(
        rows
          .flatMap((r) => JSON.parse(r.dependencies_json) as SourceDependency[])
          .map((dep) => [JSON.stringify(dep), dep]),
      ).values(),
    ],
  ));
}
