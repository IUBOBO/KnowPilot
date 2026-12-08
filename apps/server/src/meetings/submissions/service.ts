import { cursorColumn } from '../../db/dialect.ts';
import { createHash,randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { AppError } from '@knowpilot/shared';
import { PRIVATE_MATERIAL_MAX_BYTES, type PersonalMeetingSubmission, type PrivateMeetingMaterial } from '@knowpilot/shared';
import { assertSubmissionOpen } from '../instances.ts';
import { withWriteTransaction,type Db } from '../../db/index.ts';

const absent=()=>new AppError('not_found','没有可访问的组会提交。');
const conflict=(message:string)=>new AppError('invalid_argument',message,{httpStatus:409});
const context="SELECT s.title,o.submission_open,p.included,m.active,o.status,\n  coalesce(sub.revision,0) AS revision,coalesce(sub.state,'draft') AS state,\n  coalesce(sub.body,'') AS text,sub.submitted_at AS \"submittedAt\"\n  FROM meeting_occurrences o JOIN meeting_series s ON s.id=o.series_id JOIN meeting_series_scopes g ON g.id=s.id\n  JOIN meeting_participants p ON p.occurrence_id=o.id JOIN meeting_memberships m ON m.group_id=g.group_id AND m.user_id=p.user_id\n  LEFT JOIN meeting_submissions sub ON sub.occurrence_id=o.id AND sub.owner_id=p.user_id\n  JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=p.user_id\n  WHERE o.id=? AND p.user_id=? AND a.viewer_id=? AND o.status='held'\n    AND ((a.relationship='owner' AND (p.included=1 OR sub.owner_id IS NOT NULL))\n      OR (a.relationship='mentor' AND p.included=1 AND sub.state='submitted'))";
export async function visibleSubmissionLinks(db:Db,viewer:string) {
  return (await db.prepare("SELECT sub.occurrence_id AS \"occurrenceId\",sub.owner_id AS \"ownerId\",u.display_name AS \"ownerName\",\n    s.title,sub.state FROM meeting_submissions sub JOIN meeting_occurrences o ON o.id=sub.occurrence_id\n    JOIN meeting_series s ON s.id=o.series_id JOIN meeting_series_scopes g ON g.id=s.id\n    JOIN users u ON u.id=sub.owner_id JOIN meeting_participants p ON p.user_id=u.id AND p.occurrence_id=o.id\n    JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=u.id\n    WHERE a.viewer_id=? AND (a.relationship='owner' OR (p.included=1 AND sub.state='submitted'))\n    ORDER BY o.starts_at DESC,sub.owner_id").all(viewer));
}
async function load(db:Db,occ:string,owner:string,viewer:string) {
  const row=(await db.prepare(context).get(occ,owner,viewer));
  if(!row) throw absent();
  return row;
}
export async function readSubmission(db:Db,occ:string,owner:string,viewer:string):Promise<PersonalMeetingSubmission> {
  return (await withWriteTransaction(db,async ()=>{
    const row=(await load(db,occ,owner,viewer));
    const materials=(await db.prepare(`SELECT m.id,m.name,m.bytes,m.status,m.error,(f.material_id IS NOT NULL) AS available
      FROM meeting_materials m LEFT JOIN meeting_material_originals f ON f.material_id=m.id
      WHERE m.occurrence_id=? AND m.owner_id=? AND (? OR m.status<>'withdrawn') ORDER BY ${cursorColumn(db, "m")}`).all(occ,owner,Number(owner===viewer)));
    return {occurrenceId:occ,ownerId:owner,title:String(row.title),revision:Number(row.revision),
      state:row.state as PersonalMeetingSubmission['state'], text:String(row.text),submittedAt:row.submittedAt as string|null,
      canWithdraw:owner===viewer && row.included===1 && row.active===1,
      canEdit:owner===viewer && row.state==='draft' && row.included===1 && row.active===1 && row.submission_open===1,
      materials:materials.map(m=>({id:String(m.id),name:String(m.name),bytes:Number(m.bytes),status:m.status as PrivateMeetingMaterial['status'],error:m.error as string|null,available:m.available===1}))};
  }));
}
async function gate(db:Db,occ:string,owner:string,revision:unknown,withdraw=false) {
  const row=(await load(db,occ,owner,owner));
  if(row.revision!==revision)throw conflict('提交内容已变化，请重新加载。');
  if(withdraw && (row.active!==1||row.included!==1))throw new AppError('permission_denied','历史提交仅供本人只读。');
  if(!withdraw)(await assertSubmissionOpen(db,occ,owner));
  if(!withdraw && row.state!=='draft')throw conflict('当前提交未开放编辑，请检查参与资格、提交窗口和草稿状态。');
  (await db.prepare("INSERT INTO meeting_submissions(occurrence_id,owner_id) VALUES (?,?) ON CONFLICT DO NOTHING").run(occ,owner));
  return row;
}
async function record(db:Db,occ:string,owner:string,action:string,mid:string|null=null){
  (await db.prepare('UPDATE meeting_submissions SET revision=revision+1 WHERE occurrence_id=? AND owner_id=?').run(occ,owner));
  (await db.prepare('INSERT INTO meeting_submission_events(occurrence_id,owner_id,revision,action,material_id,created_at) SELECT occurrence_id,owner_id,revision,?,?,? FROM meeting_submissions WHERE occurrence_id=? AND owner_id=?').run(action,mid,new Date().toISOString(),occ,owner));
}
export async function saveSubmission(db:Db,occ:string,owner:string,body:Record<string,unknown>){
  (await withWriteTransaction(db,async ()=>{
    const withdrawing=body.action==='withdraw';
    const row=(await gate(db,occ,owner,body.revision,withdrawing));
    if(withdrawing){
      if(row.state!=='submitted')throw conflict('只能撤回已提交内容。');
      (await db.prepare("UPDATE meeting_submissions SET state='draft',submitted_at=NULL WHERE occurrence_id=? AND owner_id=?").run(occ,owner));
    }else{
      if(typeof body.text!=='string'||body.text.length>30000||!['save','submit'].includes(String(body.action)))throw new AppError('invalid_argument','请提供有效的操作和不超过 30000 字的内容。');
      const submit=body.action==='submit';
      if(submit&&!body.text.trim()&&!(await db.prepare("SELECT 1 FROM meeting_materials m JOIN meeting_material_originals f ON f.material_id=m.id WHERE m.occurrence_id=? AND m.owner_id=? AND m.status<>'withdrawn'").get(occ,owner)))throw conflict('请填写文字或选择至少一份材料。');
      (await db.prepare('UPDATE meeting_submissions SET body=?,state=?,submitted_at=? WHERE occurrence_id=? AND owner_id=?').run(body.text,submit?'submitted':'draft',submit?new Date().toISOString():null,occ,owner));
    }
    (await record(db,occ,owner,String(body.action)));
  }));
  return (await readSubmission(db,occ,owner,owner));
}
async function remove(db:Db,occ:string,owner:string,id:string){
  const r=(await db.prepare("UPDATE meeting_materials SET status='withdrawn',error=NULL,blocks_json=NULL,lease=NULL,expires_at=NULL WHERE id=? AND occurrence_id=? AND owner_id=? AND status<>'withdrawn'").run(id,occ,owner));
  if(!r.changes) throw absent();
  (await db.prepare('DELETE FROM meeting_material_originals WHERE material_id=?').run(id));
}
export async function addMaterial(db:Db,occ:string,owner:string,revision:number,file:File,replaceId?:string){
  const ext=extname(file.name).toLowerCase();
  if(!['.pdf','.docx','.md','.txt'].includes(ext)||!file.size||file.size>PRIVATE_MATERIAL_MAX_BYTES||file.name.length>255||/[\x00-\x1f\\/]/u.test(file.name))throw new AppError('invalid_argument','支持不超过 10 MiB 的非空 PDF、DOCX、MD 或 TXT。');
  (await load(db,occ,owner,owner));
  const bytes=Buffer.from(await file.arrayBuffer());
  const hash=createHash('sha256').update(bytes).digest('hex');
  (await withWriteTransaction(db,async ()=>{
    (await gate(db,occ,owner,revision));
    const duplicate=(await db.prepare("SELECT id FROM meeting_materials WHERE occurrence_id=? AND owner_id=? AND sha256=? AND status<>'withdrawn'").get(occ,owner,hash));
    if(duplicate){
      if(replaceId && replaceId!==duplicate.id)throw conflict('替换内容已存在于这次提交。');
      return;
    }
    if(replaceId)(await remove(db,occ,owner,replaceId));
    const count=(await db.prepare("SELECT COUNT(*) n FROM meeting_materials WHERE occurrence_id=? AND owner_id=? AND status<>'withdrawn'").get(occ,owner));
    if(Number(count?.n)>=8)throw conflict('每次提交最多附 8 份材料。');
    const id=randomUUID();
    (await db.prepare("INSERT INTO meeting_materials(id,occurrence_id,owner_id,name,ext,bytes,sha256,status) VALUES (?,?,?,?,?,?,?,'queued')").run(id,occ,owner,file.name,ext,file.size,hash));
    (await db.prepare('INSERT INTO meeting_material_originals VALUES (?,?)').run(id,bytes));
    if(replaceId)(await record(db,occ,owner,'replace-old',replaceId));
    (await record(db,occ,owner,'upload',id));
  }));
  return (await readSubmission(db,occ,owner,owner));
}
export async function changeMaterial(db:Db,occ:string,owner:string,id:string,revision:unknown,action:unknown){
  (await withWriteTransaction(db,async ()=>{
    (await gate(db,occ,owner,revision,action==='remove'));
    if(action==='remove')(await remove(db,occ,owner,id));
    else if(action==='retry'){
      const r=(await db.prepare("UPDATE meeting_materials SET status='queued',error=NULL WHERE id=? AND occurrence_id=? AND owner_id=? AND status='failed' AND EXISTS(SELECT 1 FROM meeting_material_originals WHERE material_id=?)").run(id,occ,owner,id));
      if(!r.changes)throw conflict('只有原件可用的失败任务能重试。');
    }else throw new AppError('invalid_argument','未知材料操作。');
    (await record(db,occ,owner,String(action),id));
  }));
  return (await readSubmission(db,occ,owner,owner));
}
export async function downloadMaterial(db:Db,occ:string,owner:string,viewer:string,id:string){
  return (await withWriteTransaction(db,async ()=>{
    (await load(db,occ,owner,viewer));
    const file=(await db.prepare("SELECT m.name,f.content FROM meeting_materials m JOIN meeting_material_originals f ON f.material_id=m.id WHERE m.id=? AND m.occurrence_id=? AND m.owner_id=? AND m.status<>'withdrawn'").get(id,occ,owner));
    if(!file||!(file.content instanceof Uint8Array))throw absent();
    return {name:String(file.name),bytes:file.content};
  }));
}
