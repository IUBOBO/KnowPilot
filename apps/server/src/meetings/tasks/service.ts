import { cursorColumn } from '../../db/dialect.ts';
import {randomUUID} from 'node:crypto';
import {extname} from 'node:path';
import {AppError,RESEARCH_TASK_ACTIONS,PRIVATE_MATERIAL_MAX_BYTES,type TaskSubject,type TaskSourceRef,type TasksView,type ResearchTaskState,type ResearchTaskAction,type ResearchTaskRow,type ResearchTaskEvent} from '@knowpilot/shared';
import {type Db,withWriteTransaction} from '../../db/index.ts';
import {absent,stale,taskScope,taskSource,candidates} from './sources.ts';

const invalid=(message:string)=>new AppError('invalid_argument',message);
const denied=()=>new AppError('permission_denied','当前身份没有此操作权限。');
export async function listTaskSubjects(db:Db,actor:string){
  return (await db.prepare("SELECT g.id AS \"groupId\",g.name AS \"groupName\",u.id AS owner,u.display_name AS name,m.active\n    FROM meeting_subject_access a JOIN meeting_groups g ON g.id=a.group_id JOIN users u ON u.id=a.student_id AND u.role='member'\n    JOIN meeting_memberships m ON m.user_id=u.id AND m.group_id=g.id WHERE a.viewer_id=? ORDER BY g.name,u.display_name").all(actor))
    .map(r=>({groupId:String(r.groupId),groupName:String(r.groupName),owner:String(r.owner),name:String(r.name),active:r.active===1} satisfies TaskSubject));
}
// Caller may use within a write transaction to validate progress→task links against the authenticated actor.
export async function availableResearchTasks(db:Db,group:string,owner:string,actor:string){
  (await taskScope(db,group,owner,actor));
  return (await db.prepare('SELECT id,title,state FROM research_tasks WHERE group_id=? AND owner_id=? ORDER BY created_at DESC,id').all(group,owner)) as unknown as {id:string;title:string;state:ResearchTaskState}[];
}
function text(v:unknown,max:number){if(typeof v!=='string'||v.length>max)throw invalid('输入文字超过长度或格式无效。');return v.trim();}
function dueDate(v:unknown){
  if(v===undefined||v===null||v==='')return null;
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw invalid('截止日期无效。');
  return v;
}
async function getTask(db:Db,group:string,owner:string,id:string){
  const row=(await db.prepare('SELECT id,title,revision,state,due_date AS due,created_at AS created FROM research_tasks WHERE group_id=? AND owner_id=? AND id=?').get(group,owner,id));
  if(!row)throw absent();
  return row as unknown as Pick<ResearchTaskRow,'id'|'title'|'revision'|'state'|'created'|'due'>;
}
function actions(state:ResearchTaskState,mine:boolean):ResearchTaskAction[]{
  if(state==='accepted'||state==='cancelled')return ['reopen','note'];
  if(state==='reported')return mine?['note']:['accept','revise','cancel','note'];
  const choices:ResearchTaskAction[]=['note','defer','cancel'];
  if(mine){
    if(state!=='in_progress')choices.push('start');
    if(state!=='blocked')choices.push('block');
    choices.push('report');
  }
  return choices;
}
async function event(db:Db,id:string,revision:number,actor:string,action:string,state:string,note:string,due:string|null,now:string){
  (await db.prepare('INSERT INTO research_task_events VALUES(?,?,?,?,?,?,?,?)').run(id,revision,actor,action,state,note,due,now));
}
export async function taskView(db:Db,group:string,owner:string,actor:string):Promise<TasksView>{
  return (await withWriteTransaction(db,async ()=>{
    const scope=(await taskScope(db,group,owner,actor));
    const tasks=(await Promise.all((await availableResearchTasks(db,group,owner,actor)).map(async ({id})=>{
      const row=(await getTask(db,group,owner,id));
      const events=(await db.prepare(`SELECT e.revision,e.action,u.display_name AS actor,e.created_at AS at,e.note,e.due_date AS due,e.state,f.name AS file
        FROM research_task_events e JOIN users u ON u.id=e.actor_id LEFT JOIN research_task_files f ON f.task_id=e.task_id AND f.revision=e.revision
        WHERE e.task_id=? ORDER BY e.revision DESC`).all(id)) as unknown as ResearchTaskEvent[];
      const sources=(await Promise.all((await db.prepare(`SELECT * FROM research_task_sources WHERE task_id=? ORDER BY ${cursorColumn(db)}`).all(id)).map(async r=>{
        const ref:TaskSourceRef=r.source_kind==='record'?{kind:'record',version:String(r.record_version_id),occ:String(r.occurrence_id),index:Number(r.item_index)}:
          {kind:'feedback',version:String(r.record_version_id),occ:String(r.occurrence_id),feedbackId:String(r.feedback_id),feedbackVersion:String(r.feedback_version_id)};
        try{const s=(await taskSource(db,group,owner,actor,ref,false));return {label:s.label,text:s.text,occ:ref.occ,version:ref.version};}
        catch(e){if(!(e instanceof AppError)||e.code!=='not_found')throw e;return {label:'来源已撤回或无权查看',text:null,occ:null,version:null};}
      })));
      return {...row,events,sources,actions:scope.active?actions(row.state,scope.mine):[]};
    })));
    return {canWrite:scope.active,tasks,candidates:scope.active?(await candidates(db,group,owner,actor)):[]};
  }));
}
export async function adoptSource(db:Db,group:string,owner:string,actor:string,input:Record<string,unknown>){
  return (await withWriteTransaction(db,async ()=>{
    if(!(await taskScope(db,group,owner,actor)).active)throw denied();
    const ref=input.source as TaskSourceRef,s=(await taskSource(db,group,owner,actor,ref,true));
    const old=(await db.prepare('SELECT task_id FROM research_task_sources WHERE source_key=?').get(s.key));
    if(old){if(input.taskId!==undefined&&input.taskId!==old.task_id)throw stale();return {id:String(old.task_id),created:false};}
    const now=new Date().toISOString(),link=input.taskId!==undefined;
    const id=link?text(input.taskId,120):randomUUID();
    let rev=1,state:ResearchTaskState='open',due=dueDate(input.due);
    if(link){
      const task=(await getTask(db,group,owner,id));if(task.revision!==input.revision)throw stale();
      rev=task.revision+1;state=task.state;due=task.due;
      (await db.prepare('UPDATE research_tasks SET revision=? WHERE id=?').run(rev,id));
    }else{
      const title=text(input.title,180);if(!title)throw invalid('请确认任务名称。');
      (await db.prepare('INSERT INTO research_tasks VALUES(?,?,?,?,?,?,?,?)').run(id,group,owner,title,state,rev,due,now));
    }
    (await db.prepare('INSERT INTO research_task_sources VALUES(?,?,?,?,?,?,?,?,?)').run(s.key,id,ref.kind,ref.occ,ref.version,ref.kind==='feedback'?ref.feedbackId!:null,ref.kind==='feedback'?ref.feedbackVersion!:null,ref.kind==='record'?ref.index!:null,rev));
    (await event(db,id,rev,actor,link?'link':'create',state,'',due,now));
    return {id,created:!link};
  }));
}
export async function taskAttachment(file:File){
  if(!file.size||file.size>PRIVATE_MATERIAL_MAX_BYTES||file.name.length>255||/[\x00-\x1f\\/]/u.test(file.name)||!['.pdf','.docx','.txt','.md'].includes(extname(file.name).toLowerCase()))throw invalid('可选附件须为不超过 10 MiB 的 PDF、DOCX、MD 或 TXT。');
  return {name:file.name,bytes:Buffer.from(await file.arrayBuffer())};
}
export async function actOnTask(db:Db,group:string,owner:string,actor:string,id:string,input:Record<string,unknown>,file?:Awaited<ReturnType<typeof taskAttachment>>){
  return (await withWriteTransaction(db,async ()=>{
    const sc=(await taskScope(db,group,owner,actor));if(!sc.active)throw denied();
    const t=(await getTask(db,group,owner,id));
    if(t.revision!==input.revision)throw stale();
    const action=input.action as ResearchTaskAction;
    if(!Object.hasOwn(RESEARCH_TASK_ACTIONS,String(action))||!actions(t.state,sc.mine).includes(action))throw denied();
    const note=text(input.note??'',4000);
    if(['block','revise','cancel','reopen'].includes(action)&&!note)throw invalid('请说明本次状态变更的原因。');
    if(action==='note'&&!note&&!file)throw invalid('请填写备注或选择材料。');
    const next:Partial<Record<ResearchTaskAction,ResearchTaskState>>={start:'in_progress',block:'blocked',report:'reported',accept:'accepted',revise:'in_progress',cancel:'cancelled',reopen:'open'};
    const state=next[action]??t.state,due=action==='defer'?dueDate(input.due):t.due;
    if(action==='defer'&&due===t.due)throw invalid('请选择变化后的截止日期。');
    const rev=t.revision+1;
    (await db.prepare('UPDATE research_tasks SET state=?,revision=?,due_date=? WHERE id=?').run(state,rev,due,id));
    (await event(db,id,rev,actor,action,state,note,due,new Date().toISOString()));
    if(file)(await db.prepare('INSERT INTO research_task_files VALUES(?,?,?,?)').run(id,rev,file.name,file.bytes));
    return {id,revision:rev,state};
  }));
}
export async function taskFile(db:Db,group:string,owner:string,actor:string,id:string,rev:number){
  return (await withWriteTransaction(db,async ()=>{(await taskScope(db,group,owner,actor));(await getTask(db,group,owner,id));
    const f=(await db.prepare('SELECT name,content FROM research_task_files WHERE task_id=? AND revision=?').get(id,rev));
    if(!(f?.content instanceof Uint8Array))throw absent();return {name:String(f.name),content:new Uint8Array(f.content)};
  }));
}
