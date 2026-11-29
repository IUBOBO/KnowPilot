import { createHash,randomUUID } from 'node:crypto';
import { AppError } from '@knowpilot/shared';
import { withWriteTransaction,type Db } from '../../db/index.ts';
import { collectSources } from './sources.ts';
import { readCurrentDraft } from './draft-service.ts';
import { projection } from './confirmed-history.ts';

const absent=()=>new AppError('not_found','没有可访问的正式个人记录。');
const conflict=(message:string)=>new AppError('invalid_argument',message,{httpStatus:409});
function scope(db:Db,occ:string,owner:string,actor:string){
  const row=db.prepare(`SELECT g.group_id,m.active,s.state,p.included,o.submission_open,a.relationship
    FROM meeting_submissions s JOIN meeting_occurrences o ON o.id=s.occurrence_id AND o.status='held'
    JOIN meeting_series_scopes g ON g.id=o.series_id JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=s.owner_id
    JOIN meeting_memberships m ON m.group_id=g.group_id AND m.user_id=s.owner_id
    JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=s.owner_id
    WHERE o.id=? AND s.owner_id=? AND a.viewer_id=? AND (a.relationship='owner' OR (s.state='submitted' AND p.included=1))`).get(occ,owner,actor);
  if(!row)throw absent();
  return {group:String(row.group_id),mine:row.relationship==='owner',canEdit:actor===owner&&row.included===1&&row.active===1&&row.submission_open===1&&row.state==='submitted'};
}
function viewInsideTransaction(db:Db,occ:string,owner:string,actor:string){
  const s=scope(db,occ,owner,actor);
  const rows=db.prepare(`SELECT v.id,v.revision,v.reason,v.actor_id AS actorId,u.display_name AS actorName,v.created_at AS createdAt,r.reason AS withdrawn
    FROM meeting_record_versions v JOIN users u ON u.id=v.actor_id LEFT JOIN meeting_record_revocations r ON r.version_id=v.id
    WHERE v.occurrence_id=? AND v.owner_id=? AND (? OR r.version_id IS NULL) ORDER BY v.revision DESC`).all(occ,owner,Number(s.mine));
  const project=projection(db,owner,s.group);
  return {canEdit:s.canEdit,versions:rows.map(r=>({id:String(r.id),revision:Number(r.revision),reason:String(r.reason),actorId:String(r.actorId),actorName:String(r.actorName),
    createdAt:String(r.createdAt),withdrawn:r.withdrawn===null?null:String(r.withdrawn),items:r.withdrawn?[]:project(String(r.id)).items}))};
}
export function confirmedView(db:Db,occ:string,owner:string,actor:string){
  return withWriteTransaction(db,()=>viewInsideTransaction(db,occ,owner,actor));
}
// Call within the same transaction as the downstream write that uses this authorization.
export function confirmedVersionForActor(db:Db,occ:string,owner:string,actor:string,versionId:string){
  const view=viewInsideTransaction(db,occ,owner,actor);
  const version=view.versions.find(v=>v.id===versionId&&!v.withdrawn);
  if(!version)throw absent();
  return version;
}
export function confirmRecord(db:Db,occ:string,owner:string,actor:string,input:Record<string,unknown>){
  return withWriteTransaction(db,()=>{
    const s=scope(db,occ,owner,actor);
    if(!s.canEdit)throw new AppError('permission_denied','仅本人可在开放窗口确认或修订。');
    const key=input.requestId,reason=input.reason;
    if(typeof key!=='string'||!/^[-a-zA-Z0-9]{12,100}$/.test(key)||typeof reason!=='string'||reason.length>500)
      throw new AppError('invalid_argument','请提供有效的请求标识和修订原因。');
    const hash=createHash('sha256').update(JSON.stringify([input.revision,input.draftRevision,input.sourceVersion,reason])).digest('hex');
    const old=db.prepare('SELECT id,request_hash FROM meeting_record_versions WHERE occurrence_id=? AND owner_id=? AND request_id=?').get(occ,owner,key);
    if(old){if(old.request_hash!==hash)throw conflict('该请求已使用。');return viewInsideTransaction(db,occ,owner,actor);}
    const last=db.prepare('SELECT id,revision,items_json FROM meeting_record_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision DESC LIMIT 1').get(occ,owner);
    const previous=Number(last?.revision??0);
    if(input.revision!==previous)throw conflict('正式记录已变化，请重新读取。');
    if(previous&&!reason.trim())throw new AppError('invalid_argument','修订正式记录须说明原因。');
    const snapshot=collectSources(db,occ,owner);
    const draft=readCurrentDraft(db,occ,owner,snapshot.version);
    if(snapshot.version!==input.sourceVersion||!draft||input.draftRevision!==draft.revision)throw conflict('草稿或来源已变化，请重新核对。');
    if(!draft.items.length)throw new AppError('invalid_argument','请先填写并保存至少一项记录。');
    const payload=JSON.stringify(draft.items);
    if(last?.items_json===payload&&!db.prepare('SELECT 1 FROM meeting_record_revocations WHERE version_id=?').get(String(last.id)))throw conflict('当前草稿与已确认版本相同。');
    db.prepare('INSERT INTO meeting_record_versions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),occ,owner,previous+1,draft.revision,snapshot.version,payload,actor,reason.trim(),new Date().toISOString(),key,hash);
    return viewInsideTransaction(db,occ,owner,actor);
  });
}
export function revokeRecord(db:Db,occ:string,owner:string,actor:string,input:Record<string,unknown>){
  return withWriteTransaction(db,()=>{
    if(!scope(db,occ,owner,actor).canEdit)throw new AppError('permission_denied','此记录当前仅可阅读。');
    const last=db.prepare('SELECT MAX(revision) AS n FROM meeting_record_versions WHERE occurrence_id=? AND owner_id=?').get(occ,owner);
    if(!last?.n||last.n!==input.revision)throw conflict('请重新读取已确认记录。');
    if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500)throw new AppError('invalid_argument','请填写撤回原因。');
    db.prepare(`INSERT OR IGNORE INTO meeting_record_revocations SELECT id,?,?,? FROM meeting_record_versions
      WHERE occurrence_id=? AND owner_id=?`).run(actor,input.reason.trim(),new Date().toISOString(),occ,owner);
    return viewInsideTransaction(db,occ,owner,actor);
  });
}
