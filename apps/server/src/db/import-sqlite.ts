import { RETIRED_COLLABORATION_TABLES } from './retired-tables.ts';
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Client, type ClientConfig } from 'pg';
import { migratePlatform } from './platform-migrate.ts';
import { applyPlatformUpgrades } from './platform-upgrades.ts';
import { LEGACY_POSTGRES_SCHEMA, LEGACY_TABLES } from './legacy-postgres-schema.ts';
import './pg-database.ts';
import { applyLegacyBehavior } from './legacy-migrate.ts';

const identifier=(value:string) => '"'+value.replaceAll('"','""')+'"';
const digest=(value:string|Buffer) => createHash('sha256').update(value).digest('hex');
type Row=Record<string,unknown>;
function normalized(row:Row,columns:readonly string[],timestamps:readonly string[]):string {
  return JSON.stringify(columns.map(column=>{
    const value=row[column];
    if(value instanceof Uint8Array)return {bytes:Buffer.from(value).toString('base64')};
    if(value instanceof Date)return value.toISOString();
    if(timestamps.includes(column)&&typeof value==='string'){
      const time=new Date(value);if(!Number.isFinite(time.getTime()))throw new Error(`Invalid legacy timestamp in ${column}`);
      return time.toISOString();
    }
    if(typeof value==='bigint'){const number=Number(value);if(!Number.isSafeInteger(number))throw new Error('Unsafe legacy integer');return number;}
    return value;
  }));
}
function contentDigest(rows:Row[],columns:readonly string[],timestamps:readonly string[]):string {
  return digest(rows.map(row=>normalized(row,columns,timestamps)).sort().join('\n'));
}

