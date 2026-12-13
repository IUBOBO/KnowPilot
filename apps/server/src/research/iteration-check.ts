import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { MIGRATIONS } from "../db/migrations.ts";
import { markStoppedResearchRuns } from "./repo.ts";
import { backupBeforeMigration } from "./backup.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { loadConfig } from "../config.ts";
import { openDb } from "../db/index.ts";
import { createApp } from "../app.ts";
import { createSession, SESSION_COOKIE } from "../auth/session.ts";
import { ResearchRuntime, partitionPath } from "./runtime.ts";
import { admitRun, createTopic, history, runFor, listTopics } from "./repo.ts";
import { mockResearchModels } from "./check-support.ts";
import { settleRequest } from "./budget.ts";
import { remember, recall, compactResearch } from "./memory.ts";
import { currentUser, sourceValid } from "./sources.ts";
import {
  installationLease,
  backupInstallation,
  restoreInstallation,
} from "./backup.ts";
import { segmentForIndex, type AuthUser } from "@knowpilot/shared";
const root = mkdtempSync(join(tmpdir(), "kp-pi-iteration-")),
  dbPath = join(root, "business.sqlite");
const config = {
  ...loadConfig(),
  dbPath,
  uploadDir: join(root, "uploads"),
  deepseekApiKey: "fixture-no-network",
};
const { db, migration } = openDb(dbPath);
let assertions = 0;
function check(value: unknown, label: string) {
  assert.ok(value, label);
  assertions++;
}
const at = new Date().toISOString(),
  owner: AuthUser = {
    id: "owner",
    username: "owner",
    displayName: "Owner",
    role: "member",
    groupId: null,
  };
for (const id of ["owner", "other"])
  (await db.prepare(
    "INSERT INTO users(id,username,display_name,password_hash,role,created_at,updated_at) VALUES(?,?,?,'unused','member',?,?)",
  ).run(id, id, id, at, at));
let calls = 0;
const models = mockResearchModels({
    onCall: () => {
      calls++;
    },
  }),
  deps = { db, config, models };
