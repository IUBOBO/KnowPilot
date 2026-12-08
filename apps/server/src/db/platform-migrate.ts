import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';
import { PLATFORM_SCHEMA, remainingPlatformPolicies } from './platform-schema.ts';

export async function migratePlatform(client: ClientBase): Promise<void> {
  const sql = PLATFORM_SCHEMA + remainingPlatformPolicies();
  const checksum = createHash('sha256').update(sql.replace(/\s+/g,' ').trim()).digest('hex');
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(182774314)');
    await client.query(`CREATE TABLE IF NOT EXISTS platform_schema_migrations(
      version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const existing = await client.query<{checksum: string}>('SELECT checksum FROM platform_schema_migrations WHERE version=1');
    if (existing.rows[0]) {
      if (existing.rows[0].checksum !== checksum) throw new Error('Platform migration checksum mismatch');
    } else {
      await client.query(sql);
      await client.query('INSERT INTO platform_schema_migrations(version,checksum) VALUES(1,$1)', [checksum]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
