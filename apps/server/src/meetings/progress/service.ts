import { cursorColumn } from '../../db/dialect.ts';
import { createHash, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { AppError, PRIVATE_MATERIAL_MAX_BYTES } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import { withWriteTransaction } from '../../db/index.ts';
import { assertCurrent, currentCycle, cycleForSequence, subject } from './cycles.ts';

const invalid=(message:string)=>new AppError('invalid_argument',message);
const conflict=()=>new AppError('invalid_argument','进展已变化，请重新读取。',{httpStatus:409});
const absent=()=>new AppError('not_found','找不到可访问的进展。');
async function readSnapshot<T>(db:Db,read:()=>T):Promise<T> {
  if(db.isTransaction)return read();
  return await withWriteTransaction(db, async () => {
    const result=read();

    return result;
  });
}
export type TaskReader=(db:Db,group:string,owner:string,actor:string)=>import('@knowpilot/shared').ProgressTaskChoice[] | Promise<import('@knowpilot/shared').ProgressTaskChoice[]>;
export type ProgressFile={name:string;ext:string;hash:string;bytes:Buffer};
export async function readProgressFile(file:File):Promise<ProgressFile>{
  const ext=extname(file.name).toLowerCase();
  if(!['.pdf','.docx','.md','.txt'].includes(ext)||!file.size||file.size>PRIVATE_MATERIAL_MAX_BYTES||file.name.length>255||/[\x00-\x1f\\/]/u.test(file.name))throw invalid('请选择 10 MiB 以内的 PDF、Word、Markdown 或纯文本文件。');
  const bytes=Buffer.from(await file.arrayBuffer());
  return {name:file.name,ext,bytes,hash:createHash('sha256').update(bytes).digest('hex')};
}
function stringList(v:unknown,max:number){
  if(!Array.isArray(v)||v.length>max||!v.every(x=>typeof x==='string'&&x.length>0&&x.length<=2048))throw invalid('列表格式有误或超过数量限制。');
  return [...new Set(v as string[])];
}
function declaredLinks(raw:unknown){
  return stringList(raw,12).map(v=>{
    try{const u=new URL(v);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error();return u.href;}
    catch {throw invalid('请提供有效且不含账号密码的 HTTP 或 HTTPS 链接。');}
  });
}
export async function progressOptions(db:Db,viewer:string,now:Date){
  return (await readSnapshot(db,async ()=>(await Promise.all((await db.prepare("SELECT s.id,s.title,a.student_id AS \"ownerId\",u.display_name AS \"ownerName\",a.relationship\n    FROM meeting_series s JOIN meeting_series_scopes g ON g.id=s.id JOIN meeting_subject_access a ON a.group_id=g.group_id\n    JOIN meeting_memberships m ON m.group_id=g.group_id AND m.user_id=a.student_id\n    JOIN users u ON u.id=a.student_id AND u.role='member'\n    WHERE a.viewer_id=? AND (m.active=1 OR EXISTS(SELECT 1 FROM research_progress_updates p WHERE p.series_id=s.id AND p.owner_id=a.student_id))\n    ORDER BY s.title,u.display_name").all(viewer)).map(async r=>({...r,cycle:(await currentCycle(db,String(r.id),String(r.title),now)), history:(await db.prepare("SELECT DISTINCT sequence_no FROM research_progress_updates WHERE series_id=? AND owner_id=? AND (state='visible' OR owner_id=?) ORDER BY sequence_no DESC").all(String(r.id),String(r.ownerId),viewer)).map(x=>Number(x.sequence_no))}))))));
}
export async function readCycle(db:Db,series:string,seq:number,owner:string,viewer:string,now:Date,taskReader:TaskReader){
  return (await readSnapshot(db,async ()=>(await readCycleInSnapshot(db,series,seq,owner,viewer,now,taskReader))));
}
async function readCycleInSnapshot(db:Db,series:string,seq:number,owner:string,viewer:string,now:Date,taskReader:TaskReader){
  const scope=(await subject(db,series,owner,viewer));
  const cycle=(await currentCycle(db,series,String(scope.title),now));
  const canWrite=viewer===owner&&scope.active===1&&cycle?.sequence===seq;
  const rows=(await db.prepare("SELECT p.id,p.revision,p.state,p.created_at AS \"createdAt\",p.updated_at AS \"updatedAt\",v.body,v.links_json,v.task_ids_json\n    FROM research_progress_updates p JOIN research_progress_versions v ON v.update_id=p.id AND v.revision=p.revision\n    WHERE p.series_id=? AND p.sequence_no=? AND p.owner_id=? AND (p.state='visible' OR ?=?) ORDER BY p.created_at DESC,p.id").all(series,seq,owner,viewer,owner));
  const choices=taskReader(db,String(scope.groupId),owner,viewer);
  const updates=(await Promise.all(rows.map(async r=>({
    id:r.id,revision:r.revision,state:r.state,createdAt:r.createdAt,updatedAt:r.updatedAt,text:r.body,
    links:JSON.parse(String(r.links_json)),taskIds:JSON.parse(String(r.task_ids_json)),
    linkedTasks:(await (choices)).filter(t=>(JSON.parse(String(r.task_ids_json)) as string[]).includes(t.id)),
    versions:(await db.prepare("SELECT revision,created_at AS \"createdAt\" FROM research_progress_versions WHERE update_id=? ORDER BY revision DESC").all(String(r.id))),
    materials:(await db.prepare(`SELECT id,name,status,error,bytes FROM progress_material_links WHERE update_id=? AND status<>'withdrawn' ORDER BY ${cursorColumn(db)}`).all(String(r.id))),
    analysis:(await db.prepare("SELECT summary,created_at AS \"createdAt\" FROM research_progress_analysis WHERE update_id=? AND revision=?").get(String(r.id),Number(r.revision)))??null,
  }))));
  return {canWrite,canWithdraw:viewer===owner && scope.active===1,
    cycle:cycle?.sequence===seq?cycle:(await cycleForSequence(db,series,String(scope.title),seq)),updates,taskOptions:canWrite?choices:[]};
}
export async function getProgressOriginal(db:Db,series:string,seq:number,owner:string,viewer:string,update:string,id:string){
  return (await readSnapshot(db,async ()=>{
    (await subject(db,series,owner,viewer));
    const file=(await db.prepare(`SELECT m.name,m.content FROM progress_material_links m JOIN research_progress_updates p ON p.id=m.update_id
      WHERE p.series_id=? AND p.sequence_no=? AND p.owner_id=? AND p.id=? AND p.state='visible' AND m.id=? AND m.status<>'withdrawn'`)
      .get(series,seq,owner,update,id));
    if(!(file?.content instanceof Uint8Array))throw absent();
    return {name:String(file.name),content:new Uint8Array(file.content)};
  }));
}
export async function saveProgress(db:Db,series:string,sequence:number,actor:string,body:Record<string,unknown>,files:ProgressFile[],tasks:TaskReader,now=new Date()){
  const text=body.text;
  if(typeof text!=='string'||text.length>30000||files.length>4||files.reduce((n,f)=>n+f.bytes.length,0)>20*1024*1024)throw invalid('文字或材料超过大小限制。');
  const links=declaredLinks(body.links),taskIds=stringList(body.taskIds,30);
  return (await withWriteTransaction(db,async ()=>{
    const {groupId}=(await assertCurrent(db,series,sequence,actor,now));
    if(taskIds.length){const allowed=new Set((await (tasks(db,groupId,actor,actor))).map(t=>t.id));if(taskIds.some(id=>!allowed.has(id)))throw invalid('关联任务已失效或无权限。');}
    const id=body.id===undefined?randomUUID():String(body.id);
    const prev=(await db.prepare('SELECT revision,state FROM research_progress_updates WHERE id=? AND series_id=? AND sequence_no=? AND owner_id=?').get(id,series,sequence,actor));
    if(body.id!==undefined&&!prev)throw absent();
    if((prev?.revision??0)!==body.revision||prev?.state==='withdrawn')throw conflict();
    const revision=Number(body.revision)+1;
    const stamp=now.toISOString();
    if(!prev)(await db.prepare("INSERT INTO research_progress_updates VALUES(?,?,?,?,?,'visible',?,?)").run(id,series,sequence,actor,revision,stamp,stamp));
    else (await db.prepare('UPDATE research_progress_updates SET revision=?,updated_at=? WHERE id=?').run(revision,stamp,id));
    for(const f of files)(await db.prepare(`INSERT INTO progress_material_links(id,update_id,name,ext,sha256,bytes,status,content)
      VALUES(?,?,?,?,?,?,'queued',?) ON CONFLICT(update_id,sha256) DO NOTHING`).run(randomUUID(),id,f.name,f.ext,f.hash,f.bytes.length,f.bytes));
    const count=Number((await db.prepare('SELECT count(*) AS n FROM progress_material_links WHERE update_id=?').get(id))?.n);
    if(count>8)throw invalid('每次进展最多关联八份材料。');
    if(!text.trim()&&!links.length&&!count)throw invalid('请输入文字、添加链接或提供一份材料。');
    (await db.prepare('INSERT INTO research_progress_versions VALUES(?,?,?,?,?,?)').run(id,revision,text,JSON.stringify(links),JSON.stringify(taskIds),stamp));
    return {id,revision};
  }));
}
export async function withdrawProgress(db:Db,series:string,seq:number,owner:string,id:string,revision:number,now=new Date()){
  (await withWriteTransaction(db,async ()=>{
    const sc=(await subject(db,series,owner,owner));
    if(!sc.active)throw new AppError('permission_denied','离组后的记录仅可查看。');
    const row=(await db.prepare('SELECT state,revision FROM research_progress_updates WHERE id=? AND series_id=? AND sequence_no=? AND owner_id=?').get(id,series,seq,owner));
    if(!row)throw absent();
    if(row.revision!==revision||row.state!=='visible')throw conflict();
    const stamp=now.toISOString();
    (await db.prepare("UPDATE research_progress_updates SET state='withdrawn',updated_at=?,revision=revision+1 WHERE id=?").run(stamp,id));
    (await db.prepare("INSERT INTO research_progress_versions VALUES(?,?,'','[]','[]',?)").run(id,revision+1,stamp));
    (await db.prepare("UPDATE progress_material_links SET status='withdrawn',content=NULL,blocks_json=NULL,error=NULL,lease=NULL,expires_at=NULL WHERE update_id=?").run(id));
    (await db.prepare('DELETE FROM research_progress_analysis WHERE update_id=?').run(id));
  }));
}