const runtime = new ResearchRuntime(deps);
const app = (await createApp({
  ...deps,
  schemaVersion: migration.toVersion,
  startedAt: Date.now(),
}));
const cookies = new Map<string, string>();
for (const id of ["owner", "other"]) {
  const { token } = (await createSession(db, {
    userId: id,
    now: new Date(),
    idleDays: 1,
    maxDays: 1,
    ip: null,
    userAgent: null,
  }));
  cookies.set(id, `${SESSION_COOKIE}=${token}`);
}
const api = (path: string, method = "GET", body?: unknown, who = "owner") =>
  app.request("http://localhost" + path, {
    method,
    headers: { cookie: cookies.get(who)!, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
try {
  const topic = (await createTopic(db, owner.id, "durable topic"));
  check(
    (
      await api(
        `/api/v1/research-topics/${topic.id}`,
        undefined,
        undefined,
        "other",
      )
    ).status === 404,
    "foreign topic is 404",
  );
  const { run } = (await admitRun(db, owner, topic.id, "stable", "fixture question"));
  await Promise.all([
    runtime.execute(owner.id, run.id),
    runtime.execute(owner.id, run.id),
  ]);
  check(calls === 1, "duplicate submit makes one physical request");
  check((await history(db, owner.id, topic.id)).length === 1, "one business turn");
  check(
    (
      (await db
        .prepare("SELECT COUNT(*) AS n FROM ask_run_traces WHERE run_id=?")
        .get(run.id)) as { n: number }
    ).n === 1,
    "one trace projection",
  );
  check(
    (
      await api(
        `/api/v1/research-runs/${run.id}`,
        undefined,
        undefined,
        "other",
      )
    ).status === 404,
    "foreign run is 404",
  );
  check(
    (
      (await db
        .prepare("SELECT actual_tokens FROM research_requests WHERE run_id=?")
        .get(run.id)) as { actual_tokens: number }
    ).actual_tokens === 120,
    "provider usage settles reservation",
  );
  check(
    (
      (await db
        .prepare("SELECT cost_usd FROM research_requests WHERE run_id=?")
        .get(run.id)) as { cost_usd: number | null }
    ).cost_usd === 0,
    "catalog fixture price may be known zero",
  );
  const budgets = (await db
    .prepare("SELECT COUNT(*) AS n FROM research_requests WHERE run_id=?")
    .get(run.id)) as { n: number };
  new ResearchRuntime(deps);
  (await listTopics(db, owner.id));
  (await history(db, owner.id, topic.id));
  check(
    calls === 1 && budgets.n === 1,
    "read-only browsing never starts scheduler",
  );
  const outboxTopic = (await createTopic(db, owner.id, "projection fault")),
    outbox = (await admitRun(
      db,
      owner,
      outboxTopic.id,
      "outbox",
      "fixture outbox",
    )).run;
  const faulty = new ResearchRuntime(deps, {
    afterDurableResult: () => {
      throw new Error("fault between durable and projection");
    },
  });
  await assert.rejects(faulty.execute(owner.id, outbox.id));
  const callsBeforeReplay = calls;
  check(
    !(await db.prepare("SELECT 1 FROM ask_records WHERE run_id=?").get(outbox.id)),
    "failed projection not half written",
  );
  await runtime.execute(owner.id, outbox.id, true);
  check(
    calls === callsBeforeReplay,
    "durable outbox replay makes no additional model request",
  );
  check(
    (await runFor(db, owner.id, outbox.id)).projected === 1,
    "projection repaired after reopen",
  );
  const crashTopic = (await createTopic(db, owner.id, "hard crash")),
    crash = (await admitRun(db, owner, crashTopic.id, "crash", "fixture crash")).run;
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      fileURLToPath(new URL("./crash-worker.ts", import.meta.url)),
      dbPath,
      owner.id,
      crash.id,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("crash worker timeout"));
    }, 15000);
    child.stdout.on("data", (data) => {
      if (String(data).includes("MODEL_REQUEST_PENDING")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("worker exited " + code));
    });
  });
  child.kill("SIGKILL");
  await once(child, "exit");
  check(
    (await runFor(db, owner.id, crash.id)).status === "running",
    "hard crash leaves recoverable business identity",
  );
  (await markStoppedResearchRuns(db));
  check(
    (await runFor(db, owner.id, crash.id)).status === "paused",
    "startup shows paused state without opening a Harness",
  );
  const reservation = (await db
    .prepare(
      "SELECT actual_tokens,reserved_tokens FROM research_requests WHERE run_id=?",
    )
    .get(crash.id)) as { actual_tokens: number | null; reserved_tokens: number };
  check(
    reservation.actual_tokens === null && reservation.reserved_tokens > 0,
    "in-flight usage remains unknown and reserved",
  );
  await assert.rejects(runtime.execute(owner.id, crash.id));
  check(
    calls === callsBeforeReplay,
    "duplicate input after restart does not silently resume",
  );
  const lock = partitionPath(config, owner.id, crashTopic.id) + ".lock";
  if (existsSync(lock)) {
    const old = new Date(Date.now() - 60000);
    utimesSync(lock, old, old);
  }
  await runtime.execute(owner.id, crash.id, true);
  check(
    (await runFor(db, owner.id, crash.id)).status === "completed",
    "explicit resume recovers actual Durable SQLite after SIGKILL",
  );
  check(
    (
      (await db
        .prepare("SELECT COUNT(*) AS n FROM research_requests WHERE run_id=?")
        .get(crash.id)) as { n: number }
    ).n === 2,
    "old unknown spend plus one new request retained",
  );
  const cancelTopic = (await createTopic(db, owner.id, "cancel")),
    cancelRun = (await admitRun(
      db,
      owner,
      cancelTopic.id,
      "cancel",
      "fixture cancel",
    )).run;
  let started!: () => void;
  const inFlight = new Promise<void>((resolve) => {
    started = resolve;
  });
  const hanging = new ResearchRuntime({
    ...deps,
    models: mockResearchModels({ hang: true, onCall: () => started() }),
  });
  const pending = (hanging.execute(owner.id, cancelRun.id));
  const rejection = assert.rejects(pending);
  await inFlight;
  await hanging.cancel(owner.id, cancelRun.id);
  await rejection;
  check(
    (await runFor(db, owner.id, cancelRun.id)).status === "cancelled",
    "explicit cancel does not become resumable",
  );
  await assert.rejects(hanging.execute(owner.id, cancelRun.id, true));
  const pauseTopic = await createTopic(db, owner.id, 'explicit pause');
  const pauseRun = (await admitRun(db,owner,pauseTopic.id,'pause','分步整理现有资料')).run;
  let markRunning!: () => void;
  const startedPauseTest = new Promise<void>(resolve => { markRunning = resolve; });
  const slow = new ResearchRuntime({...deps, models:mockResearchModels({hang:true,onCall:markRunning})});
  const interrupted = assert.rejects(slow.execute(owner.id,pauseRun.id));
  await startedPauseTest;
  assert.equal(await slow.pause(owner.id,pauseRun.id),'paused');
  await interrupted;
  await assert.rejects(slow.execute(owner.id,pauseRun.id));
  await runtime.execute(owner.id,pauseRun.id,true);
  check((await runFor(db,owner.id,pauseRun.id)).status==='completed','explicit pause preserves checkpoint and requires explicit resume');
  const memory = (await remember(db, owner.id, topic.id, "object", {
    text: "论文 A 条件为低温",
    aliases: ["论文 A"],
    conditions: ["温度不高于 5 C"],
  }));
  const summary = (await compactResearch(db, owner, topic.id));
  check(
    summary.body_json.includes("5 C") && summary.level === "candidate",
    "compaction preserves condition and candidate level",
  );
  const patch = await api(
    `/api/v1/research-topics/${topic.id}/memories/${memory.id}`,
    "PATCH",
    { revision: 1, text: "论文 A 条件为常温" },
  );
  check(patch.status === 200, "memory correction path");
  check(
    (
      await api(
        `/api/v1/research-topics/${topic.id}/memories/${memory.id}`,
        "PATCH",
        { revision: 1, disabled: true },
      )
    ).status === 409,
    "stale memory revision is 409",
  );
  check(
    !(await recall(db, owner, topic.id, "低温")).some((m) => m.id === summary.id),
    "old derived summary removed from recall",
  );
  (await db.prepare(
    "INSERT INTO documents(id,title,material,content_hash,index_version,status,created_at) VALUES('doc','private evidence','paper','hash',1,'ready',?)",
  ).run(at));
  (await db.prepare(
    "INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,section_path,token_count) VALUES('chunk','doc',0,?,?,1,'[]',30)",
  ).run(
    "本页包含需要撤销的 SECRET_OLD。",
    segmentForIndex("本页包含需要撤销的 SECRET_OLD。"),
  ));
  const dep = {
    kind: "document" as const,
    documentId: "doc",
    chunkId: "chunk",
    sourceVersion: "1",
  };
  const sourced = (await remember(
    db,
    owner.id,
    topic.id,
    "claim",
    { text: "SECRET_OLD" },
    [dep],
  ));
  check(
    (await recall(db, owner, topic.id, "SECRET_OLD")).some((m) => m.id === sourced.id),
    "current source can recall candidate",
  );
  (await db.prepare("UPDATE documents SET index_version=2 WHERE id='doc'").run());
  check(
    !(await sourceValid(db, (await currentUser(db, owner.id)), dep)),
    "source version guard",
  );
  check(
    !(await recall(db, owner, topic.id, "SECRET_OLD")).some((m) => m.id === sourced.id),
    "changed source and derived claim excluded",
  );
  // The SDK payload hook runs after auth/payload assembly and before the simulated HTTP acceptance.
  const guardedTopic = (await createTopic(db, owner.id, "final outbound guard"));
  (await db.prepare("UPDATE documents SET index_version=1 WHERE id='doc'").run());
  (await remember(
    db,
    owner.id,
    guardedTopic.id,
    "constraint",
    { text: "SECRET_OUTBOUND" },
    [dep],
  ));
  const guardedRun = (await admitRun(
    db,
    owner,
    guardedTopic.id,
    "guarded",
    "独立问题",
  )).run;
  let accepted = 0,
    firstPayload = true;
  const acceptedContexts: unknown[] = [];
  const guardedModels = mockResearchModels({
    beforePayload: async () => {
      if (firstPayload) {
        firstPayload = false;
        (await db.prepare("UPDATE documents SET index_version=2 WHERE id='doc'").run());
      }
    },
    onCall: (context) => {
      accepted++;
      acceptedContexts.push(context);
    },
  });
  const guarded = new ResearchRuntime({ ...deps, models: guardedModels });
  await assert.rejects(guarded.execute(owner.id, guardedRun.id));
  check(accepted === 0, "revoked source blocks the final outbound payload");
  await guarded.execute(owner.id, guardedRun.id, true);
  check(
    accepted === 1 &&
      !JSON.stringify(acceptedContexts).includes("SECRET_OUTBOUND"),
    "resumption excludes raw and derived revoked text",
  );
  const clarifiedTopic = (await createTopic(db, owner.id, "ambiguous reference"));
  const clarified = (await admitRun(
    db,
    owner,
    clarifiedTopic.id,
    "ambiguous",
    "那篇的资助项目是什么？",
  )).run;
  const beforeClarification = calls;
  const clarification = await runtime.execute(owner.id, clarified.id);
  check(
    calls === beforeClarification &&
      clarification.answer.answer.includes("明确"),
    "missing research object requests clarification with zero model calls",
  );
  const offTopic = (await createTopic(db, owner.id, "feature rollback")),
    offRun = (await admitRun(db, owner, offTopic.id, "off", "feature disabled")).run;
  const beforeOff = calls;
  process.env["PI_RESEARCH_ENABLED"] = "0";
  await assert.rejects(runtime.execute(owner.id, offRun.id));
  delete process.env["PI_RESEARCH_ENABLED"];
  check(
    calls === beforeOff && (await history(db, owner.id, topic.id)).length > 0,
    "execution switch preserves readable history and makes no request",
  );
  await runtime.cancel(owner.id, offRun.id);
  const settledId = (
    (await db
      .prepare("SELECT id FROM research_requests WHERE run_id=?")
      .get(run.id)) as { id: string }
  ).id;
  const correctedUsage = {
    input: 150,
    output: 20,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 170,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  (await settleRequest(db, settledId, owner.id, "fixture", correctedUsage, true, 2));
  (await settleRequest(
    db,
    settledId,
    owner.id,
    "fixture",
    { ...correctedUsage, input: 1 },
    true,
    1,
  ));
  check(
    (
      (await db
        .prepare("SELECT actual_tokens FROM research_requests WHERE id=?")
        .get(settledId)) as { actual_tokens: number }
    ).actual_tokens === 170,
    "late usage correction is monotonic and deduplicated",
  );
  check(
    (
      (await db
        .prepare("SELECT COUNT(*) AS n FROM usage_events WHERE event_id=?")
        .get(settledId)) as { n: number }
    ).n === 1,
    "usage correction never inserts a second physical call",
  );
  check(
    partitionPath(config, owner.id, topic.id) !==
      partitionPath(
        { ...config, dbPath: join(root, "second.sqlite") },
        owner.id,
        topic.id,
      ),
    "same-folder business databases have distinct Durable roots",
  );
  const restoreTopic = (await createTopic(db, owner.id, "restore pending outbox")),
    restoreRun = (await admitRun(
      db,
      owner,
      restoreTopic.id,
      "restore-outbox",
      "恢复投影",
    )).run;
  const restoreFault = new ResearchRuntime(deps, {
    afterDurableResult: () => {
      throw new Error("fixture pending projection");
    },
  });
  await assert.rejects(restoreFault.execute(owner.id, restoreRun.id));
  const beforeRestoreCalls = calls;
  const backupPath = join(root, "joint-backup"),
    release = await installationLease(dbPath);
  await assert.rejects(installationLease(dbPath));
  check(true, "single installation writer lease");
  const manifest = await backupInstallation(dbPath, backupPath);
  await release();
  check(
    manifest.files.length >= 4,
    "joint backup contains business and private Durable partitions",
  );
  const restoredPath = (await (restoreInstallation(
    backupPath,
    join(root, "restored"),
  )));
  const restored = openDb(restoredPath);
  check(
    (
      (await restored.db.prepare("SELECT COUNT(*) AS n FROM research_runs").get()) as {
        n: number;
      }
    ).n >= 4,
    "joint restore preserves task map",
  );
  const restoredRuntime = new ResearchRuntime({
    db: restored.db,
    config: { ...config, dbPath: restoredPath },
    models,
  });
  await restoredRuntime.execute(owner.id, restoreRun.id, true);
  check(
    calls === beforeRestoreCalls,
    "restored Durable partition replays canonical outbox without another model call",
  );
  await restoredRuntime.shutdown();
  (await restored.db.close());
  await assert.rejects(restoreInstallation(backupPath, join(root, "restored")));
  check(true, "restore refuses overwrite");
  const legacyPath = join(root, "legacy-v60.sqlite"),
    legacy = new DatabaseSync(legacyPath);
  (await legacy.exec(
    "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)",
  ));
  for (const migration of MIGRATIONS.filter((m) => m.version <= 60)) {
    (await legacy.exec(migration.sql));
    const checksum = createHash("sha256")
      .update(migration.sql.replace(/\s+/g, " ").trim())
      .digest("hex");
    (await legacy
      .prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)")
      .run(migration.version, migration.name, checksum, at));
  }
  (await legacy
    .prepare(
      "INSERT INTO users(id,username,display_name,password_hash,role,created_at,updated_at) VALUES('legacy','legacy','Legacy','unused','member',?,?)",
    )
    .run(at, at));
  (await legacy.close());
  const releaseLegacy = await installationLease(legacyPath);
  const legacyBackup = await backupBeforeMigration(legacyPath);
  await releaseLegacy();
  const upgraded = openDb(legacyPath);
  check(
    upgraded.migration.fromVersion === 60 &&
      upgraded.migration.toVersion === MIGRATIONS.at(-1)!.version &&
      !!(await upgraded.db.prepare("SELECT 1 FROM users WHERE id='legacy'").get()),
    "real v60 schema migrates once without replacing users",
  );
  (await upgraded.db.close());
  check(
    legacyBackup !== null,
    "startup migration creates a pre-migration backup",
  );
  const oldRestored = await restoreInstallation(
    legacyBackup!,
    join(root, "legacy-restored"),
  );
  const oldDb = new DatabaseSync(oldRestored, { readOnly: true });
  check(
    (
      (await oldDb
        .prepare("SELECT MAX(version) AS v FROM schema_migrations")
        .get()) as { v: number }
    ).v === 60,
    "rollback restores the actual v60 schema into a new directory",
  );
  (await oldDb.close());
  console.log(
    `PI integration passed: ${assertions} assertions; actual SQLite/Harness, mock model, no external model requests.`,
  );
} finally {
  await runtime.shutdown();
  (await db.close());
  rmSync(root, { recursive: true, force: true });
}
