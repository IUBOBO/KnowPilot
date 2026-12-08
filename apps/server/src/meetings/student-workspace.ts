import { withWriteTransaction } from '../db/index.ts';
import {AppError,type StudentWorkspace,type StudentMeetingRow} from '@knowpilot/shared';
import type {Db} from '../db/index.ts';
import {currentCycle} from './progress/cycles.ts';
import {collectSources} from './records/sources.ts';
import {availableResearchTasks} from './tasks/service.ts';

export async function studentWorkspace(db:Db,actor:string,now=new Date()):Promise<StudentWorkspace>{
  return await withWriteTransaction(db, async () => {
    if(!(await db.prepare("SELECT 1 FROM users WHERE id=? AND status='active' AND role='member'").get(actor)))
      throw new AppError('permission_denied','此工作区仅向学生本人开放。');
    const links=(await db.prepare(`SELECT g.id,g.name,m.active FROM meeting_subject_access a JOIN meeting_groups g ON g.id=a.group_id
      JOIN meeting_memberships m ON m.group_id=g.id AND m.user_id=a.student_id
      WHERE a.student_id=? AND a.viewer_id=? AND a.relationship='owner' ORDER BY g.name,g.id`).all(actor,actor));
    const groups=(await Promise.all(links.map(async link=>{
      const id=String(link.id),active=link.active===1;
      const meetingRows=(await db.prepare("SELECT o.id,o.series_id AS \"seriesId\",o.sequence_no AS sequence,s.title,o.starts_at AS \"startsAt\",r.time_zone AS \"timeZone\",\n        o.status,o.submission_open,p.included,COALESCE(sub.state,'none') AS submission,d.source_version AS \"draftVersion\",d.revision AS \"draftRevision\",ver.source_version AS \"confirmedSource\",ver.draft_revision AS \"confirmedDraft\",\n        ver.id AS \"versionId\",ver.revision AS version FROM meeting_series_scopes g JOIN meeting_series s ON s.id=g.id\n        JOIN meeting_occurrences o ON o.series_id=s.id JOIN meeting_schedule_rules r ON r.series_id=s.id AND r.revision=o.rule_revision\n        JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=?\n        LEFT JOIN meeting_submissions sub ON sub.occurrence_id=o.id AND sub.owner_id=p.user_id\n        LEFT JOIN meeting_record_drafts d ON d.occurrence_id=o.id AND d.owner_id=p.user_id\n        LEFT JOIN meeting_record_versions ver ON ver.id=(SELECT v.id FROM meeting_record_versions v WHERE v.occurrence_id=o.id AND v.owner_id=p.user_id\n          AND NOT EXISTS(SELECT 1 FROM meeting_record_revocations x WHERE x.version_id=v.id) ORDER BY v.revision DESC LIMIT 1)\n        WHERE g.group_id=? AND ((p.included=1 AND (? OR o.status IN ('held','cancelled'))) OR sub.owner_id IS NOT NULL)\n        ORDER BY o.starts_at DESC,o.id").all(actor,id,Number(active)));
      const meetings:StudentMeetingRow[]=(await Promise.all(meetingRows.map(async r=>{
        const occ=String(r.id),submitted=r.submission==='submitted',included=r.included===1;
        const valid=included&&submitted&&r.status==='held';
        const draftReady=valid&&(r.draftRevision!==r.confirmedDraft||r.draftVersion!==r.confirmedSource)&&typeof r.draftVersion==='string'&&(await collectSources(db,occ,actor)).version===r.draftVersion;
        return {id:occ,seriesId:String(r.seriesId),sequence:Number(r.sequence),title:String(r.title),startsAt:String(r.startsAt),timeZone:String(r.timeZone),
          status:r.status as StudentMeetingRow['status'],detailVisible:included&&(active||r.status==='held'||r.status==='cancelled'),canSubmit:active&&included&&r.submission_open===1,submission:r.submission as StudentMeetingRow['submission'],
          draftReady,version:valid&&r.version!==null?Number(r.version):null,versionId:valid&&r.versionId!==null?String(r.versionId):null};
      })));
      const series=(await Promise.all((await db.prepare(`SELECT s.id,s.title FROM meeting_series s JOIN meeting_series_scopes g ON g.id=s.id
        WHERE g.group_id=? AND (? OR EXISTS(SELECT 1 FROM research_progress_updates p WHERE p.series_id=s.id AND p.owner_id=?)) ORDER BY s.title,s.id`).all(id,Number(active),actor)).map(async r=>{
        const sid=String(r.id),title=String(r.title),cycle=(await currentCycle(db,sid,title,now));
        const stat=cycle?(await db.prepare("SELECT COUNT(*) AS n,MAX(updated_at) AS \"updatedAt\" FROM research_progress_updates WHERE owner_id=? AND series_id=? AND sequence_no=? AND state='visible'").get(actor,sid,cycle.sequence)):null;
        return {id:sid,title,cycle,updatedAt:stat?.updatedAt?String(stat.updatedAt):null,updates:Number(stat?.n??0)};
      })));
      const tasks=(await availableResearchTasks(db,id,actor,actor));
      return {id,name:String(link.name),active,meetings,series,tasks:{active:tasks.filter(t=>!['accepted','cancelled','reported'].includes(t.state)).length,
        blocked:tasks.filter(t=>t.state==='blocked').length,reported:tasks.filter(t=>t.state==='reported').length}};
    })));
    return {ownerId:actor,groups};
  });
}
