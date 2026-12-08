import { readFile } from 'node:fs/promises';
import { AppError, type AuthUser } from '@knowpilot/shared';
import type { AppConfig } from '../config.ts';
import { openDb, type Db, type MigrateResult } from './index.ts';
import { PgDatabase } from './pg-database.ts';
import { PgWorkspaceAccessStore } from '../workspaces/postgres-store.ts';
import { resolveWorkspaceContext } from '../workspaces/context.ts';
import { findUserById, toAuthUser } from '../auth/users.ts';
import {maintenanceRequested} from '../operations/maintenance.ts';
import {PLATFORM_UPGRADES} from './platform-upgrades.ts';

export async function openApplicationDb(config: AppConfig): Promise<{db:Db;migration:MigrateResult}> {
  if(maintenanceRequested(config.repoRoot))throw new Error('协调备份正在进行，拒绝打开新的业务写入连接。');
  if(!config.databaseConfigFile)return openDb(config.dbPath);
  const settings:unknown=JSON.parse(await readFile(config.databaseConfigFile,'utf8'));
  if(!settings||typeof settings!=='object'||Array.isArray(settings))throw new Error('Invalid PostgreSQL connection configuration');
  const db=new PgDatabase(settings);
  try {
    const role=(await db.postgres.query<{rolsuper:boolean;rolbypassrls:boolean;owner:boolean}>(`SELECT r.rolsuper,r.rolbypassrls,
     EXISTS(SELECT 1 FROM pg_class c WHERE c.relowner=r.oid AND c.relname='platform_sources') AS owner FROM pg_roles r WHERE rolname=current_user`))[0];
    if(!role||role.rolsuper||role.rolbypassrls||role.owner)throw new Error('PostgreSQL runtime role must not own data, be superuser or bypass RLS');
    const receipt=await db.postgres.query("SELECT id FROM legacy_import_receipts WHERE id='v61'");
    if(!receipt.length)throw new Error('Complete and verify the business migration before startup');
    const schema=(await db.postgres.query<{version:number}>('SELECT max(version)::integer AS version FROM platform_schema_migrations'))[0]?.version??0;
    if(schema!==PLATFORM_UPGRADES.at(-1)!.version)throw new Error('业务平台结构版本不匹配，请先备份并运行 npm run migrate。未回退到 SQLite 写入。');
    return {db,migration:{fromVersion:61,toVersion:61,applied:[]}};
  } catch(error) {await db.close();throw error;}
}

/** Trusted host dispatch: userId is taken from a persisted job, never a model tool argument. */
export async function asWorkspaceUser<T>(db:Db,user:AuthUser,workspaceId:string|undefined,operation:()=>Promise<T>):Promise<T> {
  if(!(db instanceof PgDatabase))return operation();
  return db.postgres.withSession(user,async()=>{
    const identity=await resolveWorkspaceContext(user,workspaceId?{workspaceId}:{},new PgWorkspaceAccessStore(db.postgres));
    return db.postgres.withIdentity(identity,operation);
  });
}

export async function asPersistedJobOwner<T>(db:Db,ownerId:string,workspaceId:string,operation:()=>Promise<T>):Promise<T> {
  const user=await findUserById(db,ownerId);
  if(!user||user.status!=='active')throw new AppError('permission_denied','任务所有者已停用。');
  return asWorkspaceUser(db,toAuthUser(user),workspaceId,operation);
}
export async function openCliApplicationDb(config:AppConfig){
  const opened=await openApplicationDb(config);if(!(opened.db instanceof PgDatabase))return opened;
  const db=opened.db,userId=process.env['KNOWPILOT_CLI_USER_ID'],workspaceId=process.env['KNOWPILOT_CLI_WORKSPACE_ID'];
  try{
    if(!userId||!workspaceId)throw new Error('PG 运维命令必须显式指定 KNOWPILOT_CLI_USER_ID 和 KNOWPILOT_CLI_WORKSPACE_ID。');
    const row=await findUserById(db,userId);if(!row||row.status!=='active')throw new Error('CLI 操作者不可用。');
    const user=toAuthUser(row),identity=await db.postgres.withSession(user,()=>resolveWorkspaceContext(user,{workspaceId},new PgWorkspaceAccessStore(db.postgres)));
    if(identity.role!=='admin')throw new Error('此运维命令仅限指定课题组的管理员。');
    db.postgres.setCliIdentity(identity);return opened;
  }catch(error){await db.close();throw error;}
}
