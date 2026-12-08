import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { preview } from 'vite';
import { openDb } from '../apps/server/src/db/index.ts';
import { createApp } from '../apps/server/src/app.ts';
import { startGrowthWorker } from '../apps/server/src/growth/advice.ts';
import { fixtureDeps, seedGrowth } from './fixtures/growth/fixture.mjs';

const root = fileURLToPath(new URL('../tmp/growth-demo/', import.meta.url)),
  marker = join(root, 'demo-login.json');
mkdirSync(root, { recursive: true });
if (!existsSync(marker)) {
  if (readdirSync(root).length) throw Error('演示目录包含未知文件，请另行核对。');
  writeFileSync(
    marker,
    JSON.stringify({
      purpose: 'KnowPilot synthetic growth preview',
      password: 'Study-' + randomBytes(6).toString('hex'),
    }),
    { flag: 'wx' },
  );
}
const login = JSON.parse(readFileSync(marker, 'utf8'));
if (login.purpose !== 'KnowPilot synthetic growth preview') throw Error('不识别此演示数据库目录。');
const database = join(root, 'growth.sqlite');
if (!existsSync(database)) {
  const staged = join(root, 'seed-' + randomBytes(6).toString('hex') + '.sqlite'),
    { db } = openDb(staged);
  try {
    await seedGrowth(fixtureDeps(db, root), login.password);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  renameSync(staged, database);
}
const { db, migration } = openDb(database),
  d = fixtureDeps(db, root);
const apiPort = Number(process.env.GROWTH_API_PORT ?? 3086),
  port = Number(process.env.GROWTH_WEB_PORT ?? 5186);
const api = serve({
  hostname: '127.0.0.1',
  port: apiPort,
  fetch: (await createApp({ ...d, schemaVersion: migration.toVersion, startedAt: Date.now() })).fetch,
});
const stop = startGrowthWorker(d);
const target = 'http://127.0.0.1:' + apiPort;
const web = await preview({
  root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
  preview: { host: '127.0.0.1', port, strictPort: true, proxy: { '/api': target, '/health': target } },
});
console.log('科研成长演示已启动 http://127.0.0.1:' + port + '/research-history?person=lin');
async function shutdown() {
  await stop();
  web.httpServer.close();
  api.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
