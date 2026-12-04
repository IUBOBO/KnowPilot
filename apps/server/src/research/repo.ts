import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  type AskDocumentScopeV1,
  type AskResponse,
  type AuthUser,
} from "@knowpilot/shared";
import { withWriteTransaction, type Db } from "../db/index.ts";
export const now = () => new Date().toISOString();
export const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export interface Topic {
  id: string;
  owner_id: string;
  title: string;
  engine_version: string;
  revision: number;
  state_json: string;
  created_at: string;
  updated_at: string;
}
export interface ResearchRun {
  id: string;
  topic_id: string;
  owner_id: string;
  request_id: string;
  request_hash: string;
  question: string;
  scope_json: string | null;
  submission_id: string | null;
  model_id: string | null;
  status:
    "admitted" | "running" | "paused" | "completed" | "cancelled" | "failed";
  revision: number;
  response_json: string | null;
  error: string | null;
  evidence_json: string;
  projection_json: string | null;
  projected: number;
  started_at: string;
  updated_at: string;
}
export function topicFor(db: Db, owner: string, id: string): Topic {
  const row = db
    .prepare("SELECT * FROM research_topics WHERE id=? AND owner_id=?")
    .get(id, owner) as unknown as Topic | undefined;
  if (!row) throw new AppError("not_found", "科研主题不存在。");
  return row;
}
export function listTopics(db: Db, owner: string, offset = 0) {
  return db
    .prepare(
      "SELECT id,title,engine_version,revision,created_at,updated_at FROM research_topics WHERE owner_id=? ORDER BY updated_at DESC,id LIMIT 30 OFFSET ?",
    )
    .all(owner, offset);
}
export function createTopic(db: Db, owner: string, title: string): Topic {
  const id = randomUUID(),
    at = now();
  db.prepare(
    "INSERT INTO research_topics(id,owner_id,title,created_at,updated_at) VALUES(?,?,?,?,?)",
  ).run(id, owner, title.trim().slice(0, 120), at, at);
  return topicFor(db, owner, id);
}
export function runFor(db: Db, owner: string, id: string): ResearchRun {
  const row = db
    .prepare("SELECT * FROM research_runs WHERE id=? AND owner_id=?")
    .get(id, owner) as unknown as ResearchRun | undefined;
  if (!row) throw new AppError("not_found", "科研任务不存在。");
  return row;
}
export function admitRun(
  db: Db,
  user: AuthUser,
  topicId: string,
  requestId: string,
  question: string,
  scope?: AskDocumentScopeV1,
): { run: ResearchRun; existing: boolean } {
  if (
    !requestId.trim() ||
    requestId.length > 128 ||
    !question.trim() ||
    question.length > 8000
  )
    throw new AppError(
      "invalid_argument",
      "问题须为 1–8000 字，请求标识须为 1–128 字。",
    );
  topicFor(db, user.id, topicId);
  const requestHash = hash([question, scope ?? null]);
  return withWriteTransaction(db, () => {
    const prior = db
      .prepare(
        "SELECT * FROM research_runs WHERE topic_id=? AND owner_id=? AND request_id=?",
      )
      .get(topicId, user.id, requestId) as unknown as ResearchRun | undefined;
    if (prior) {
      if (prior.request_hash !== requestHash)
        throw new AppError("invalid_argument", "重复请求标识对应的内容不同。", {
          httpStatus: 409,
        });
      return { run: prior, existing: true };
    }
    if (
      db
        .prepare(
          "SELECT 1 FROM research_runs WHERE topic_id=? AND status IN ('admitted','running','paused','failed')",
        )
        .get(topicId)
    )
      throw new AppError(
        "invalid_argument",
        "主题中已有未结束任务，请继续或取消后再提问。",
        { httpStatus: 409 },
      );
    const id = randomUUID(),
      at = now();
    db.prepare(
      "INSERT INTO research_runs(id,topic_id,owner_id,request_id,request_hash,question,scope_json,status,started_at,updated_at) VALUES(?,?,?,?,?,?,?,'admitted',?,?)",
    ).run(
      id,
      topicId,
      user.id,
      requestId,
      requestHash,
      question,
      scope ? JSON.stringify(scope) : null,
      at,
      at,
    );
    db.prepare(
      "INSERT INTO research_budgets(run_id,max_tokens,max_requests,max_tools,max_wall_ms) VALUES(?,200000,16,15,300000)",
    ).run(id);
    db.prepare(
      "UPDATE research_topics SET updated_at=? WHERE id=? AND owner_id=?",
    ).run(at, topicId, user.id);
    return { run: runFor(db, user.id, id), existing: false };
  });
}
export function history(db: Db, owner: string, topic: string, offset = 0) {
  topicFor(db, owner, topic);
  return db
    .prepare(
      "SELECT * FROM research_runs WHERE topic_id=? AND owner_id=? ORDER BY started_at DESC,rowid DESC LIMIT 30 OFFSET ?",
    )
    .all(topic, owner, offset) as unknown as ResearchRun[];
}
export function responseOf(run: ResearchRun): AskResponse | null {
  return run.response_json
    ? (JSON.parse(run.response_json) as AskResponse)
    : null;
}

/** Called only at process startup while holding the installation writer lease. No Harness is opened. */
export function markStoppedResearchRuns(db: Db): void {
  withWriteTransaction(db, () => {
    db.prepare(
      "UPDATE research_runs SET status='paused',error='服务已重启，执行已暂停，请显式继续或取消。',revision=revision+1,updated_at=? WHERE status IN ('admitted','running')",
    ).run(now());
    db.prepare(
      "UPDATE research_requests SET status='unknown' WHERE status='pending' AND actual_tokens IS NULL",
    ).run();
    db.prepare(
      "UPDATE answer_reviews SET status='failed',reason='服务已重启，本次复核未完成；不会自动重新请求。',updated_at=? WHERE status='running'",
    ).run(now());
  });
}