/** One-time, all-or-nothing import. Existing PG business writes are never replaced or merged. */
export async function importSqlite(options:{source:string;owner:ClientConfig;backupRoot:string;workspaceId:string;workspaceName:string;beforeCommit?:()=>Promise<void>}) {
  const source=resolve(options.source),backupRoot=resolve(options.backupRoot);
  await mkdir(backupRoot,{recursive:true});
  const sourceDb=new DatabaseSync(source,{readOnly:true});
  const snapshot=join(backupRoot,`business-${Date.now()}-${randomUUID().slice(0,8)}.sqlite`);
  try {await backup(sourceDb,snapshot);} finally {sourceDb.close();}
  const sqlite=new DatabaseSync(snapshot,{readOnly:true});
  const sourceHash=digest(await readFile(snapshot));
  const client=new Client(options.owner);await client.connect();
  const checks:{table:string;rows:number;sha256:string}[]=[];
  try {
    if(sqlite.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||sqlite.prepare('PRAGMA foreign_key_check').all().length)throw new Error('SQLite snapshot integrity/foreign keys failed');
    const retired = new Set<string>(RETIRED_COLLABORATION_TABLES);
    const existingTables = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
    if(existingTables.has('submission_round_materials') && sqlite.prepare('SELECT 1 FROM submission_round_materials LIMIT 1').get())
      throw new Error('此 SQLite 包含切换后登记的轮次附件。请先迁移这些关联，导入尚未开始。');
    const todoColumns = ['id','owner_id','title','due_date','completed','created_at'];
    const todoRows = existingTables.has('personal_todos')
      ? sqlite.prepare('SELECT '+todoColumns.join(',')+' FROM personal_todos').all() : [];
    const todoDigest = contentDigest(todoRows, todoColumns, []);
    const retiredSchema = sqlite.prepare('SELECT version FROM schema_migrations WHERE version=62 AND name=?').get('retire-meetings-and-growth');
    const tables = LEGACY_TABLES.filter(table=>!retiredSchema || !retired.has(table.name) || existingTables.has(table.name));
    await migratePlatform(client);
    await client.query(`CREATE TABLE IF NOT EXISTS legacy_import_receipts(id text PRIMARY KEY,source_hash text NOT NULL,manifest jsonb NOT NULL,at timestamptz NOT NULL DEFAULT now())`);
    const previous=await client.query<{source_hash:string;manifest:unknown}>("SELECT source_hash,manifest FROM legacy_import_receipts WHERE id='v61'");
    if(previous.rows[0]){
      // SQLite physical file hashes may change after an online backup; compare the canonical table manifest below.
      const saved=previous.rows[0].manifest as {table:string;rows:number;sha256:string}[];
      for(const table of tables){
        const rows=sqlite.prepare(`SELECT ${table.columns.map(identifier)} FROM ${identifier(table.name)}`).all();
        const expected=saved.find(t=>t.table===table.name);
        if(!expected||expected.rows!==rows.length||expected.sha256!==contentDigest(rows,table.columns,table.timestamps))throw new Error('Migration source changed; keep PG edits and prepare a reviewed incremental migration.');
      }
      const savedTodos = saved.find(entry => entry.table === 'personal_todos');
      if ((savedTodos && savedTodos.sha256 !== todoDigest) || (!savedTodos && todoRows.length)) {
        throw new Error('Personal todos changed since the original import.');
      }
      await client.query('BEGIN');
      try {await applyLegacyBehavior(client);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK');throw error;}
      return {status:'already_imported' as const,checks:saved};
    }
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(182774315)');
      await client.query(LEGACY_POSTGRES_SCHEMA);
      await client.query('INSERT INTO workspaces(id,name) VALUES($1,$2)',[options.workspaceId,options.workspaceName]);
      for(const table of tables){
        const rows=sqlite.prepare(`SELECT rowid AS legacy_cursor,${table.columns.map(identifier)} FROM ${identifier(table.name)}`).all();
        const columns=[...table.columns,'legacy_cursor',...(table.global?[]:['workspace_id'])];
        for(let offset=0;offset<rows.length;offset+=100){
          const batch=rows.slice(offset,offset+100),params:unknown[]=[];
          const values=batch.map(row=>'('+columns.map(column=>{
            params.push(column==='workspace_id'?options.workspaceId:row[column] instanceof Uint8Array?Buffer.from(row[column] as Uint8Array):row[column]);
            return '$'+params.length;
          }).join(',')+')');
          await client.query(`INSERT INTO ${identifier(table.name)}(${columns.map(identifier)}) VALUES ${values.join(',')}`,params);
        }
        await client.query(`SELECT setval(pg_get_serial_sequence($1,'legacy_cursor'),GREATEST(COALESCE(MAX(legacy_cursor),1),1),COUNT(*)>0) FROM ${identifier(table.name)}`,[table.name]);
        const imported=(await client.query(`SELECT ${table.columns.map(identifier)} FROM ${identifier(table.name)}`)).rows;
        const expected=contentDigest(rows,table.columns,table.timestamps),actual=contentDigest(imported,table.columns,table.timestamps);
        if(imported.length!==rows.length||actual!==expected)throw new Error(`Import verification failed: ${table.name}`);
        checks.push({table:table.name,rows:rows.length,sha256:actual});
      }
      await client.query(`INSERT INTO workspace_memberships(workspace_id,user_id,role) SELECT $1,id,role FROM users;
      `,[options.workspaceId]);
      await client.query('INSERT INTO legacy_workspace_mapping(user_id,workspace_id) SELECT id,$1 FROM users',[options.workspaceId]);
      await applyLegacyBehavior(client);
      if (todoRows.length) {
        await applyPlatformUpgrades(client);
        for (const row of todoRows) {
          await client.query('INSERT INTO personal_todos(workspace_id,'+todoColumns.join(',')+') VALUES($1,$2,$3,$4,$5,$6,$7)',
            [options.workspaceId, ...todoColumns.map(column => row[column])]);
        }
        const imported = (await client.query('SELECT '+todoColumns.join(',')+' FROM personal_todos WHERE workspace_id=$1',[options.workspaceId])).rows;
        if (contentDigest(imported, todoColumns, []) !== todoDigest) throw new Error('Import verification failed: personal_todos');
        checks.push({table:'personal_todos',rows:todoRows.length,sha256:todoDigest});
      }
      await client.query("INSERT INTO legacy_import_receipts(id,source_hash,manifest) VALUES('v61',$1,$2::jsonb)",[sourceHash,JSON.stringify(checks)]);
      await options.beforeCommit?.();
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('COMMIT');
    } catch(error) {await client.query('ROLLBACK');throw error;}
    const report={status:'imported' as const,checks,sourceHash,snapshot,workspaceId:options.workspaceId,checkpoint:'SQLite component backup; no joint Durable checkpoint claimed'};
    await writeFile(snapshot+'.manifest.json',JSON.stringify(report,null,2),{flag:'wx'});
    return report;
  } finally {sqlite.close();await client.end();}
}
