import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {createMeetingGroup,changeMeetingAccess} from '../domain.ts';
import {createMeetingSeries,readSchedule,changeOccurrence} from '../schedule/service.ts';
import {saveSubmission} from '../submissions/service.ts';
import {saveManual} from '../records/draft-service.ts';
import {collectSources} from '../records/sources.ts';
import {confirmRecord} from '../records/confirmation.ts';
import {adoptSource,availableResearchTasks} from '../tasks/service.ts';
import {saveProgress} from './service.ts';
export async function seedProgress(deps:KnowledgeDeps,now=new Date()){
  const {db}=deps,group=(await createMeetingGroup(db,'admin','合成进展小组')).id,owner='student-a',mentor='mentor-a';
  for(const userId of [owner,mentor,'student-b'])(await changeMeetingAccess(db,'admin',group,{kind:'membership',enabled:true,userId}));
  (await changeMeetingAccess(db,'admin',group,{kind:'series-creator',enabled:true,userId:mentor}));
  (await changeMeetingAccess(db,'admin',group,{kind:'mentorship',enabled:true,mentorId:mentor,studentId:owner}));
  const prior=new Date(now.getTime()-15*86400000),anchorDate=prior.toISOString().slice(0,10);
  const series=(await createMeetingSeries(db,group,mentor,{title:'双周实验组会',anchorDate,localTime:'00:00',timeZone:'UTC'},prior)).id;
  const occ=(await readSchedule(db,group,series,mentor)).occurrences[0]!.id;
  (await changeOccurrence(db,group,series,occ,mentor,{action:'hold',expectedRevision:1},prior));
  (await saveSubmission(db,occ,owner,{action:'submit',revision:0,text:'合成校准实验'}));
  const sourceVersion=(await collectSources(db,occ,owner)).version;
  (await saveManual(deps,occ,owner,{revision:0,sourceVersion,items:[{field:'mentorCandidate',text:'复核仪器定标条件。'},{field:'mentorCandidate',text:'补做第二批测量。'}]}));
  const v=(await confirmRecord(db,occ,owner,owner,{revision:0,sourceVersion,draftRevision:1,requestId:'progress-fixture-confirm',reason:''})).versions[0]!;
  const tasks=(await Promise.all(['复核仪器定标条件','补做第二批测量'].map(async (title,index)=>(await adoptSource(db,group,owner,owner,{source:{kind:'record',occ,version:v.id,index},title})).id)));
  (await saveProgress(db,series,0,owner,{revision:0,text:'首周期完成材料准备。',taskIds:[],links:[]},[],availableResearchTasks,prior));
  return {series,group,owner,mentor,tasks,prior};
}
