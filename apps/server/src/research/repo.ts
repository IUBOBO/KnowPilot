import {PgDatabase} from '../db/pg-database.ts';
import {bindTopicTurn} from '../chat/analysis-turns.ts';
import {admitRagState,type RagConsent} from '../retrieval/admission.ts';
import { cursorColumn } from '../db/dialect.ts';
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
  rag_profile_json?:string|null;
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
export async function topicFor(db: Db, owner: string, id: string): Promise<Topic> {
  const row = (await db
    .prepare("SELECT * FROM research_topics WHERE id=? AND owner_id=?")
    .get(id, owner)) as unknown as Topic | undefined;
  if (!row) throw new AppError("not_found", "研究会话不存在。");
  return row;
}
export async function listTopics(db: Db, owner: string, offset = 0) {
  return (await db
    .prepare(
      "SELECT id,title,engine_version,revision,created_at,updated_at FROM research_topics WHERE owner_id=? AND id NOT LIKE 'session-%' ORDER BY updated_at DESC,id LIMIT 30 OFFSET ?",
    )
    .all(owner, offset));
}
export async function createTopic(db: Db, owner: string, title: string): Promise<Topic> {
  const id = randomUUID(),
    at = now();
  (await db.prepare(
    "INSERT INTO research_topics(id,owner_id,title,created_at,updated_at) VALUES(?,?,?,?,?)",
  ).run(id, owner, title.trim().slice(0, 120), at, at));
  return (await topicFor(db, owner, id));
}
export async function runFor(db: Db, owner: string, id: string): Promise<ResearchRun> {
  const row = (await db
    .prepare("SELECT * FROM research_runs WHERE id=? AND owner_id=?")
    .get(id, owner)) as unknown as ResearchRun | undefined;
  if (!row) throw new AppError("not_found", "科研任务不存在。");
  return row;
}
/** One durable partition per personal conversation, independent of the question text. */
export function privateSessionPartition(db:Db,owner:string,thread:string):string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(thread))
    throw new AppError('invalid_argument','会话标识无效。');
  const identity=db instanceof PgDatabase?db.postgres.identity():undefined;
  if(db instanceof PgDatabase&&identity?.userId!==owner)throw new AppError('permission_denied','会话身份无效。');
  return 'session-'+hash([identity?.workspaceId??'local',owner,thread]);
}
export function requireDurableExecution() {
  if (process.env['PI_RESEARCH_ENABLED'] === '0')
    throw new AppError('invalid_argument','深入研究任务已停用，仍可查看历史记录。',{httpStatus:409});
}
export async function admitRun(
  db: Db,
  user: AuthUser,
  topicId: string,
  requestId: string,
  question: string,
  scope?: AskDocumentScopeV1,
  consent:RagConsent={},
    thread?:string,
): Promise<{ run: ResearchRun; existing: boolean }> {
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
  const privateSession=topicId.startsWith('session-');
  if(privateSession && (!thread || topicId!==privateSessionPartition(db,user.id,thread)))
    throw new AppError('invalid_argument','会话与任务不匹配。');
  if(!privateSession)await topicFor(db,user.id,topicId);
    const originalHash = consent.knowledgeProtocolVersion===3?hash([question,scope??null,consent]):hash([question,scope??null]);
    const requestHash=thread?hash([originalHash,thread]):originalHash;
  const ragState=await admitRagState(db,question,consent);
  return (await withWriteTransaction(db, async () => {
    if(privateSession) {
      const at=now();
      await db.prepare('INSERT INTO research_topics(id,owner_id,title,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
        .run(topicId,user.id,question.trim().slice(0,120),at,at);
      await topicFor(db,user.id,topicId);
    }
    if (db instanceof PgDatabase) await db.postgres.query(
      'SELECT id FROM research_topics WHERE id=$1 AND owner_id=$2 FOR UPDATE', [topicId, user.id],
    );
    const prior = (await db
      .prepare(
        "SELECT * FROM research_runs WHERE topic_id=? AND owner_id=? AND request_id=?",
      )
      .get(topicId, user.id, requestId)) as unknown as ResearchRun | undefined;
    if (prior) {
      if (prior.request_hash !== requestHash)
        throw new AppError("invalid_argument", "重复请求标识对应的内容不同。", {
          httpStatus: 409,
        });
      return { run: prior, existing: true };
    }
    requireDurableExecution();
    if (
      (await db
        .prepare(
          "SELECT 1 FROM research_runs WHERE topic_id=? AND status IN ('admitted','running','paused','failed')",
        )
        .get(topicId))
    )
      throw new AppError(
        "invalid_argument",
        "当前会话已有未结束的任务，继续或取消后可再次提问。",
        { httpStatus: 409 },
      );
    const id = randomUUID(),
      at = now();
    (await db.prepare(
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
    ));
      if(db instanceof PgDatabase){
        await db.postgres.query('UPDATE research_runs SET rag_profile_json=$1 WHERE id=$2',[JSON.stringify(ragState.snapshot()),id]);
        if(thread)await bindTopicTurn(db,thread,topicId,id,question);
      }
    (await db.prepare(
      "INSERT INTO research_budgets(run_id,max_tokens,max_requests,max_tools,max_wall_ms) VALUES(?,200000,16,15,300000)",
    ).run(id));
    (await db.prepare(
      "UPDATE research_topics SET updated_at=? WHERE id=? AND owner_id=?",
    ).run(at, topicId, user.id));
    return { run: (await runFor(db, user.id, id)), existing: false };
  }));
}
export async function history(db: Db, owner: string, topic: string, offset = 0, thread?:string) {
  (await topicFor(db, owner, topic));
  if(thread&&db instanceof PgDatabase){
    if(thread!=='legacy'&&!/^[0-9a-f-]{36}$/i.test(thread))throw new AppError('invalid_argument','会话标识无效。');
    return await db.postgres.query<ResearchRun&Record<string,unknown>>(`SELECT r.* FROM research_runs r
      LEFT JOIN chat_turns t ON t.id=r.id AND t.answer->>'format'='topic-session-v1'
      WHERE r.owner_id=$1 AND r.topic_id=$2 AND (($3='legacy' AND t.id IS NULL) OR t.thread_id=$3)
      ORDER BY r.started_at DESC,r.id DESC LIMIT 30 OFFSET $4`,[owner,topic,thread,offset]);
  }
  return (await db
    .prepare(
      `SELECT * FROM research_runs WHERE topic_id=? AND owner_id=? ORDER BY started_at DESC,${cursorColumn(db)} DESC LIMIT 30 OFFSET ?`,
    )
    .all(topic, owner, offset)) as unknown as ResearchRun[];
}
export function responseOf(run: ResearchRun): AskResponse | null {
  return run.response_json
    ? (JSON.parse(run.response_json) as AskResponse)
    : null;
}

/** Called only at process startup while holding the installation writer lease. No Harness is opened. */
export async function markStoppedResearchRuns(db: Db): Promise<void> {
  (await withWriteTransaction(db, async () => {
    (await db.prepare(
      "UPDATE research_runs SET status='paused',error='服务已重启，执行已暂停，请显式继续或取消。',revision=revision+1,updated_at=? WHERE status IN ('admitted','running')",
    ).run(now()));
    (await db.prepare(
      "UPDATE research_requests SET status='unknown' WHERE status='pending' AND actual_tokens IS NULL",
    ).run());
    (await db.prepare(
      "UPDATE answer_reviews SET status='failed',reason='服务已重启，本次复核未完成；不会自动重新请求。',updated_at=? WHERE status='running'",
    ).run(now()));
  }));
}
