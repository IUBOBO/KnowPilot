import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { Client, type ClientConfig } from 'pg';
import { importSqlite } from '../../apps/server/src/db/import-sqlite.ts';
import { applyPlatformUpgrades } from '../../apps/server/src/db/platform-upgrades.ts';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapLegacySources } from '../../apps/server/src/indexing/bootstrap.ts';
import { loadConfig } from '../../apps/server/src/config.ts';

const root=resolve(import.meta.dirname,'../..');
const services=join(root,'data/services');await mkdir(services,{recursive:true});
const owner=JSON.parse(await readFile(join(services,'postgres.json'),'utf8')) as ClientConfig;
const appPath=join(services,'postgres-app.json');
let app:ClientConfig;
try{app=JSON.parse(await readFile(appPath,'utf8')) as ClientConfig;}
catch(error){
 if(!error||typeof error!=='object'||!('code' in error)||error.code!=='ENOENT')throw error;
 app={...owner,user:'knowpilot_app',database:'knowpilot',password:randomBytes(24).toString('hex')};
 await writeFile(appPath,JSON.stringify(app,null,2),{flag:'wx'});
}
if(app.user!=='knowpilot_app'||app.database!=='knowpilot')throw new Error('Local provisioning uses isolated knowpilot / knowpilot_app identifiers.');
const control=new Client(owner);await control.connect();
try{
 if(!(await control.query("SELECT 1 FROM pg_roles WHERE rolname='knowpilot_app'")).rowCount){
  const password=String(app.password);if(!/^[a-f0-9]{48}$/.test(password))throw new Error('Invalid generated local password');
  await control.query(`CREATE ROLE knowpilot_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '${password}'`);
 }
 if(!(await control.query("SELECT 1 FROM pg_database WHERE datname='knowpilot'")).rowCount)await control.query('CREATE DATABASE knowpilot');
}finally{await control.end();}
const report=await importSqlite({source:join(root,'data/knowpilot.db'),owner:{...owner,database:'knowpilot'},
 backupRoot:join(root,'tmp/backups/pg-cutover'),workspaceId:'legacy-lab',workspaceName:'本实验室'});
const schema=new Client({...owner,database:'knowpilot'});await schema.connect();
try{
 await schema.query('BEGIN');await applyPlatformUpgrades(schema);
 await schema.query(`GRANT CONNECT ON DATABASE knowpilot TO knowpilot_app; GRANT USAGE ON SCHEMA public,knowpilot TO knowpilot_app;
 GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO knowpilot_app;
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO knowpilot_app;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app;
 REVOKE INSERT,UPDATE,DELETE ON schema_migrations,platform_schema_migrations,legacy_business_migrations,legacy_import_receipts FROM knowpilot_app;`);
 await schema.query('COMMIT');
 const frozen=new DatabaseSync(join(root,'data/knowpilot.db'),{readOnly:true});
 const inventory=frozen.prepare('SELECT id,content_hash AS contentHash FROM documents').all() as unknown as {id:string;contentHash:string}[];frozen.close();
 const indexed=await bootstrapLegacySources(schema,inventory,loadConfig());
 console.log('Legacy index inventory queued:',indexed);
}catch(error){await schema.query('ROLLBACK');throw error;}finally{await schema.end();}
console.log(`${report.status}: ${report.checks.length} business tables verified. Runtime credentials: data/services/postgres-app.json (ignored).`);
