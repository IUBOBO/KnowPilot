import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { preview } from 'vite';
import { createLabModels } from '../../server/src/agent/models.ts';
import { createApp } from '../../server/src/app.ts';
import { createSession, SESSION_COOKIE } from '../../server/src/auth/session.ts';
import { loadConfig } from '../../server/src/config.ts';
import { openDb } from '../../server/src/db/index.ts';
import { cycles, participants } from '../../server/src/eval/meeting/fixtures.ts';

// Isolated sessions and the same DB persist for the entire two-cycle scenario.
export async function withMeetingBrowser(scenario, configureSyntheticTransport, { sessionDays = 1 } = {}) {
  const runner = process.env.KP_UI_PLAYWRIGHT;
  assert(runner, 'Set KP_UI_PLAYWRIGHT to playwright/index.mjs');
  const { chromium } = await import(pathToFileURL(resolve(runner)).href);
  const root = await mkdtemp(join(tmpdir(), 'knowpilot-v3-browser-'));
  const dbPath = join(root, 'fixture.sqlite');
  const { db, migration } = openDb(dbPath);
  const config = {
    ...loadConfig(), repoRoot: root, dbPath, uploadDir: join(root, 'uploads'), dataRoot: join(root, 'datasets'),
    deepseekApiKey: undefined, modelBaseUrl: undefined, hfHome: join(root, 'hf'), embedModelDir: join(root, 'no-model'),
    codeRoots: [], ocrEnabled: false, rerankEnabled: false, rewriteEnabled: false, cookieSecure: false, sessionIdleDays: sessionDays,
  };
  const models = createLabModels();
  models.streamSimple = () => { throw Error('External models disabled in quality fixture'); };
  models.completeSimple = async () => { throw Error('External models disabled in quality fixture'); };
  configureSyntheticTransport?.(models,config);
  let api, web, browser;
  try {
    const now = new Date();
    const tokens = new Map();
    const insert = db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'fixture-disabled',?,?)");
    for (const [id, role] of participants) {
      insert.run(id, id, id, role, now.toISOString(), now.toISOString());
      tokens.set(id, (await createSession(db, { userId: id, now, idleDays: sessionDays, maxDays: sessionDays, ip: null, userAgent: null })).token);
    }
    const app = await createApp({ db, config, models, schemaVersion: migration.toVersion, startedAt: Date.now() });
    api = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    if (!api.listening) await once(api, 'listening');
    const target = 'http://127.0.0.1:' + api.address().port;
    web = await preview({ root: fileURLToPath(new URL('../', import.meta.url)),
      preview: { host: '127.0.0.1', port: 0, proxy: { '/api': target, '/health': target } } });
    const origin = 'http://127.0.0.1:' + web.httpServer.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.KP_UI_BROWSER || undefined });
    const sessions = new Map();
    async function principal(id) {
      if (sessions.has(id)) return sessions.get(id);
      assert(id === null || tokens.has(id), 'Unknown fixture principal');
      const context = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 800 } });
      if (id !== null) await context.addCookies([{ name: SESSION_COOKIE, value: tokens.get(id), url: origin, httpOnly: true }]);
      const page = await context.newPage();
      sessions.set(id, page);
      return page;
    }
    await scenario({ principal, db, root, origin, cycles, config });
  } finally {
    await browser?.close();
    if (web) await new Promise(done => web.httpServer.close(done));
    if (api) { api.closeAllConnections(); await new Promise(done => api.close(done)); }
    db.close();
  }
}
