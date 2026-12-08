/** Runs in a new process, read-only; it never opens a Harness or schedules a model. */
import { DatabaseSync } from 'node:sqlite';

const [path, ownerId, researchThread] = process.argv.slice(2);
if (!path || !ownerId || !researchThread) throw new Error('Expected fixture db, owner and thread');
const db = new DatabaseSync(path, { readOnly: true });
try {
  const row = (await db.prepare('SELECT state_json FROM pi_fixture_snapshots WHERE owner_id=? AND research_thread=?')
    .get(ownerId, researchThread)) as { state_json: string } | undefined;
  process.stdout.write(JSON.stringify({ pid: process.pid, state: row ? JSON.parse(row.state_json) : null, fixtureOnly: true }));
} finally { (await db.close()); }
