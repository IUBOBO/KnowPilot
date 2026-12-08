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
  executablePath: process.env.KP_UI_BROWSER,
});
try {
  const ctx = await browser.newContext({
    baseURL: origin,
    reducedMotion: "reduce",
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
  await page.goto("/ask");
  await page
    .getByRole("combobox", { name: "科研主题", exact: true })
    .selectOption(topic.id);
  await page.getByText(/服务端历史/).click();
  await page
    .getByRole("button", { name: "历史问题 32", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "加载更早的历史" }).click();
  await page.getByRole("button", { name: "历史问题 1", exact: true }).waitFor();
  await page.getByRole("button", { name: "科研记忆", exact: true }).click();
  await page
    .getByLabel("补充研究约束")
    .fill("温度保持在 5 C 以下，尚未验证部署。");
  await page.getByRole("button", { name: "保存约束", exact: true }).click();
  await page
    .getByText("温度保持在 5 C 以下，尚未验证部署。", { exact: true })
    .waitFor();
  await page
    .getByText("温度保持在 5 C 以下，尚未验证部署。", { exact: true })
    .locator("..")
    .getByRole("button", { name: "修正", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "修正记忆" })
    .fill("温度保持在 8 C 以下，尚未验证部署。");
  await page.getByRole("button", { name: "保存修正" }).click();
  await page
    .getByText("温度保持在 8 C 以下，尚未验证部署。", { exact: true })
    .waitFor();
  await page.reload();
  await page
    .getByRole("option", { name: "持续研究 A", exact: true })
    .waitFor({ state: "attached" });
  assert.equal(
    await page
      .getByRole("combobox", { name: "科研主题", exact: true })
      .inputValue(),
    topic.id,
  );
  await page.getByRole("button", { name: "科研记忆", exact: true }).click();
  await page
    .getByText("温度保持在 8 C 以下，尚未验证部署。", { exact: true })
    .waitFor();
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
  await page.getByLabel("新主题名称").fill("新的研究主题");
  await page.getByRole("button", { name: "新建主题", exact: true }).click();
  await page
    .getByRole("option", { name: "新的研究主题" })
    .waitFor({ state: "attached" });
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log(
    "PI browser passed: server history > 10, pagination, private topic restore, memory correction, desktop/360px layout.",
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
