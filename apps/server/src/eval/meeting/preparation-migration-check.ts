import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup,DatabaseSync } from 'node:sqlite';
import { migrate,openDb } from '../../db/index.ts';
import { MIGRATIONS } from '../../db/migrations.ts';

const root=mkdtempSync(join(tmpdir(),'knowpilot-preparation-migration-'));
const source=join(root,'source.sqlite'),copy=join(root,'before-preparation.sqlite'),target=join(root,'recovered.sqlite');
const current=MIGRATIONS.find(m=>m.version===55);
assert(current,'preparation migration must be registered');
const old=new DatabaseSync(source);
try {
  (await old.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)'));
  for(const m of MIGRATIONS.filter(m=>m.version<current.version)){
    (await old.exec(m.sql));
    (await old.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
      .run(m.version,m.name,createHash('sha256').update(m.sql.replace(/\s+/g,' ').trim()).digest('hex'),'synthetic'));
  }
  (await old.prepare("INSERT INTO documents(id,material,title,content_hash,created_at) VALUES ('before-preparation','paper','合成旧资料','old-fixture-hash','2026')").run());
  await backup(old,copy);
  // Fail the migration ledger write after its schema DDL has executed.
  (await old.exec("CREATE TRIGGER fail_v55 BEFORE INSERT ON schema_migrations WHEN NEW.version=55 BEGIN SELECT RAISE(ABORT,'synthetic migration failure'); END"));
  assert.throws(()=>migrate(old),/synthetic migration failure/);
  assert.equal((await old.prepare("SELECT name FROM sqlite_master WHERE name='meeting_preparation_versions'").get()),undefined);
  assert.equal((await old.prepare('SELECT MAX(version) AS top FROM schema_migrations').get())?.['top'],current.version-1);
  assert.equal((await old.prepare("SELECT id FROM documents WHERE id='before-preparation'").get())?.['id'],'before-preparation');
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
  assert.equal((await db.prepare("SELECT title FROM documents WHERE id='before-preparation'").get())?.['title'],'合成旧资料');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM meeting_preparation_versions').get())?.['n'],0);
  assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()),[]);
  assert.equal((await db.prepare('PRAGMA integrity_check').get())?.['integrity_check'],'ok');
} finally {(await db.close());}
console.log('PASS v55 migration ledger failure rolls back report DDL; a verified pre-migration backup restores and migrates with existing data intact.');
