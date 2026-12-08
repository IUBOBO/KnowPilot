import {randomUUID} from 'node:crypto';
import {AppError} from '@knowpilot/shared';
import {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
export async function createDirectory(db:PgDatabase,name:string,parentId:string|null,visibility:'private'|'workspace'){
 if(!name.trim()||name.length>100)throw new AppError('invalid_argument','目录名需要 1–100 字。');
 const who=db.postgres.identity()!;
 if(parentId){const parent=(await db.postgres.query<{visibility:string}>('SELECT visibility FROM knowledge_directories WHERE id=$1',[parentId]))[0];if(!parent||parent.visibility!==visibility)throw new AppError('not_found','父目录不可访问，或可见范围不一致。');}
 const id=randomUUID();await db.postgres.query('INSERT INTO knowledge_directories(id,workspace_id,owner_id,parent_id,name,visibility) VALUES($1,$2,$3,$4,$5,$6)',[id,who.workspaceId,who.userId,parentId,name.trim(),visibility]);return id;
}
export async function moveSourceDirectory(db:PgDatabase,sourceId:string,directoryId:string|null,expected:number){
 return withWriteTransaction(db,async()=>{
  if(directoryId&&!(await db.postgres.query('SELECT id FROM knowledge_directories WHERE id=$1',[directoryId])).length)throw new AppError('not_found','目录不可访问。');
  const rows=await db.postgres.query(`UPDATE platform_sources SET directory_id=$2,organization_revision=organization_revision+1 WHERE id=$1 AND organization_revision=$3 AND knowpilot.can_edit_source(id) RETURNING organization_revision`,[sourceId,directoryId,expected]);
  if(!rows.length)throw new AppError('invalid_argument','目录位置已变化，或不能编辑此知识。',{httpStatus:409});
  const who=db.postgres.identity()!;await db.postgres.query("INSERT INTO platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES($1,$2,$3,'source.move',$4,$5::jsonb)",[randomUUID(),who.workspaceId,who.userId,sourceId,JSON.stringify({directoryId})]);return rows[0];
 });
}
