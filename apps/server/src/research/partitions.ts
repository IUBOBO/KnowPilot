import { existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { AppError } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';
import type { AppConfig } from '../config.ts';
import { hash, topicFor } from './repo.ts';

export function legacyPartitionPath(config:AppConfig,owner:string,topic:string):string {
  return join(config.dbPath+'.research-runtime',hash(owner),hash(topic)+'.sqlite');
}
export async function registeredPartitionPath(db:Db,config:AppConfig,owner:string,topic:string):Promise<string> {
  if(!(db instanceof PgDatabase))return legacyPartitionPath(config,owner,topic);
  const context=db.postgres.identity();if(!context||context.userId!==owner)throw new AppError('permission_denied','研究分区缺少有效身份。');
  const subject=await topicFor(db,owner,topic);
  if(subject.engine_version!=='pi-durable-1')throw new AppError('invalid_argument','研究主题需要使用原引擎兼容路径。');
  const params=[context.workspaceId,owner,topic];
  let row=(await db.postgres.query<{legacy_path:string}>(`SELECT legacy_path FROM runtime_partition_registry WHERE workspace_id=$1 AND owner_id=$2 AND topic_id=$3`,params))[0];
  if(!row){
    const legacy=legacyPartitionPath(config,owner,topic);
    // Keep Windows paths short; the full tuple hash still identifies workspace, owner and topic.
    const path=existsSync(legacy)?legacy:join(config.dbPath+'.research-runtime','w-'+hash(context.workspaceId).slice(0,12),hash(JSON.stringify(params))+'.sqlite');
    await db.postgres.query(`INSERT INTO runtime_partition_registry(partition_id,workspace_id,owner_id,topic_id,legacy_path,engine_version)
     VALUES($1,$2,$3,$4,$5,'pi-durable-1') ON CONFLICT(workspace_id,owner_id,topic_id) DO NOTHING`,[hash(JSON.stringify(params)),...params,path]);
    row=(await db.postgres.query<{legacy_path:string}>(`SELECT legacy_path FROM runtime_partition_registry WHERE workspace_id=$1 AND owner_id=$2 AND topic_id=$3`,params))[0];
  }
  if(!row||!isAbsolute(row.legacy_path)||!row.legacy_path.endsWith('.sqlite'))throw new AppError('internal','研究分区登记无效，未打开运行文件。');
  return row.legacy_path;
}
