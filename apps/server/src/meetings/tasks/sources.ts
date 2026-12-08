import {createHash} from 'node:crypto';
import {AppError,type TaskSourceRef,type ResearchTaskCandidate} from '@knowpilot/shared';
import type {Db} from '../../db/index.ts';
import {formalFeedbackForActor} from '../feedback/service.ts';
import {confirmedVersionForActor} from '../records/confirmation.ts';

export const absent=()=>new AppError('not_found','找不到可访问的科研待办或来源。');
export const stale=()=>new AppError('invalid_argument','版本或关联已变化，请重新读取。',{httpStatus:409});
export async function taskScope(db:Db,group:string,owner:string,actor:string){
  const row=(await db.prepare(`SELECT a.relationship,m.active FROM meeting_subject_access a JOIN meeting_memberships m ON m.group_id=a.group_id AND m.user_id=a.student_id
    JOIN users u ON u.id=a.student_id AND u.role='member' WHERE a.group_id=? AND a.student_id=? AND a.viewer_id=?`).get(group,owner,actor));
  if(!row)throw absent();
  return {mine:row.relationship==='owner',active:row.active===1};
}
export async function taskSource(db:Db,group:string,owner:string,actor:string,ref:TaskSourceRef,current:boolean){
  if(!ref||typeof ref.occ!=='string'||typeof ref.version!=='string'||!(await db.prepare(`SELECT 1 FROM meeting_occurrences o JOIN meeting_series_scopes s ON s.id=o.series_id
    WHERE o.id=? AND s.group_id=?`).get(ref.occ,group)))throw absent();
  if(ref.kind==='feedback'&&typeof ref.feedbackId==='string'&&typeof ref.feedbackVersion==='string'){
    const f=(await formalFeedbackForActor(db,{occ:ref.occ,owner,actor,version:ref.version},ref.feedbackId,ref.feedbackVersion,current));
    return {key:'feedback:'+f.feedbackId,label:'正式导师反馈 · 第 '+f.revision+' 版',text:f.text};
  }
  if(ref.kind!=='record'||!Number.isInteger(ref.index))throw absent();
  const v=(await confirmedVersionForActor(db,ref.occ,owner,actor,ref.version)),item=v.items[ref.index!];
  if(!item||item.unavailable||item.field!=='mentorCandidate')throw absent();
  if(current&&(await db.prepare('SELECT 1 FROM meeting_record_versions WHERE occurrence_id=? AND owner_id=? AND revision>?').get(ref.occ,owner,v.revision)))throw stale();
  const key=createHash('sha256').update(JSON.stringify([ref.occ,owner,item.field,item.text])).digest('hex');
  return {key:'record:'+key,label:'学生确认转述 · 记录第 '+v.revision+' 版',text:item.text};
}
export async function candidates(db:Db,group:string,owner:string,actor:string):Promise<ResearchTaskCandidate[]>{
  (await taskScope(db,group,owner,actor));
  const rows=(await db.prepare(`SELECT v.id,v.occurrence_id,v.revision FROM meeting_record_versions v JOIN meeting_occurrences o ON o.id=v.occurrence_id
    JOIN meeting_series_scopes g ON g.id=o.series_id JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=v.owner_id AND p.included=1
    JOIN meeting_submissions sub ON sub.occurrence_id=o.id AND sub.owner_id=v.owner_id AND sub.state='submitted'
    WHERE g.group_id=? AND v.owner_id=? AND NOT EXISTS(SELECT 1 FROM meeting_record_revocations r WHERE r.version_id=v.id) ORDER BY o.starts_at DESC,v.revision DESC`).all(group,owner));
  const out:ResearchTaskCandidate[]=[],heads=new Set<string>();
  async function add(ref:TaskSourceRef){
    try{const s=(await taskSource(db,group,owner,actor,ref,true));
      const link=(await db.prepare('SELECT task_id FROM research_task_sources WHERE source_key=?').get(s.key));
      out.push({source:ref,label:s.label,text:s.text,linkedTask:link?String(link.task_id):null});
    }catch(e){if(!(e instanceof AppError)||e.code!=='not_found')throw e;}
  }
  for(const row of rows){
    const occ=String(row.occurrence_id),version=String(row.id);
    if(!heads.has(occ)){
      heads.add(occ);
      const v=(await confirmedVersionForActor(db,occ,owner,actor,version));
      (await Promise.all(v.items.map(async (item,index)=>{if(item.field==='mentorCandidate'&&!item.unavailable)(await add({kind:'record',occ,version,index}));})));
    }
    const feedback=(await db.prepare(`SELECT f.id,v.id AS version FROM meeting_feedback f JOIN meeting_feedback_versions v ON v.feedback_id=f.id
      WHERE f.record_version_id=? AND f.status='confirmed' AND v.revision=(SELECT MAX(r.revision) FROM meeting_feedback_versions r WHERE r.feedback_id=f.id)`).all(version));
    for(const f of feedback)(await add({kind:'feedback',occ,version,feedbackId:String(f.id),feedbackVersion:String(f.version)}));
  }
  return out;
}
