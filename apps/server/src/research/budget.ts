import { randomUUID } from "node:crypto";
import { AppError } from "@knowpilot/shared";
import type { Usage } from "@earendil-works/pi-ai";
import { withWriteTransaction, type Db } from "../db/index.ts";
import { assertRequestFits } from "../agent/request-preflight.ts";
import { insertUsageEvent, type UsagePurpose } from "../usage/repo.ts";
import { now } from "./repo.ts";
export class ResearchBudgetExceeded extends AppError {
  constructor(readonly reason: 'requests' | 'tokens' | 'wall', message: string) {
    super('quota_exceeded', message);
  }
}
export interface BudgetRow {
  max_tokens: number;
  max_requests: number;
  max_tools: number;
  max_wall_ms: number;
  elapsed_ms: number;
  tools: number;
  max_queries: number;
  queries: number;
}
export async function requestReservation(
  db: Db,
  runId: string,
  context: unknown,
  outputReserve: number,
  purpose: UsagePurpose,
  extraElapsed = 0,
): Promise<string> {
  return (await withWriteTransaction(db, async () => {
    const b = (await db
      .prepare("SELECT * FROM research_budgets WHERE run_id=?")
      .get(runId)) as unknown as BudgetRow;
    const used = (await db
      .prepare(
        "SELECT COUNT(*) AS calls,CAST(COALESCE(SUM(COALESCE(actual_tokens,reserved_tokens)),0) AS BIGINT) AS tokens FROM research_requests WHERE run_id=?",
      )
      .get(runId)) as { calls: number; tokens: number };
    if (used.calls >= b.max_requests)
      throw new ResearchBudgetExceeded("requests", "模型请求次数预算已用完。");
    if (b.elapsed_ms + extraElapsed >= b.max_wall_ms)
      throw new ResearchBudgetExceeded('wall', '本次任务时间预算已用完。');
    let reserved: number;
    try {
      reserved = assertRequestFits(context, {
        spent: used.tokens, maxTokens: b.max_tokens, outputReserve,
      });
    } catch (error) {
      if (error instanceof AppError) throw new ResearchBudgetExceeded('tokens', error.message);
      throw error;
    }
    const id = randomUUID();
    (await db.prepare(
      "INSERT INTO research_requests(id,run_id,purpose,reserved_tokens,status,started_at) VALUES(?,?,?,?,'pending',?)",
    ).run(id, runId, purpose, reserved, now()));
    return id;
  }));
}
export async function settleRequest(
  db: Db,
  id: string,
  owner: string,
  model: string,
  usage: Usage,
  knownPrice: boolean,
  revision = 1,
): Promise<void> {
  (await withWriteTransaction(db, async () => {
    const r = (await db
      .prepare(
        "SELECT run_id,purpose,status,started_at,usage_revision FROM research_requests WHERE id=?",
      )
      .get(id)) as
      | {
          run_id: string;
          purpose: UsagePurpose;
          status: string;
          started_at: string;
          usage_revision: number;
        }
      | undefined;
    if (!r || !Number.isSafeInteger(revision) || revision <= r.usage_revision)
      return;
    const tokens =
      usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
    const cost =
      knownPrice && Number.isFinite(usage.cost.total) ? usage.cost.total : null;
    (await db.prepare(
      "UPDATE research_requests SET actual_tokens=?,cost_usd=?,status='settled',settled_at=?,usage_revision=? WHERE id=?",
    ).run(tokens, cost, now(), revision, id));
    if (r.status !== "settled")
      (await insertUsageEvent(db, {
        eventId: id,
        runId: r.run_id,
        userId: owner,
        model,
        purpose: r.purpose,
        inputTokens: usage.input,
        outputTokens: usage.output,
        cacheRead: usage.cacheRead,
        cacheCreation: usage.cacheWrite,
        costUsd: cost,
        durationMs: Date.now() - Date.parse(r.started_at),
        createdAt: now(),
      }));
    else
      (await db.prepare(
        "UPDATE usage_events SET input_tokens=?,output_tokens=?,cache_read=?,cache_creation=?,cost_usd=? WHERE event_id=?",
      ).run(
        usage.input,
        usage.output,
        usage.cacheRead,
        usage.cacheWrite,
        cost,
        id,
      ));
    (await db.prepare("UPDATE usage_events SET request_id=? WHERE event_id=?").run(
      id,
      id,
    ));
  }));
}
export async function takeTool(db: Db, run: string, isQuery = false): Promise<void> {
  const changed = (await db
    .prepare(
      "UPDATE research_budgets SET tools=tools+1,queries=queries+? WHERE run_id=? AND tools<max_tools AND (?=0 OR queries<max_queries)",
    )
    .run(Number(isQuery), run, Number(isQuery))).changes;
  if (!changed)
    throw new AppError("upstream_unavailable", "工具调用预算已用完。");
}
