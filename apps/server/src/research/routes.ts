import {
  AppError,
  parseAskDocumentScope,
  type AuthUser,
} from "@knowpilot/shared";
import type { Hono, Context } from "hono";
import type { Env } from "../app.ts";
import type { RoutePermission } from "../auth/routes.ts";
import {
  admitRun,
  createTopic,
  history,
  listTopics,
  now,
  responseOf,
  runFor,
  topicFor,
} from "./repo.ts";
import {
  compactResearch,
  editMemory,
  listMemories,
  remember,
  MEMORY_KINDS,
  type MemoryKind,
} from "./memory.ts";
import { currentUser, sourceValid, type SourceDependency } from "./sources.ts";
import { researchRuntime, type ResearchDeps } from "./runtime.ts";
const root = "/api/v1/research-topics";
export const researchPermissions: readonly RoutePermission[] = [
  ["GET", root],
  ["POST", root],
  ["GET", root + "/:topic"],
  ["PATCH", root + "/:topic"],
  ["GET", root + "/:topic/history"],
  ["POST", root + "/:topic/ask"],
  ["GET", root + "/:topic/memories"],
  ["POST", root + "/:topic/memories"],
  ["PATCH", root + "/:topic/memories/:memory"],
  ["POST", root + "/:topic/compact"],
  ["GET", "/api/v1/ask-records/:runId/reviews"],
  ["GET", "/api/v1/research-runs/:run"],
  ["POST", "/api/v1/research-runs/:run/resume"],
  ["POST", "/api/v1/research-runs/:run/cancel"],
].map(([method, path]) => ({ method: method!, path: path!, rule: "chat.use" }));
async function body(c: Context<Env>): Promise<Record<string, unknown>> {
  const value: unknown = await c.req.json().catch(() => {
    throw new AppError("invalid_argument", "请求不是有效 JSON。");
  });
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("invalid_argument", "请求体格式无效。");
  return value as Record<string, unknown>;
}
const offset = (c: Context<Env>) => {
  const n = Number(c.req.query("offset") ?? 0);
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000000)
    throw new AppError("invalid_argument", "分页位置无效。");
  return n;
};
function text(value: unknown, label: string, max = 8000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new AppError("invalid_argument", label + "格式无效。");
  return value.trim();
}
function revision(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1)
    throw new AppError("invalid_argument", "缺少有效 revision。");
  return Number(value);
}
export function registerResearchRoutes(
  app: Hono<Env>,
  deps: ResearchDeps,
): void {
  const { db } = deps,
    runtime = researchRuntime(deps);
  const owner = (c: Context<Env>): AuthUser => {
    const u = c.get("user");
    if (!u) throw new AppError("unauthenticated", "请先登录。");
    return currentUser(db, u.id);
  };
  app.get(root, (c) => {
    const u = owner(c),
      at = offset(c),
      items = listTopics(db, u.id, at);
    c.header("Cache-Control", "private, no-store");
    return c.json({ items, nextOffset: items.length === 30 ? at + 30 : null });
  });
  app.post(root, async (c) => {
    const u = owner(c),
      b = await body(c);
    const topic = createTopic(db, u.id, text(b.title, "主题名称", 120));
    remember(
      db,
      u.id,
      topic.id,
      "goal",
      {
        text:
          typeof b.goal === "string" ? text(b.goal, "研究目标") : topic.title,
      },
      [],
      "user_confirmed",
    );
    return c.json(topic, 201);
  });
  app.get(root + "/:topic", (c) => {
    const u = owner(c);
    c.header("Cache-Control", "private, no-store");
    return c.json(topicFor(db, u.id, c.req.param("topic")!));
  });
  app.patch(root + "/:topic", async (c) => {
    const u = owner(c),
      b = await body(c),
      id = c.req.param("topic")!;
    topicFor(db, u.id, id);
    const changed = db
      .prepare(
        "UPDATE research_topics SET title=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?",
      )
      .run(
        text(b.title, "主题名称", 120),
        now(),
        id,
        u.id,
        revision(b.revision),
      ).changes;
    if (!changed)
      throw new AppError("invalid_argument", "主题已更新，请刷新。", {
        httpStatus: 409,
      });
    return c.json(topicFor(db, u.id, id));
  });
  app.get(root + "/:topic/history", (c) => {
    const u = owner(c),
      at = offset(c);
    const items = history(db, u.id, c.req.param("topic")!, at);
    c.header("Cache-Control", "private, no-store");
    return c.json({
      items: items.map((r) => ({
        ...r,
        response: responseOf(r),
        response_json: undefined,
        evidence_json: undefined,
        projection_json: undefined,
      })),
      nextOffset: items.length === 30 ? at + 30 : null,
    });
  });
  app.post(root + "/:topic/ask", async (c) => {
    const u = owner(c),
      b = await body(c);
    if (b.consentConfirmed !== true)
      throw new AppError("invalid_argument", "提问前须确认云端处理。");
    const scope = parseAskDocumentScope(b.documentScope);
    if (b.documentScope !== undefined && !scope)
      throw new AppError("invalid_argument", "资料范围无效。");
    const { run } = admitRun(
      db,
      u,
      c.req.param("topic")!,
      text(b.clientRequestId, "请求标识", 128),
      text(b.question, "问题", 8000),
      scope,
    );
    if (run.status === "admitted")
      void runtime.execute(u.id, run.id).catch(() => {});
    return c.json(
      { id: run.id, status: run.status, response: responseOf(run) },
      202,
    );
  });
  app.get("/api/v1/ask-records/:runId/reviews", (c) => {
    const u = owner(c),
      runId = c.req.param("runId")!;
    const owned = db
      .prepare("SELECT 1 FROM ask_records WHERE run_id=? AND user_id=?")
      .get(runId, u.id);
    if (!owned) throw new AppError("not_found", "问答记录不存在。");
    const rows = db
      .prepare(
        "SELECT * FROM answer_reviews WHERE parent_run_id=? AND owner_id=? ORDER BY created_at DESC,id DESC LIMIT 20",
      )
      .all(runId, u.id) as unknown as {
      id: string;
      answer_hash: string;
      status: string;
      source_versions_json: string;
      result_json: string | null;
      reason: string | null;
    }[];
    c.header("Cache-Control", "private, no-store");
    return c.json({
      items: rows.map((row) => ({
        reviewId: row.id,
        answerHash: row.answer_hash,
        status: JSON.parse(row.source_versions_json).some(
          (dep: SourceDependency) =>
            !sourceValid(db, u, dep, deps.config.codeRoots),
        )
          ? "stale"
          : row.status,
        result: row.result_json ? JSON.parse(row.result_json) : null,
        reason: row.reason,
      })),
    });
  });
  app.get("/api/v1/research-runs/:run", (c) => {
    const u = owner(c),
      r = runFor(db, u.id, c.req.param("run")!);
    c.header("Cache-Control", "private, no-store");
    return c.json({
      id: r.id,
      topicId: r.topic_id,
      status: r.status,
      revision: r.revision,
      error: r.error,
      response: responseOf(r),
      engineVersion: topicFor(db, u.id, r.topic_id).engine_version,
      budget: db
        .prepare("SELECT * FROM research_budgets WHERE run_id=?")
        .get(r.id),
      requests: db
        .prepare(
          "SELECT id,purpose,status,reserved_tokens,actual_tokens,cost_usd FROM research_requests WHERE run_id=? ORDER BY started_at,id",
        )
        .all(r.id),
    });
  });
  app.post("/api/v1/research-runs/:run/resume", async (c) => {
    const u = owner(c),
      b = await body(c),
      r = runFor(db, u.id, c.req.param("run")!);
    if (b.consentConfirmed !== true)
      throw new AppError("invalid_argument", "继续前须确认云端处理。");
    if (r.revision !== revision(b.revision))
      throw new AppError("invalid_argument", "任务状态已更新，请刷新后继续。", {
        httpStatus: 409,
      });
    if (runtime.active.has(r.id))
      throw new AppError("invalid_argument", "任务已在运行。", {
        httpStatus: 409,
      });
    void runtime.execute(u.id, r.id, true).catch(() => {});
    return c.json({ id: r.id, status: "running" }, 202);
  });
  app.post("/api/v1/research-runs/:run/cancel", async (c) => {
    const u = owner(c);
    await runtime.cancel(u.id, c.req.param("run")!);
    return c.json({ cancelled: true });
  });
  app.get(root + "/:topic/memories", (c) => {
    const u = owner(c),
      at = offset(c),
      items = listMemories(db, u.id, c.req.param("topic")!, at);
    c.header("Cache-Control", "private, no-store");
    return c.json({
      items: items.map((m) => ({
        ...m,
        body: JSON.parse(m.body_json),
        dependencies: JSON.parse(m.dependencies_json),
        valid: (JSON.parse(m.dependencies_json) as SourceDependency[]).every(
          (dep) => sourceValid(db, u, dep, deps.config.codeRoots),
        ),
      })),
      nextOffset: items.length === 50 ? at + 50 : null,
      retention:
        "停用后不再参与模型召回。历史执行记录和备份可能保留旧版本；此操作不等同于物理删除。",
    });
  });
  app.post(root + "/:topic/memories", async (c) => {
    const u = owner(c),
      b = await body(c);
    if (!MEMORY_KINDS.includes(b.kind as MemoryKind) || b.kind === "summary")
      throw new AppError("invalid_argument", "记忆类型无效。");
    return c.json(
      remember(
        db,
        u.id,
        c.req.param("topic")!,
        b.kind as MemoryKind,
        { text: text(b.text, "记忆文本") },
        [],
        b.confirmed === true ? "user_confirmed" : "candidate",
      ),
      201,
    );
  });
  app.patch(root + "/:topic/memories/:memory", async (c) => {
    const u = owner(c),
      b = await body(c);
    if (b.disabled !== undefined && typeof b.disabled !== "boolean")
      throw new AppError("invalid_argument", "停用状态无效。");
    return c.json(
      editMemory(
        db,
        u.id,
        c.req.param("topic")!,
        c.req.param("memory")!,
        revision(b.revision),
        {
          ...(b.text === undefined ? {} : { text: text(b.text, "记忆文本") }),
          ...(typeof b.disabled === "boolean" ? { disabled: b.disabled } : {}),
          ...(b.confirmed === undefined
            ? {}
            : { confirmed: b.confirmed === true }),
        },
      ),
    );
  });
  app.post(root + "/:topic/compact", (c) => {
    const u = owner(c);
    return c.json(
      compactResearch(db, u, c.req.param("topic")!, deps.config.codeRoots),
    );
  });
}
