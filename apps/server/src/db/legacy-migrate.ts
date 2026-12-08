import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';
import { LEGACY_POSTGRES_BEHAVIOR } from './legacy-postgres-behavior.ts';

/** The caller holds a transaction; errors roll back behavior and receipt together. */
export async function applyLegacyBehavior(client:ClientBase):Promise<void> {
  const hash=createHash('sha256').update(LEGACY_POSTGRES_BEHAVIOR.replace(/\s+/g,' ').trim()).digest('hex');
  await client.query(`CREATE TABLE IF NOT EXISTS legacy_business_migrations(version integer PRIMARY KEY,checksum text NOT NULL,at timestamptz NOT NULL DEFAULT now())`);
  const prior=(await client.query<{checksum:string}>('SELECT checksum FROM legacy_business_migrations WHERE version=2')).rows[0];
  if(prior){if(prior.checksum!==hash)throw new Error('Legacy PG behavior migration checksum mismatch');return;}
  await client.query(LEGACY_POSTGRES_BEHAVIOR);
  await client.query('INSERT INTO legacy_business_migrations(version,checksum) VALUES(2,$1)',[hash]);
}
