import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import { loadConfig } from "../config.ts";
import { openDb } from "../db/index.ts";
import { createLabModels } from "../agent/models.ts";
import { createTopic, admitRun, runFor } from "./repo.ts";
import { ResearchRuntime } from "./runtime.ts";
import type { AuthUser } from "@knowpilot/shared";
import { assertRequestFits } from "../agent/request-preflight.ts";
import { remember, recall, editMemory, compactResearch } from "./memory.ts";
const root = mkdtempSync(join(tmpdir(), "kp-durable-"));
const config = {
  ...loadConfig(),
  dbPath: join(root, "app.sqlite"),
  deepseekApiKey: "fixture-only-no-network",
};
const { db } = openDb(config.dbPath);
const owner: AuthUser = {
  id: "owner",
  username: "owner",
  displayName: "Owner",
  role: "member",
  groupId: null,
};
for (const id of ["owner", "other"])
  (await db.prepare(
    "INSERT INTO users(id,username,display_name,password_hash,role,created_at,updated_at) VALUES(?,?,?,'unused','member',datetime('now'),datetime('now'))",
  ).run(id, id, id));
const models = createLabModels();
let calls = 0;
models.streamSimple = (model) => {
  calls++;
  const stream = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: "assistant",
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: [
      {
        type: "toolCall",
        id: "submit-" + calls,
        name: "submit_answer",
        arguments: {
          answer: "当前没有可支持结论的依据。",
          quotes: [],
          evidence_gaps: ["缺少实测材料"],
          limits: ["仅验证执行"],
          confidence_notes: [],
          conflicts: [],
        },
      },
    ],
    usage: {
      input: 100,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 120,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "toolUse",
    timestamp: Date.now(),
  };
  queueMicrotask(() => {
    stream.push({ type: "done", reason: "toolUse", message });
    stream.end();
  });
  return stream;
};
const runtime = new ResearchRuntime({ db, config, models });
try {
  assert.throws(() =>
    assertRequestFits(
      { text: "超额" },
      { spent: 999, maxTokens: 1000, outputReserve: 100 },
    ),
  );
  const topic = (await createTopic(db, owner.id, "A 论文比较"));
  const m = (await remember(db, owner.id, topic.id, "object", {
    text: "论文 A 使用 SYNTH202601",
    aliases: ["A"],
    conditions: ["同一温度"],
  }));
  assert.equal(
    (await recall(db, owner, topic.id, "A")).some((x) => x.id === m.id),
    true,
  );
  await assert.rejects(async () => (await recall(db, { ...owner, id: "other" }, topic.id, "A")));
  const summary = (await compactResearch(db, owner, topic.id));
  assert.match(summary.body_json, /同一温度/);
  (await editMemory(db, owner.id, topic.id, m.id, 1, {
    text: "论文 A 使用 SYNTH202602",
  }));
  await assert.rejects(async () =>
    (await editMemory(db, owner.id, topic.id, m.id, 1, { disabled: true })),
  );
  assert.equal(
    (await recall(db, owner, topic.id, "SYNTH202601")).some((x) => x.id === summary.id),
    false,
  );
  (await remember(
    db,
    owner.id,
    topic.id,
    "claim",
    {
      text: "A 同时受 SYNTH202601 与 SYNTH202602 资助；未验证部署性能",
      conditions: ["不得推断排他资助"],
      unresolved: ["部署性能待测"],
    },
    [],
  ));
  const packed = (await compactResearch(db, owner, topic.id));
  assert.ok(
    [
      "SYNTH202601",
      "SYNTH202602",
      "未验证部署性能",
      "不得推断排他资助",
      "部署性能待测",
      "candidate",
    ].every((value) => packed.body_json.includes(value)),
  );
  const { run } = (await admitRun(
    db,
    owner,
    topic.id,
    "request-1",
    "A 的依据是什么？",
  ));
  const [a, b] = await Promise.all([
    runtime.execute(owner.id, run.id),
    runtime.execute(owner.id, run.id),
  ]);
  assert.equal(a.runId, b.runId);
  assert.equal(calls, 1);
  assert.equal((await runFor(db, owner.id, run.id)).status, "completed");
  assert.equal(
    (
      (await db
        .prepare("SELECT COUNT(*) AS n FROM ask_records WHERE run_id=?")
        .get(run.id)) as { n: number }
    ).n,
    1,
  );
  assert.equal(
    (await admitRun(db, owner, topic.id, "request-1", "A 的依据是什么？")).existing,
    true,
  );
  await assert.rejects(async () => (await admitRun(db, owner, topic.id, "request-1", "不同的问题")));
  const reopened = new ResearchRuntime({ db, config, models });
  await reopened.execute(owner.id, run.id);
  assert.equal(calls, 1);
  console.log(
    "Durable SQLite、稳定请求去重、原子投影、私有记忆、修订冲突及确定性压缩检查通过。",
  );
} finally {
  await runtime.shutdown();
  (await db.close());
  rmSync(root, { recursive: true, force: true });
}
