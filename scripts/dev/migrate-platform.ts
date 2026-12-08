import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Client} from 'pg';
import {loadConfig} from '../../apps/server/src/config.ts';
import {applyPlatformUpgrades,PLATFORM_UPGRADES} from '../../apps/server/src/db/platform-upgrades.ts';
import {maintenanceRequested} from '../../apps/server/src/operations/maintenance.ts';
const cfg=loadConfig();if(!cfg.databaseConfigFile)throw new Error('PostgreSQL is not configured.');
if(maintenanceRequested(cfg.repoRoot))throw new Error('A coordinated backup is active; migrations are disabled.');
const owner=JSON.parse(await readFile(join(cfg.repoRoot,'data/services/postgres.json'),'utf8')),app=JSON.parse(await readFile(cfg.databaseConfigFile,'utf8'));
const client=new Client({...owner,database:app.database});await client.connect();try{
 const version=(await client.query('SELECT max(version)::integer AS version FROM platform_schema_migrations')).rows[0]?.version;
 if(version===PLATFORM_UPGRADES.at(-1)!.version){console.log('PostgreSQL platform schema is current: '+version);}else{
  const folder=join(cfg.repoRoot,'tmp/backups/migrations',new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(folder,{recursive:true});
  const bin=process.env['KNOWPILOT_PG_BIN']??(process.platform==='win32'?'E:/tool/apps/postgresql-18.7/bin':'/usr/bin');
  await promisify(execFile)(join(bin,process.platform==='win32'?'pg_dump.exe':'pg_dump'),['--host',String(owner.host),'--port',String(owner.port),'--username',String(owner.user),'--dbname',String(app.database),'--format=custom','--no-owner','--file',join(folder,'pre-migration.dump')],{env:{...process.env,PGPASSWORD:String(owner.password)},windowsHide:true});
  await client.query('BEGIN');await client.query("SELECT pg_advisory_xact_lock(hashtext('knowpilot-platform-upgrade'))");await applyPlatformUpgrades(client);
  // This installation uses a fixed, non-owner runtime role; never promote it to bypass RLS.
  if(app.user!=='knowpilot_app')throw new Error('Unexpected runtime role');
  await client.query('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO knowpilot_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app; REVOKE INSERT,UPDATE,DELETE ON schema_migrations,platform_schema_migrations,legacy_business_migrations,legacy_import_receipts FROM knowpilot_app');
  await client.query('COMMIT');console.log('Platform migrations applied; component backup retained under tmp/backups/migrations.');
 }
}catch(error){await client.query('ROLLBACK');throw error;}finally{await client.end();}
