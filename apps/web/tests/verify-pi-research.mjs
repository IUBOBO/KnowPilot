import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { preview } from "vite";
import { openDb } from "../../server/src/db/index.ts";
import { createApp } from "../../server/src/app.ts";
import {
  createSession,
  SESSION_COOKIE,
} from "../../server/src/auth/session.ts";
import { loadConfig } from "../../server/src/config.ts";
import { mockResearchModels } from "../../server/src/research/check-support.ts";
import { researchRuntime } from "../../server/src/research/runtime.ts";
import { admitRun, createTopic } from "../../server/src/research/repo.ts";
const root = await mkdtemp(join(tmpdir(), "kp-pi-ui-"));
const shots = process.env.KP_PI_SHOTS ?? join(root, "screenshots");
await mkdir(shots, { recursive: true });
const { db, migration } = openDb(join(root, "app.sqlite"));
const t = new Date().toISOString();
for (const id of ["member", "other"])
  db.prepare(
    "INSERT INTO users(id,username,display_name,password_hash,role,created_at,updated_at) VALUES(?,?,?,'unused','member',?,?)",
  ).run(id, id, id, t, t);
const config = {
    ...loadConfig(),
    dbPath: join(root, "app.sqlite"),
    uploadDir: join(root, "uploads"),
    deepseekApiKey: "fixture-no-network",
  },
  deps = { db, config, models: mockResearchModels() };
const owner = {
  id: "member",
  username: "member",
  displayName: "member",
  role: "member",
  groupId: null,
};
const topic = await createTopic(db, owner.id, "持续研究 A");
await createTopic(db, "other", "其他成员的私人课题");
const runtime = await researchRuntime(deps);
for (let i = 1; i <= 32; i++) {
  const { run } = await admitRun(
    db,
    owner,
    topic.id,
    "history-" + i,
    "历史问题 " + i,
  );
  await runtime.execute(owner.id, run.id);
}
const api = serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (await createApp({
    ...deps,
    schemaVersion: migration.toVersion,
    startedAt: Date.now(),
  })).fetch,
});
if (!api.listening) await once(api, "listening");
const target = "http://127.0.0.1:" + api.address().port;
const web = await preview({
  root: fileURLToPath(new URL("../", import.meta.url)),
  preview: {
    host: "127.0.0.1",
    port: 0,
    proxy: { "/api": target, "/health": target },
  },
});
const origin = "http://127.0.0.1:" + web.httpServer.address().port;
const { chromium } = await import(
  pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href
);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.KP_UI_BROWSER ?? process.env.KP_UI_CHROME,
});
try {
  const ctx = await browser.newContext({
    baseURL: origin,
    reducedMotion: "reduce",
    viewport: { width: 1600, height: 1000 },
  });
  const { token } = await createSession(db, {
    userId: owner.id,
    now: new Date(),
    idleDays: 1,
    maxDays: 1,
    ip: null,
    userAgent: null,
  });
  await ctx.addCookies([
    { name: SESSION_COOKIE, value: token, url: origin, httpOnly: true },
  ]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", response => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/") && response.status() >= 400) errors.push(path+" returned "+response.status());
  });
  // SQLite serves the actual topic, run, and memory APIs. The surrounding workbench
  // also asks for workspace navigation and background counters which require PG.
  await page.route("**/api/v2/workspaces", route => route.fulfill({ json: {
    version: 2, legacyWorkspaceId: "pi-test",
    workspaces: [{ id: "pi-test", name: "合成实验室", role: "member", status: "active", revision: 1 }],
  } }));
  await page.route("**/api/v2/index-jobs", route =>
    route.fulfill({ json: { version: 2, jobs: [] } }));
  await page.route("**/api/v2/knowledge-jobs?view=active-count", route =>
    route.fulfill({ json: { version: 2, activeCount: 0 } }));
  await page.route(/\/api\/v2\/chat\/history\?/, route =>
    route.fulfill({ json: { version: 2, items: [], hasMore: false } }));
  await page.goto("/workbench?mode=deep");
  const select = page.getByRole("combobox", { name: "科研主题", exact: true });
  await select.selectOption(topic.id);
  assert.equal(await select.getByRole("option", { name: "其他成员的私人课题" }).count(), 0);
  const sidebar = page.getByRole("complementary", { name: "会话与资料" });
  await sidebar.getByRole("button", { name: "当前会话", exact: true }).click();
  const rows = sidebar.getByRole("button", { name: /^历史问题 \d+$/ });
  await sidebar.getByRole("button", { name: "历史问题 32", exact: true }).waitFor();
  assert.equal(await rows.count(), 30);
  await sidebar.getByRole("button", { name: "加载更早的历史" }).click();
  await sidebar.getByRole("button", { name: "历史问题 1", exact: true }).waitFor();
  assert.deepEqual(await rows.allTextContents(), Array.from({length:32}, (_,i) => "历史问题 " + (32-i)));
  await sidebar.getByRole("button", { name: "历史问题 1", exact: true }).click();

  const openMemory = page.getByRole("button", { name: "课题上下文", exact: true });
  const memory = page.getByRole("dialog", { name: "课题上下文", exact: true });
  const originalText = "温度保持在 5 C 以下，尚未验证部署。";
  const correctedText = "温度保持在 8 C 以下，尚未验证部署。";
  await openMemory.click();
  await memory.getByText("补充研究要求", { exact: true }).click();
  await memory.getByLabel("后续分析需要遵守什么？").fill(originalText);
  await memory.getByRole("button", { name: "保存要求", exact: true }).click();
  const original = memory.getByRole("listitem").filter({ hasText: originalText });
  await original.getByRole("button", { name: "记忆操作：研究要求" }).click();
  await page.getByRole("menuitem", { name: "修改说明", exact: true }).click();
  await memory.getByRole("textbox", { name: "修正记忆" }).fill(correctedText);
  await memory.getByRole("button", { name: "保存修改" }).click();
  await memory.getByText(correctedText, { exact: true }).waitFor();
  await page.reload();
  await select.getByRole("option", { name: "持续研究 A" }).waitFor({state: "attached"});
  assert.equal(await select.inputValue(), topic.id);
  await openMemory.click();
  await memory.getByText(correctedText, { exact: true }).waitFor();
  assert.equal(await memory.getByText(originalText, { exact: true }).count(), 0);
  await page.screenshot({
    path: join(shots, "research-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.screenshot({
    path: join(shots, "research-mobile.png"),
    fullPage: true,
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2,
    ),
    "mobile layout has no horizontal overflow",
  );
  await memory.getByRole("button", { name: "完成", exact: true }).click();
  await select.selectOption("action:new");
  const create = page.getByRole("dialog", { name: "新建研究课题" });
  await create.getByRole("textbox", { name: "课题名称" }).fill("新的研究主题");
  await create.getByRole("button", { name: "新建课题", exact: true }).click();
  await page
    .getByRole("option", { name: "新的研究主题" })
    .waitFor({ state: "attached" });
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log(
    "PI browser passed: 32 server-backed history entries across two pages, member isolation, reload, saved memory correction, desktop/360px layout and topic creation.",
  );
  await ctx.close();
} finally {
  await browser.close();
  await web.close();
  await runtime.shutdown();
  await new Promise((resolve) => api.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true });
}
