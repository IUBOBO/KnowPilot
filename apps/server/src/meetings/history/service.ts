import { cursorColumn } from '../../db/dialect.ts';
import {createHash} from 'node:crypto';
import {AppError,type HistoryAnnotation,ACHIEVEMENT_TYPES,HISTORY_TASK_STATES,RESEARCH_TASK_ACTIONS,type ResearchTaskAction,type ResearchTaskState,type ResearchHistory,
  type HistoryEvent,type HistoryMetric,type HistoryQuestion,type HistoryAchievement,type AchievementType} from '@knowpilot/shared';
import {type Db,withWriteTransaction} from '../../db/index.ts';
import {taskScope} from '../tasks/sources.ts';
import {projection} from '../records/confirmed-history.ts';
import {formalFeedbackForActor} from '../feedback/service.ts';

const invalid=()=>new AppError('invalid_argument','日期或标注参数无效。');
const stale=()=>new AppError('invalid_argument','标注或可见来源已变化，请重新读取。',{httpStatus:409});
const first='0001-01-01T00:00:00.000Z';
function instant(value:string|undefined,fallback:string){
  if(value===undefined)return fallback;
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw invalid();
  return value;
}
function recordUrl(occ:string,owner:string,version:string){return '/meetings/'+encodeURIComponent(occ)+'/submissions/'+encodeURIComponent(owner)+'#record-'+encodeURIComponent(version);}
async function snapshot(db:Db,group:string,owner:string,actor:string,from:string,to:string,now:string):Promise<ResearchHistory>{
  const scope=(await taskScope(db,group,owner,actor)),canEdit=scope.mine&&scope.active&&to>now;
  if(from>=to)throw invalid();
  const events=new Map<string,HistoryEvent>(),timeline:string[]=[],metrics:HistoryMetric[]=[];
  const within=(at:string)=>from<=at&&at<to;
  function add(id:string,kind:HistoryEvent['kind'],at:string,title:string,detail:string,href:string|null,show=true){
    events.set(id,{id,kind,at,title,detail,href});if(show&&within(at))timeline.push(id);return id;
  }
  function metric(label:string,unit:string,numerator:string[],definition:string,denominator:string[]|null=null){
    metrics.push({label,unit,numerator,definition,denominator});
  }
  const held:string[]=[],recorded:string[]=[],feedback:string[]=[],updates:string[]=[];
  const questions:HistoryQuestion[]=[],artifacts=new Map<string,HistoryAchievement>();
  const rooms=(await db.prepare(`SELECT o.id,o.starts_at,s.title FROM meeting_occurrences o JOIN meeting_series s ON s.id=o.series_id
    JOIN meeting_series_scopes g ON g.id=s.id JOIN meeting_participants p ON p.occurrence_id=o.id
    WHERE g.group_id=? AND p.user_id=? AND p.included=1 AND o.status='held' AND o.starts_at<? AND o.held_at<? ORDER BY o.starts_at,o.id`).all(group,owner,to,to));
  for(const room of rooms){
    const occ=String(room.id),at=String(room.starts_at),inWindow=within(at);
    if(inWindow)held.push(add('meeting:'+occ,'meeting',at,String(room.title),'已召开 · 本人列入参与名单',null));
    const version=(await db.prepare(`SELECT v.id,v.revision,rv.version_id revoked FROM meeting_record_versions v
      JOIN meeting_submissions sub ON sub.occurrence_id=v.occurrence_id AND sub.owner_id=v.owner_id AND sub.state='submitted'
      LEFT JOIN meeting_record_revocations rv ON rv.version_id=v.id WHERE v.owner_id=? AND v.occurrence_id=? AND v.created_at<? ORDER BY v.revision DESC LIMIT 1`).get(owner,occ,to));
    if(!version||version.revoked)continue;
    const id=String(version.id),items=(await (projection(db,owner,group)(id))).items;
    const rec=add('record:'+id,'record',at,String(room.title)+' · 已确认记录','第 '+version.revision+' 版 · '+items.filter(i=>!i.unavailable).map(i=>i.text).join('\n'),recordUrl(occ,owner,id),inWindow);
    if(inWindow)recorded.push(rec);
    if(inWindow)events.get('meeting:'+occ)!.href=recordUrl(occ,owner,id);
    const older=(await db.prepare(`SELECT v.id,rv.version_id revoked FROM meeting_record_versions v LEFT JOIN meeting_record_revocations rv ON rv.version_id=v.id
      WHERE v.owner_id=? AND v.occurrence_id=? AND v.revision<? AND v.created_at<? ORDER BY v.revision DESC`).all(owner,occ,version.revision!,to));
    const questionIdentity=(q:typeof items[number])=>q.field==='question'&&!q.unavailable?JSON.stringify([q.text,q.anchor]):null;
    const past:((string|null)[])[]=[];
    for(const old of older){if(old.revoked)break;past.push((await (projection(db,owner,group)(String(old.id)))).items.map(questionIdentity));}
    const identities=items.map(questionIdentity);
    items.forEach((q,index)=>{
      const identity=identities[index];if(!identity)return;
      let key=id+':'+index;
      if(identities.indexOf(identity)===identities.lastIndexOf(identity)){
        for(const [i,versionItems] of past.entries()){
          const at=versionItems.indexOf(identity);if(at<0||at!==versionItems.lastIndexOf(identity))break;
          key=older[i]!.id+':'+at;
        }
      }
      questions.push({key,text:q.text,source:rec,track:null,status:null,revision:0});
    });
    // Feedback may refer to an earlier confirmed revision of the same meeting.
    const fs=(await db.prepare(`SELECT f.id,f.record_version_id,v.id vid,v.revision,v.created_at,u.display_name,
      (SELECT created_at FROM meeting_feedback_versions first WHERE first.feedback_id=f.id AND first.revision=1) firstAt
      FROM meeting_feedback f JOIN meeting_record_versions r ON r.id=f.record_version_id JOIN users u ON u.id=f.author_id
      JOIN meeting_feedback_versions v ON v.feedback_id=f.id
      WHERE r.occurrence_id=? AND r.owner_id=? AND NOT EXISTS(SELECT 1 FROM meeting_record_revocations withdrawn WHERE withdrawn.version_id=r.id) AND f.status='confirmed' AND v.revision=(SELECT max(revision) FROM meeting_feedback_versions WHERE feedback_id=f.id AND created_at<?)`).all(occ,owner,to));
    for(const f of fs){
      if(!within(String(f.firstAt)))continue;
      try{
        const formal=(await formalFeedbackForActor(db,{occ,owner,actor,version:String(f.record_version_id)},String(f.id),String(f.vid),false));
        const linked=(await db.prepare(`SELECT t.title,e.action,e.state,e.revision,t.id,origin.revision originRevision FROM research_task_sources src JOIN meeting_feedback_versions origin ON origin.id=src.feedback_version_id AND origin.feedback_id=src.feedback_id
          JOIN research_tasks t ON t.id=src.task_id JOIN research_task_events attached ON attached.task_id=t.id AND attached.revision=src.attached_revision
          JOIN research_task_events e ON e.task_id=t.id WHERE src.feedback_id=? AND t.group_id=? AND t.owner_id=?
          AND attached.created_at<? AND e.revision=(SELECT max(revision) FROM research_task_events WHERE task_id=t.id AND created_at<?)`).all(f.id!,group,owner,to,to));
        const follow=linked.map(t=>String(t.title)+' · '+(t.action==='reopen'?'重新打开 · ':'')+HISTORY_TASK_STATES[t.state as ResearchTaskState]+' · 源反馈第 '+t.originRevision+' 版 · 任务 '+t.id+' / '+t.revision);
        feedback.push(add('feedback:'+formal.id,'feedback',String(f.firstAt),String(f.display_name)+' · 正式导师反馈',
          '第 '+formal.revision+' 版 · '+formal.text+'\n落实状态 · '+(follow.join('；')||'未关联科研待办'),recordUrl(occ,owner,String(f.record_version_id))));
      }catch(e){if(!(e instanceof AppError)||e.code!=='not_found')throw e;}
    }
  }
  const endState=new Map<string,{id:string;state:ResearchTaskState}>();
  const ts=(await db.prepare(`SELECT t.id,t.title,e.revision,e.action,e.state,e.note,e.created_at,u.display_name FROM research_tasks t
    JOIN research_task_events e ON e.task_id=t.id JOIN users u ON u.id=e.actor_id WHERE t.group_id=? AND t.owner_id=? AND e.created_at<? ORDER BY e.created_at,e.revision,t.id`).all(group,owner,to));
  for(const t of ts){
    const state=t.state as ResearchTaskState;
    const action=RESEARCH_TASK_ACTIONS[t.action as ResearchTaskAction]??(t.action==='create'?'创建任务':'关联来源');
    const id=add('task:'+t.id+':'+t.revision,'task',String(t.created_at),String(t.title)+' · '+action,
      String(t.display_name)+' · '+HISTORY_TASK_STATES[state]+' · 事件 '+t.revision+(t.note?'\n'+t.note:''),'/research-tasks?'+new URLSearchParams({group,owner})+'#task-'+t.id+'-'+t.revision);
    endState.set(String(t.id),{id,state});
  }
  const progress=(await db.prepare(`SELECT p.id,p.created_at,p.series_id,p.sequence_no,v.revision,v.body,v.links_json,s.title FROM research_progress_updates p
    JOIN meeting_series s ON s.id=p.series_id JOIN meeting_series_scopes g ON g.id=s.id
    JOIN research_progress_versions v ON v.update_id=p.id AND v.revision=(SELECT max(revision) FROM research_progress_versions WHERE update_id=p.id AND created_at<?)
    WHERE g.group_id=? AND p.owner_id=? AND p.state='visible' AND p.created_at<? ORDER BY p.created_at,p.id`).all(to,group,owner,to));
  for(const p of progress){
    const id=add('progress:'+p.id+':'+p.revision,'progress',String(p.created_at),String(p.title)+' · 第 '+(Number(p.sequence_no)+1)+' 周期进展',
      '版本 '+p.revision+' · '+(p.body||'仅提交了链接或材料。'),'/research-progress?'+new URLSearchParams({series:String(p.series_id),sequence:String(p.sequence_no),owner})+'#progress-'+p.id+'-'+p.revision);
    if(within(String(p.created_at)))updates.push(id);
    const versions=(await db.prepare('SELECT revision,created_at,links_json FROM research_progress_versions WHERE update_id=? AND revision<=? ORDER BY revision').all(p.id!,p.revision!));
    const href=events.get(id)!.href!.split('#')[0];
    function reference(key:string,url:string,version:typeof versions[number],name?:string){
      const at=String(version.created_at);
      if(!within(at))return;
      const source='ref:progress:'+p.id+':'+version.revision;
      add(source,'progress',at,String(p.title)+' · 成果引用','进展版本 '+version.revision,href+'#progress-'+p.id+'-'+version.revision,false);
      let item=artifacts.get(key);
      if(!item){item={key,url,...(name?{name}:{}),type:'未分类',revision:0,sources:[]};artifacts.set(key,item);}
      if(!item.sources.includes(source))item.sources.push(source);
    }
    const files=(await db.prepare("SELECT id,name,sha256,first_revision FROM progress_material_links WHERE update_id=? AND first_revision<=? AND status<>'withdrawn' AND content IS NOT NULL").all(p.id!,p.revision!));
    for(const file of files){
      const url='/api/v1/research-progress/'+p.series_id+'/cycles/'+p.sequence_no+'/'+encodeURIComponent(owner)+'/'+p.id+'/materials/'+file.id;
      const version=versions.find(v=>v.revision===file.first_revision);
      if(version)reference('file:'+file.sha256,url,version,String(file.name));
    }
    const active=new Map<string,typeof versions[number]>();
    for(const version of versions){
      const links=new Set(JSON.parse(String(version.links_json)) as string[]);
      for(const url of active.keys())if(!links.has(url))active.delete(url);
      for(const url of links)if(!active.has(url))active.set(url,version);
    }
    for(const [url,version] of active)reference(url,url,version);
  }
  for(const a of artifacts.values()){
    const row=(await db.prepare('SELECT revision,category FROM research_achievement_labels WHERE group_id=? AND owner_id=? AND url=? AND created_at<? ORDER BY revision DESC LIMIT 1').get(group,owner,a.key,to));
    if(row){a.revision=Number(row.revision);a.type=row.category as AchievementType;}
  }
  const byKey=new Map(questions.map(q=>[q.key,q])),trackHeads=new Map<string,{status:'持续'|'已解决';id:string}>();
  const rows=(await db.prepare(`SELECT * FROM research_question_events WHERE group_id=? AND owner_id=? AND created_at<? ORDER BY created_at,${cursorColumn(db)}`).all(group,owner,to));
  const latest=new Map<string,typeof rows[number]>();
  for(const r of rows){
    const q=byKey.get(String(r.source_key));if(!q)continue;
    latest.set(q.key,r);
    if(r.track_key&&!byKey.has(String(r.track_key)))continue;
    add('question:'+q.key+':'+r.revision,'question',String(r.created_at),r.status?'本人标记问题'+r.status:'本人撤销问题关联',q.text,events.get(q.source)!.href);
  }
  for(const r of rows){
    const q=byKey.get(String(r.source_key));
    if(!q||latest.get(q.key)!==r)continue;
    q.revision=Number(r.revision);
    if(!r.track_key||!byKey.has(String(r.track_key)))continue;
    q.track=String(r.track_key);q.status=r.status as '持续'|'已解决';
    trackHeads.set(q.track,{status:q.status,id:'question:'+q.key+':'+r.revision});
  }
  metric('个人记录覆盖','场',recorded,'按组会开始时间计入；每场最多一份本人当前有效的正式记录。',held);
  metric('正式导师反馈','条',feedback,'按首次正式发布时间计入，每条取截止前仍可见的正式版本。');
  metric('周期进展','条',updates,'按首次提交时间计入，取截止前最新可见版本；已撤回进展排除。');
  const latestTasks=[...endState.values()];
  metric('期末待办验收','项',latestTasks.filter(t=>t.state==='accepted').map(t=>t.id),'按截止前的最后事件计算；分母含结转任务、排除已取消任务。',latestTasks.filter(t=>t.state!=='cancelled').map(t=>t.id));
  for(const [state,label] of Object.entries(HISTORY_TASK_STATES)){
    metric('期末'+label,'项',latestTasks.filter(t=>t.state===state).map(t=>t.id),'每个任务仅取截止前一次最终状态。');
  }
  for(const status of ['持续','已解决'] as const)metric('本人标记'+status+'的问题','个',[...trackHeads.values()].filter(x=>x.status===status).map(x=>x.id),'同一显式关联的问题轨迹只取最后一次有效标记。');
  const achievementList=[...artifacts.values()];
  const achievementRefs=achievementList.map(a=>{
    const ref=events.get(a.sources[0]!)!;
    return add('link:'+createHash('sha256').update(a.key).digest('hex'),'progress',ref.at,a.type+' · 主动关联成果',a.name??a.url,a.url,false);
  });
  metric('主动关联的成果','个',achievementRefs,'按窗口内可见进展的规范化链接或原件标识去重；类别由本人标注。');
  // Only observed months are displayed; states carry across month boundaries.
  const months=[...new Set([...timeline,...achievementList.flatMap(a=>a.sources)].map(id=>events.get(id)!.at.slice(0,7)))].sort();
  const trend:ResearchHistory['trend']=[];
  const position=new Map<string,{id:string;state:ResearchTaskState}>();
  let next=0,questionIndex=0;
  const questionAtMonthEnd=new Map<string,typeof rows[number]>();
  for(const month of months){
    while(next<ts.length&&String(ts[next]!.created_at).slice(0,7)<=month){
      const t=ts[next++]!;
      position.set(String(t.id),{state:t.state as ResearchTaskState,id:'task:'+t.id+':'+t.revision});
    }
    const states:ResearchHistory['trend'][number]['states']={};
    for(const t of position.values())(states[t.state]??=[]).push(t.id);
    while(questionIndex<rows.length&&String(rows[questionIndex]!.created_at).slice(0,7)<=month){
      const r=rows[questionIndex++]!,key=String(r.source_key);
      questionAtMonthEnd.delete(key);
      if(byKey.has(key)&&r.track_key&&byKey.has(String(r.track_key)))questionAtMonthEnd.set(key,r);
    }
    const questionTracks=new Map<string,typeof rows[number]>();
    for(const row of questionAtMonthEnd.values())questionTracks.set(String(row.track_key),row);
    const questionsAtEnd:{持续:string[];已解决:string[]}={持续:[],已解决:[]};
    for(const row of questionTracks.values())questionsAtEnd[row.status as '持续'|'已解决'].push('question:'+row.source_key+':'+row.revision);
    const match=(id:string)=>events.get(id)!.at.slice(0,7)===month;
    const links=achievementList.flatMap((a,i)=>{
      const same=a.sources.filter(match);if(!same.length)return [];
      const s=events.get(same[0]!)!;
      return [add(achievementRefs[i]+':'+month,'progress',s.at,a.name??a.url,'当月进展版本 · '+same.join('、'),s.href,false)];
    });
    trend.push({month,states,questions:questionsAtEnd,progress:updates.filter(match),feedback:feedback.filter(match),artifacts:links});
  }
  timeline.sort((a,b)=>events.get(b)!.at.localeCompare(events.get(a)!.at)||a.localeCompare(b));
  const visibleQuestions=questions.filter(q=>within(events.get(q.source)!.at)||q.track!==null);
  const used=new Set([...timeline,...achievementList.flatMap(a=>a.sources),...metrics.flatMap(m=>[...m.numerator,...m.denominator??[]]),...visibleQuestions.map(q=>q.source)]);
  for(const month of trend)for(const refs of [month.artifacts,...Object.values(month.states),...Object.values(month.questions)])for(const ref of refs)used.add(ref);
  return {canEdit,trend,from,to,observedAt:now,timeline,sources:[...events.values()].filter(e=>used.has(e.id)),metrics,
    questions:visibleQuestions,achievements:achievementList};
}
export async function researchHistory(db:Db,group:string,owner:string,actor:string,start?:string,end?:string,now=new Date()){
  const at=now.toISOString(),from=instant(start,first),to=instant(end,new Date(now.getTime()+1).toISOString());
  if(db.isTransaction)return (await snapshot(db,group,owner,actor,from,to,at));
  return await withWriteTransaction(db, async () => {const result=(await snapshot(db,group,owner,actor,from,to,at));return result;});
}
export async function annotateHistory(db:Db,group:string,owner:string,actor:string,input:HistoryAnnotation,now=new Date()){
  (await withWriteTransaction(db,async ()=>{
    const s=(await taskScope(db,group,owner,actor));
    if(!s.mine||!s.active)throw new AppError('permission_denied','仅在组的本人可以标注。');
    const data=(await snapshot(db,group,owner,actor,first,'9999-12-31T23:59:59.999Z',now.toISOString()));
    if(input.kind==='achievement'){
      const a=data.achievements.find(a=>a.key===input.url||a.url===input.url);if(!a||a.revision!==input.revision)throw stale();
      if(!ACHIEVEMENT_TYPES.some(t=>t===input.category))throw invalid();
      if(a.type!==input.category)(await db.prepare('INSERT INTO research_achievement_labels VALUES(?,?,?,?,?,?)').run(group,owner,a.key,a.revision+1,String(input.category),now.toISOString()));
    }else if(input.kind==='question'){
      const q=data.questions.find(q=>q.key===input.key);
      const head=Number((await db.prepare('SELECT coalesce(max(revision),0) n FROM research_question_events WHERE group_id=? AND owner_id=? AND source_key=?').get(group,owner,input.key))?.n);
      if(!q||head!==input.revision)throw stale();
      if(!['持续','已解决',null].some(x=>x===input.status))throw invalid();
      let track:string|null=null;
      if(input.status!==null){
        const target=data.questions.find(q=>q.key===input.track);
        if(!target||(target.key!==q.key&&target.track!==target.key))throw invalid();
        track=target.key;
      }
      if(q.track===track&&q.status===input.status)return;
      if(q.key!==track&&data.questions.some(other=>other.key!==q.key&&other.track===q.key))throw new AppError('invalid_argument','请先解除关联到此问题的其他记录。');
      (await db.prepare('INSERT INTO research_question_events VALUES(?,?,?,?,?,?,?)').run(group,owner,q.key,head+1,track,input.status as string|null,String((await db.prepare('SELECT max(?,coalesce(max(created_at),?)) stamp FROM research_question_events WHERE group_id=? AND owner_id=?').get(now.toISOString(),now.toISOString(),group,owner))!.stamp)));
    }else throw invalid();
  }));
}
