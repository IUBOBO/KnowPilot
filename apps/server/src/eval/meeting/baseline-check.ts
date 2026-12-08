import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { openDb } from '../../db/index.ts';
import { cycles, dstFixture, fixtureVersion, participants, privateMaterials } from './fixtures.ts';

const root = mkdtempSync(join(tmpdir(), 'knowpilot-v3-quality-'));
const { db, migration } = openDb(join(root, 'synthetic.sqlite'));
const addUser = db.prepare('INSERT INTO users(id, username, display_name, role, password_hash, created_at, updated_at) VALUES(?,?,?,?,?,?,?)');
for (const [id, role] of participants) (await addUser.run(id, id, id, role, 'fixture-disabled', cycles[0].scheduled, cycles[0].scheduled));
const privateDir = join(root, 'private');
mkdirSync(privateDir);
for (const material of privateMaterials) writeFileSync(join(privateDir, material.id + '.txt'), material.text);
assert.equal((await db.prepare('SELECT count(*) n FROM documents').get())?.n, 0);
const path = join(root, 'backup.sqlite');
await backup(db, path);
(await db.close());
copyFileSync(path, join(root, 'restored.sqlite'));
const restored = new DatabaseSync(join(root, 'restored.sqlite'), { readOnly: true });
try {
  assert.equal((await restored.prepare('PRAGMA integrity_check').get())?.integrity_check, 'ok');
  assert.deepEqual((await restored.prepare('PRAGMA foreign_key_check').all()), []);
  assert.deepEqual((await restored.prepare('SELECT id,role FROM users ORDER BY rowid').all()).map(r => [r.id,r.role]), participants);
  assert.equal((await restored.prepare('SELECT MAX(version) version FROM schema_migrations').get())?.version, migration.toVersion);
} finally { (await restored.close()); }
const days = (Date.parse(cycles[1].scheduled) - Date.parse(cycles[0].scheduled)) / 86400000;
assert.equal(days, 14);
const localHour = new Intl.DateTimeFormat('en-US', { timeZone: dstFixture.zone, hour: '2-digit', hourCycle: 'h23' });
for (const utc of [dstFixture.before, dstFixture.after]) assert.equal(localHour.format(new Date(utc)), '09');
console.log(JSON.stringify({ fixtureVersion, schemaVersion: migration.toVersion, root, users: participants.length, restore: 'PASS', scheduleFixture: 'PASS' }));
