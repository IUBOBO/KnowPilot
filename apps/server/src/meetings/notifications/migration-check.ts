import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup,DatabaseSync } from 'node:sqlite';
import { migrate,openDb } from '../../db/index.ts';
import { MIGRATIONS } from '../../db/migrations.ts';

const root=mkdtempSync(join(tmpdir(),'knowpilot-notifications-migration-'));
const source=join(root,'source.sqlite'),copy=join(root,'before-notifications.sqlite'),target=join(root,'recovered.sqlite');
const current=MIGRATIONS.find(m=>m.name==='durable-meeting-notifications');
assert(current,'notification migration must be registered');
const old=new DatabaseSync(source);
try {
  (await old.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)'));
  for(const m of MIGRATIONS.filter(m=>m.version<current.version)){
    (await old.exec(m.sql));
    (await old.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
      .run(m.version,m.name,createHash('sha256').update(m.sql.replace(/\s+/g,' ').trim()).digest('hex'),'synthetic'));
  }
  (await old.prepare("INSERT INTO documents(id,material,title,content_hash,created_at) VALUES ('before-notification','paper','合成旧资料','old-fixture-hash','2026')").run());
  await backup(old,copy);
  // An existing table with the migration's last name causes its preceding SQL changes to roll back.
  (await old.exec('CREATE TABLE meeting_notification_audit(synthetic INTEGER)'));
  assert.throws(()=>migrate(old),/already exists/);
  assert.equal((await old.prepare("SELECT name FROM sqlite_master WHERE name='meeting_notification_preferences'").get()),undefined);
  assert.equal((await old.prepare('SELECT MAX(version) AS top FROM schema_migrations').get())?.['top'],current.version-1);
  assert.equal((await old.prepare("SELECT id FROM documents WHERE id='before-notification'").get())?.['id'],'before-notification');
} finally { (await old.close()); }
const prior=new DatabaseSync(copy,{readOnly:true});
try {
  assert.equal((await prior.prepare('PRAGMA integrity_check').get())?.['integrity_check'],'ok');
  await backup(prior,target);
} finally { (await prior.close()); }
const {db,migration}=openDb(target);
try {
  assert.equal(migration.fromVersion,current.version-1);
  const expected = MIGRATIONS.filter(m => m.version >= current.version);
  assert.equal(migration.toVersion,expected.at(-1)!.version);
  assert.deepEqual(migration.applied,expected.map(m => 'v'+m.version+':'+m.name));
  assert.equal((await db.prepare("SELECT title FROM documents WHERE id='before-notification'").get())?.['title'],'合成旧资料');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM meeting_notification_jobs').get())?.['n'],0);
  assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()),[]);
  assert.equal((await db.prepare('PRAGMA integrity_check').get())?.['integrity_check'],'ok');
} finally {(await db.close());}
console.log('PASS notification migration failure rolls back prior DDL; a verified pre-migration backup restores and migrates with existing data intact.');
