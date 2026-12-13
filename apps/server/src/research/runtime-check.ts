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
import { createTopic, admitRun, listTopics, privateSessionPartition, runFor } from "./repo.ts";
import { ResearchRuntime } from "./runtime.ts";
import { AppError, ROLE_PERMISSIONS, segmentForIndex, type AuthUser } from "@knowpilot/shared";
import { authorizeTool, retryRead } from "../agent/tool-access.ts";
import { mockResearchModels } from "./check-support.ts";
import { queryLedger } from "../retrieval/records.ts";
import { runAsk } from "../agent/ask-run.ts";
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
  const thread=crypto.randomUUID(),otherThread=crypto.randomUUID();
  const partition=privateSessionPartition(db,owner.id,thread);
  assert.notEqual(partition,privateSessionPartition(db,"other",thread));
  assert.notEqual(partition,privateSessionPartition(db,owner.id,otherThread));
  const admitSession=()=>admitRun(db,owner,partition,"one-session-request","逐份核对归档材料",undefined,{},thread);
  const firstSessionRun=await admitSession();
  assert.equal((await admitSession()).run.id,firstSessionRun.run.id);
  await assert.rejects(admitRun(db,owner,partition,"wrong-thread","继续核对",undefined,{},otherThread));
  assert(!(await listTopics(db,owner.id)).some(row=>row.id===partition));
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
  const ledgerTopic = await createTopic(db, owner.id, "台账访问范围");
  const ledgerRun = (await admitRun(db, owner, ledgerTopic.id, "own", "列出当前可见的登记记录")).run;
  for (const id of ["owner", "other"]) {
    const t = new Date().toISOString();
    await db.prepare("INSERT INTO submissions(id,user_id,title,status,created_at,updated_at) VALUES(?,?,?,'preparing',?,?)")
      .run("s-"+id, id, id+"-submission", t, t);
    await db.prepare("INSERT INTO patents(id,name,owner_user_id,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run("p-"+id, id+"-patent", id, id, t, t);
  }
  const originalGrants = ROLE_PERMISSIONS.member;
  let turn = 0, transcript = "";
  const ownRuntime = new ResearchRuntime({db, config, models: mockResearchModels({toolCall(context) {
    transcript += JSON.stringify(context);
    if (turn++ === 0) {
      ROLE_PERMISSIONS.member = originalGrants.filter(p => p !== "submission.read.all" && p !== "patent.read.all");
      return {name:"query_submissions", arguments:{}};
    }
    if (turn === 2) return {name:"query_patents", arguments:{}};
    return {name:"submit_answer", arguments:{answer:"已核对可见记录。",quotes:[],evidence_gaps:[],limits:[],confidence_notes:[],conflicts:[]}};
  }})});
  try {
    await ownRuntime.execute(owner.id, ledgerRun.id);
    assert.ok(transcript.includes("owner-submission") && transcript.includes("owner-patent"), "own grants admit both ledger tools");
    assert.ok(!transcript.includes("other-submission") && !transcript.includes("other-patent"), "revoked all-scope does not expose others' rows");
    ROLE_PERMISSIONS.member = ROLE_PERMISSIONS.member.filter(p => p !== "submission.read.own" && p !== "patent.read.own");
    for (const tool of ["query_submissions", "query_patents"]) {
      await assert.rejects(authorizeTool(db, owner, tool, new AbortController().signal), {code: "permission_denied"});
    }
    const blocked = await queryLedger(db, {type:"M-SUBMIT",keyword:undefined,limit:10,offset:0,status:undefined}, {user:owner}, new Date().toISOString());
    assert.equal(blocked.matched, 0);
  } finally { ROLE_PERMISSIONS.member = originalGrants; }
  const gapTopic = await createTopic(db, owner.id, "未覆盖的比较");
  const gapRun = (await admitRun(db, owner, gapTopic.id, "gap", "比较材料 ALPHA 和 BETA 的测量条件")).run;
  const partial = await runtime.execute(owner.id, gapRun.id);
  assert.equal(partial.delivery.stopReason, "no_new_evidence");
  assert.equal(partial.answer.rounds, 2);
  assert.ok(partial.answer.evidenceGaps.some(gap => gap.includes("ALPHA")));
  assert.ok(partial.answer.limits.some(limit => limit.includes("连续两次")));
  const limitedRun = (await admitRun(db, owner, gapTopic.id, "budget", "比较 GAMMA 和 DELTA 的测量条件")).run;
  await db.prepare("UPDATE research_budgets SET max_queries=1 WHERE run_id=?").run(limitedRun.id);
  const limited = await runtime.execute(owner.id, limitedRun.id);
  assert.equal(limited.delivery.stopReason, "rounds");
  assert.equal(limited.answer.rounds, 1);
  const zeroRun = (await admitRun(db, owner, gapTopic.id, "zero", "模型费用用完")).run;
  await db.prepare("UPDATE research_budgets SET max_requests=0 WHERE run_id=?").run(zeroRun.id);
  const before = calls;
  assert.equal((await runtime.execute(owner.id, zeroRun.id)).delivery.stopReason, "requests");
  assert.equal(calls, before);
  const temp = await runAsk({db, config, models}, {question: gapRun.question, consentConfirmed: true, user: owner});
  assert.equal(temp.delivery.stopReason, "no_new_evidence");
  assert.equal(temp.answer.rounds, 2);
  for (const [name, text] of [["ALPHA", "ALPHA requires twelve hours of cold storage."], ["BETA", "BETA requires six hours of cold storage."]] as const) {
    await db.prepare("INSERT INTO documents(id,title,material,content_hash,index_version,status,created_at) VALUES (?,?, 'paper',?,1,'ready',?)")
      .run(name, name, name, new Date().toISOString());
    await db.prepare("INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,section_path,token_count) VALUES (?,?,0,?,?,1,'[]',?)")
      .run(name+"-chunk", name, text, segmentForIndex(text), text.length);
  }
  const foundRun = (await admitRun(db, owner, gapTopic.id, "found", "比较 ALPHA 和 BETA")).run;
  let readBoth = false;
  const comparison = new ResearchRuntime({db, config, models: mockResearchModels({toolCall(context) {
    const {evidence} = JSON.parse((context as {messages:{content:string}[]}).messages.at(-1)!.content) as {evidence:string};
    readBoth ||= evidence.includes("ALPHA requires twelve") && evidence.includes("BETA requires six");
    return {name:"submit_answer", arguments:{answer:"两份材料的冷藏要求分别为十二和六小时。",quotes:[],evidence_gaps:[],limits:[],confidence_notes:[],conflicts:[]}};
  }})});
  const found = await comparison.execute(owner.id, foundRun.id);
  assert.ok(readBoth, "both document goals read before submission: " + found.answer.evidenceGaps.join(", "));
  assert.ok(found.answer.rounds >= 1 && found.answer.rounds <= 2);
  assert.equal(found.delivery.stopReason, "completed");
  let reads = 0, rechecks = 0;
  const signal = new AbortController().signal;
  assert.equal(await retryRead(async () => {
    if (++reads === 1) throw new AppError("upstream_unavailable", "fixture", {retryDelayMs: 1});
    return "evidence";
  }, async () => { rechecks++; }, signal), "evidence");
  assert.equal(reads, 2);
  assert.equal(rechecks, 1);
  reads = 0;
  const cancel = new AbortController();
  await assert.rejects(retryRead(async () => {
    reads++;
    cancel.abort();
    throw new AppError("rate_limited", "fixture", {retryDelayMs: 1000});
  }, async () => assert.fail("cancelled retry was admitted"), cancel.signal));
  assert.equal(reads, 1);
  const writeRun = (await admitRun(db, owner, gapTopic.id, "write-receipt", "保存待核条件")).run;
  let requests = 0;
  let sawReceipt = false;
  const writer = new ResearchRuntime({db, config, models: mockResearchModels({
    toolCall(context) {
      if (requests++ === 0) return {name:"remember_research_state", arguments:{
        updates:[{kind:"constraint",text:"复测前先核对预冷时间",aliases:[],conditions:[],evidence_ids:[]}],
      }};
      sawReceipt = /"receiptId":"[a-f0-9]{64}"/.test((context as {messages:{content:string}[]}).messages.at(-1)!.content);
      return {name:"submit_answer", arguments:{
        answer:"保存了待核条件。",quotes:[],evidence_gaps:[],limits:[],confidence_notes:[],conflicts:[],
      }};
    }
  })}, {afterDurableResult: () => { throw Error("fixture interruption before projection"); }});
  await assert.rejects(writer.execute(owner.id, writeRun.id));
  assert.ok(sawReceipt, "second request sees the committed receipt");
  const paid = calls;
  await runtime.execute(owner.id, writeRun.id, true);
  await runtime.execute(owner.id, writeRun.id);
  assert.equal(calls, paid, "projection retry has no model cost");
  const writes = await db.prepare("SELECT COUNT(*) AS n FROM research_memories WHERE topic_id=? AND kind='constraint'").get(gapTopic.id);
  assert.equal(writes?.n, 1, "exactly one committed write after recovery");
  console.log("持久和临时补读、无新增停止、预算收尾、重试取消与恢复写入回执验证通过。");
  console.log(
    "Durable SQLite、稳定请求去重、原子投影、私有记忆、修订冲突及确定性压缩检查通过。",
  );
} finally {
  await runtime.shutdown();
  (await db.close());
  rmSync(root, { recursive: true, force: true });
}
