import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {createMeetingGroup,changeMeetingAccess} from '../domain.ts';
import {createMeetingSeries,changeOccurrence,readSchedule} from '../schedule/service.ts';
import {saveSubmission} from '../submissions/service.ts';
import {saveManual} from '../records/draft-service.ts';
import {collectSources} from '../records/sources.ts';
import {confirmRecord} from '../records/confirmation.ts';
import {decideFeedback} from '../feedback/service.ts';
import {saveProgress} from '../progress/service.ts';
import {availableResearchTasks} from '../tasks/service.ts';

// Synthetic timestamps make the same two calendar months reproducible in Hono and Edge.
export async function seedHistory(deps:KnowledgeDeps){
  const {db}=deps,owner='student-a',mentor='mentor-a';
  const group=(await createMeetingGroup(db,'admin','时序实验组')).id;
  for(const userId of [owner,mentor,'peer-a'])(await changeMeetingAccess(db,'admin',group,{kind:'membership',userId,enabled:true}));
  (await changeMeetingAccess(db,'admin',group,{kind:'series-creator',userId:mentor,enabled:true}));
  (await changeMeetingAccess(db,'admin',group,{kind:'mentorship',mentorId:mentor,studentId:owner,enabled:true}));
  const start=new Date('2025-12-25T13:00:00Z');
  const series=(await createMeetingSeries(db,group,mentor,{title:'时序校准双周组会',anchorDate:'2025-12-25',localTime:'08:00',timeZone:'UTC'},start));
  const occurrences=(await readSchedule(db,group,series.id,mentor)).occurrences.slice(0,2);
  const versions:string[]=[],updates:string[]=[];
  const link='https://example.org/synthetic/time-series';
  for(const [index,o] of occurrences.entries()){
    const time=new Date(index?'2026-01-08T12:00:00Z':'2025-12-25T12:00:00Z');
    (await changeOccurrence(db,group,series.id,o.id,mentor,{action:'hold',expectedRevision:1},time));
    (await saveSubmission(db,o.id,owner,{action:'submit',revision:0,text:'合成周期 '+index}));
    const sourceVersion=(await collectSources(db,o.id,owner)).version;
    const items=[{field:'question',text:index?'跨周期复查时间差':'观察到时间差，原因待核实。'}];
    (await saveManual(deps,o.id,owner,{sourceVersion,revision:0,items}));
    const v=(await confirmRecord(db,o.id,owner,owner,{sourceVersion,draftRevision:1,revision:0,reason:'',requestId:'history-fixture-'+index})).versions[0]!;
    (await db.prepare('UPDATE meeting_record_versions SET created_at=? WHERE id=?').run(time.toISOString(),v.id));
    versions.push(v.id);
    if(!index){
      const view=(await decideFeedback(deps,{occ:o.id,owner,actor:mentor,version:v.id},{action:'manual',text:'请校准第二批传感器。',requestId:'fixture-mentor'}));
      const fid=view.entries[0]!.versions[0]!.id;
      (await db.prepare('UPDATE meeting_feedback_versions SET created_at=? WHERE id=?').run(time.toISOString(),fid));
    }
    const result=(await saveProgress(db,series.id,index,owner,{text:index?'补充了第二批观测。':'完成首轮同步实验。',links:[link],taskIds:[],revision:0},[],availableResearchTasks,time));
    updates.push(result.id);
  }
  const task='fixture-time-task';
  (await db.prepare("INSERT INTO research_tasks VALUES(?,?,?,?,'reported',5,NULL,?)").run(task,group,owner,'复查时序误差','2025-12-24T12:00:00.000Z'));
  const events=[['create','open','2025-12-24'],['report','reported','2025-12-27'],['accept','accepted','2026-01-03'],['reopen','open','2026-01-04'],['report','reported','2026-01-05']];
  (await Promise.all(events.map(async ([action,state,date],i)=>(await db.prepare('INSERT INTO research_task_events VALUES(?,?,?,?,?,?,NULL,?)').run(task,i+1,action==='accept'?mentor:owner,action!,state!,'',date+'T12:00:00.000Z')))));
  const feedback=(await db.prepare('SELECT id,feedback_id FROM meeting_feedback_versions LIMIT 1').get())!;
  (await db.prepare("INSERT INTO research_task_sources VALUES('fixture-feedback',?,'feedback',?,?,?,?,NULL,1)").run(task,occurrences[0]!.id,versions[0]!,feedback.feedback_id!,feedback.id!));
  return {group,owner,mentor,series:series.id,occurrences,versions,updates,link,task};
}
