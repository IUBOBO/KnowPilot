import {AppError,type AdvicePreview,type PrepItem,type PrepVersion,type PreparationView} from '@knowpilot/shared';
import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {withWriteTransaction} from '../../db/index.ts';
import {researchHistory} from '../history/service.ts';
import {adviceList,archivedAdviceItems} from '../advice/service.ts';
import {digest} from '../advice/sources.ts';
import {taskScope} from '../tasks/sources.ts';
import {resolveModelSettings} from '../../agent/model-config.ts';
import {previewFits,runAdvisor} from '../../agent/meeting/history-advisor.ts';
const absent=()=>new AppError('not_found','没有可访问的组会准备报告。');
const stale=()=>new AppError('invalid_argument','资料、场次或报告版本已变化，请重新预览。',{httpStatus:409});
import type {Db} from '../../db/index.ts';
import {RECORD_LABELS,type ResearchHistory,type AdoptedAction,type AdviceItem} from '@knowpilot/shared';
import {currentCycle} from '../progress/cycles.ts';
import {confirmedVersionForActor} from '../records/confirmation.ts';
async function versionsFor(db:Db,series:string,owner:string){
 return new Map((await db.prepare('SELECT v.id,v.occurrence_id AS occ FROM meeting_record_versions v JOIN meeting_occurrences o ON o.id=v.occurrence_id WHERE o.series_id=? AND v.owner_id=? AND NOT EXISTS (SELECT 1 FROM meeting_record_revocations rv WHERE rv.version_id=v.id)').all(series,owner)).map(r=>['record:'+r.id,String(r.occ)]));
}
function questions(h:ResearchHistory,versions:Map<string,string>):PrepItem[]{
 const open=new Set(h.metrics.find(m=>m.label==='本人标记持续的问题')?.numerator??[]);
 return h.questions.filter(q=>versions.has(q.source)&&(q.track===null||open.has('question:'+q.key+':'+q.revision))).map(q=>({
 id:'discussion:'+q.key+':'+q.revision,kind:'question',title:q.track===null?'本人记录的问题 · 未标记解决状态':'本人标记持续的问题',text:q.text,href:h.sources.find(e=>e.id===q.source)?.href??null}));
}
export async function cohortQuestions(db:Db,group:string,owner:string,actor:string,series:string,now:Date){
 return questions((await researchHistory(db,group,owner,actor,undefined,undefined,now)),(await versionsFor(db,series,owner)));
}
const question='依据已授权的组会材料选择待讨论的核验事项。';
async function build(d:KnowledgeDeps,occ:string,owner:string,actor:string,cutoff:string,historical=false){
  const db=d.db;
  const o=(await db.prepare(`SELECT o.id,o.status,o.starts_at,o.original_at,o.sequence_no,o.series_id,s.title,g.group_id FROM meeting_occurrences o JOIN meeting_series s ON s.id=o.series_id
    JOIN meeting_series_scopes g ON g.id=s.id JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=? AND p.included=1 JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=p.user_id AND a.viewer_id=? JOIN users u ON u.id=p.user_id AND u.role='member' JOIN meeting_memberships m ON m.group_id=g.group_id AND m.user_id=p.user_id WHERE o.id=? AND (m.active=1 OR o.status IN ('held','cancelled'))`).get(owner,actor,occ));
  if(!o)throw absent();
  const group=String(o.group_id),scope=(await taskScope(db,group,owner,actor));
  const previous=(await db.prepare("SELECT o.id FROM meeting_occurrences o JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=? AND p.included=1 WHERE series_id=? AND o.id<>? AND status='held' AND held_at<=? ORDER BY held_at DESC,o.id LIMIT 1").get(owner,String(o.series_id),occ,cutoff));
  const h=(await researchHistory(db,group,owner,actor,undefined,new Date(Date.parse(cutoff)+1).toISOString(),new Date(cutoff)));
  const items:PrepItem[]=[],tasks=new Map<string,PrepItem>();
  const versions=(await versionsFor(db,String(o.series_id),owner));
  items.push(...questions(h,versions));
  // A single reschedule moves the meeting, not the recurring progress anchors.
  // Historical projections stop at their cutoff, including when a later slot has already met.
  const boundary=o.status==='rescheduled'?o.starts_at:o.original_at;
  const cycle=(await currentCycle(db,String(o.series_id),String(o.title),new Date(Math.min(Date.parse(cutoff),Date.parse(String(boundary))-1))));
  const progress=new Set((await db.prepare('SELECT id FROM research_progress_updates WHERE series_id=? AND owner_id=? AND (? OR sequence_no=?)').all(String(o.series_id),owner,Number(historical),cycle?.sequence??-1)).map(r=>String(r.id)));
  const feedback=new Set((await db.prepare('SELECT fv.id FROM meeting_feedback_versions fv JOIN meeting_feedback f ON f.id=fv.feedback_id JOIN meeting_record_versions r ON r.id=f.record_version_id WHERE r.occurrence_id=? AND r.owner_id=?').all(previous?String(previous.id):'',owner)).map(r=>'feedback:'+r.id));
  for(const e of h.sources){
    if(e.kind==='meeting')continue;
    const item={id:e.id,kind:e.kind,title:e.title,text:e.detail,href:e.href};
    if(e.kind==='task'){const key=e.id.slice(0,e.id.lastIndexOf(':')),old=tasks.get(key);
      if(!old||Number(old.id.split(':').at(-1))<Number(e.id.split(':').at(-1)))tasks.set(key,item);
    }else if(e.kind==='progress'&&e.id.startsWith('progress:')&&progress.has(e.id.split(':')[1]!))items.push(item);
    else if(e.kind==='feedback'&&(historical||feedback.has(e.id)))items.push(item);
    else if(e.kind==='record'&&versions.has(e.id)&&(historical||versions.get(e.id)===previous?.id)){
      const v=(await confirmedVersionForActor(db,versions.get(e.id)!,owner,actor,e.id.slice(7)));
      v.items.forEach((x,i)=>{if(!x.unavailable)items.push({id:e.id+':'+i,kind:'record',title:RECORD_LABELS[x.field]+' · '+x.review,text:x.text,href:e.href});});
    }
  }
  items.push(...tasks.values());
  if(historical)items.push(...(await archivedAdviceItems(d,group,owner,actor,cutoff)));
  else for(const a of (await adviceList(d,group,owner,actor))){
    const row=(await db.prepare('SELECT created_at FROM research_advice WHERE id=?').get(a.id));
    if(!row||String(row.created_at)>cutoff)continue;
    for(const [i,x] of a.items.entries())items.push({id:'advice:'+a.id+':'+i,kind:'advice',title:x.kind,text:x.proposal+' · '+x.verify,href:'/research-advice?'+new URLSearchParams({group,owner})+'#advice-'+a.id});
  }
  const meeting={id:occ,title:String(o.title),status:String(o.status),startsAt:String(o.starts_at)};
  const key=digest([meeting,owner,items]);
  const settings=(await resolveModelSettings(db,d.config));let destination='';try{destination=new URL(settings.baseUrl).origin;}catch{}
  const sources=items.map((e,i)=>({id:'H'+(i+1),kind:'history' as const,originalId:e.id,version:digest(e),title:e.title,text:e.text,href:e.href}));
  const ai:AdvicePreview={input:{question,cutoff,documents:[]},sources,digest:digest([key,settings.reasonerModel,settings.baseUrl,sources]),destination,model:settings.reasonerModel,available:settings.available&&!!destination,overBudget:!previewFits(question,sources)};
  return {meeting,cycle,canEdit:scope.mine&&scope.active&&Date.parse(meeting.startsAt)>Date.now()&&['planned','rescheduled'].includes(meeting.status),cutoff,digest:key,items,ai};
}
export async function preparationView(d:KnowledgeDeps,occ:string,owner:string,actor:string,now=new Date()):Promise<PreparationView>{
  return (await withWriteTransaction(d.db,async ()=>{
    const p=(await build(d,occ,owner,actor,now.toISOString()));
    const versions=(await Promise.all((await d.db.prepare('SELECT * FROM meeting_preparation_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision DESC').all(occ,owner)).map(async v=>{
      const then=(await build(d,occ,owner,actor,String(v.cutoff),true)),allowed=new Set(then.items.map(e=>e.id));
      const all=JSON.parse(String(v.items_json)) as PrepItem[],items=all.filter(e=>allowed.has(e.id)),hidden=all.length-items.length;
      return {revision:Number(v.revision),createdAt:String(v.created_at),cutoff:String(v.cutoff),startsAt:String(v.starts_at),discussion:hidden?'来源已撤回或不再可见，讨论提纲已隐藏。':String(v.discussion),items,hidden,adopted:(JSON.parse(String(v.adopted)) as AdoptedAction[]).filter(a=>a.citations.every(c=>items.some(i=>i.id===c.id&&i.text.includes(c.excerpt))))} satisfies PrepVersion;
    })));
    return {...p,versions};
  }));
}
export async function updatePreparation(d:KnowledgeDeps,occ:string,owner:string,actor:string,b:Record<string,unknown>){
  const verify=async ()=>{const p=(await build(d,occ,owner,actor,new Date().toISOString()));
    if(!p.canEdit)throw new AppError('permission_denied','仅在组学生本人可为已排期组会准备报告。');
    if(b.digest!==p.digest)throw stale();return p;};
  if(b.action==='generate'){
    const check=async ()=>{const p=(await verify());if(b.consent!==true||b.aiDigest!==p.ai.digest||b.model!==p.ai.model||b.destination!==p.ai.destination||!p.ai.available||p.ai.overBudget||!p.ai.sources.length)throw stale();return p.ai;};
    if(b.attempt!==undefined&&(typeof b.attempt!=='string'||!b.attempt.trim()||b.attempt.length>128)||b.retry!==undefined&&typeof b.retry!=='boolean')throw new AppError('invalid_argument','发送授权标识无效，请重新授权。');
    const attempt=typeof b.attempt==='string'?b.attempt:'initial';
    const claim=(await withWriteTransaction(d.db,async ()=>{
      const ai=(await check()),row=(await d.db.prepare('SELECT * FROM meeting_preparation_runs WHERE occ=? AND owner=? AND digest=?').get(occ,owner,ai.digest));
      if(row?.status==='done')return {ai,cached:String(row.payload)};
      if(row&&(row.attempt===attempt||row.status==='running'&&Number(row.started)>Date.now()-120000||b.retry!==true))throw stale();
      if(!(await d.db.prepare("INSERT INTO meeting_preparation_attempts VALUES(?,?,?,?) ON CONFLICT DO NOTHING").run(occ,owner,ai.digest,attempt)).changes)throw stale();
      (await d.db.prepare("INSERT INTO meeting_preparation_runs VALUES(?,?,?,?,'running',NULL,?) ON CONFLICT(occ,owner,digest) DO UPDATE SET attempt=excluded.attempt,status='running',started=excluded.started,payload=NULL").run(occ,owner,ai.digest,attempt,Date.now()));
      return {ai,cached:null};}));
    if(claim.cached)return {suggestions:(JSON.parse(claim.cached) as {suggestions:AdviceItem[]}).suggestions};
    try{const suggestions=await runAdvisor(d,owner,claim.ai,async ()=>(await withWriteTransaction(d.db,async ()=>{
      if(!(await d.db.prepare("SELECT 1 FROM meeting_preparation_runs WHERE occ=? AND owner=? AND digest=? AND attempt=? AND status='running'").get(occ,owner,claim.ai.digest,attempt)))throw stale();
      return (await check());})));
      const adopted:AdoptedAction[]=suggestions.map(s=>({proposal:s.proposal,verify:s.verify,citations:s.citations.map(c=>({id:claim.ai.sources.find(e=>e.id===c.id)!.originalId,excerpt:c.excerpt}))}));
      (await withWriteTransaction(d.db,async ()=>{(await check());if(!(await d.db.prepare("UPDATE meeting_preparation_runs SET status='done',payload=? WHERE occ=? AND owner=? AND digest=? AND attempt=? AND status='running'").run(JSON.stringify({suggestions,adopted}),occ,owner,claim.ai.digest,attempt)).changes)throw stale();}));return {suggestions};
    }catch(e){(await d.db.prepare("UPDATE meeting_preparation_runs SET status='failed' WHERE occ=? AND owner=? AND digest=? AND attempt=?").run(occ,owner,claim.ai.digest,attempt));throw e;}
  }
  if(b.action!=='save'||typeof b.discussion!=='string'||b.discussion.length>3000)throw new AppError('invalid_argument','请填写不超过 3000 字的讨论提纲。');
  (await withWriteTransaction(d.db,async ()=>{const p=(await verify()),text=String(b.discussion).trim();
    const old=(await d.db.prepare('SELECT * FROM meeting_preparation_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision DESC LIMIT 1').get(occ,owner));
    let adopted:AdoptedAction[]=old?(JSON.parse(String(old.adopted)) as AdoptedAction[]).filter(a=>a.citations.every(c=>p.items.some(e=>e.id===c.id&&e.text.includes(c.excerpt)))):[];
    if(b.adopted!==undefined){if(!Array.isArray(b.adopted)||b.adopted.length>8||b.adopted.some(i=>!Number.isSafeInteger(i)||i<0))throw stale();
      if(b.adopted.length){if(b.aiDigest!==p.ai.digest)throw stale();const row=(await d.db.prepare("SELECT payload FROM meeting_preparation_runs WHERE occ=? AND owner=? AND digest=? AND status='done'").get(occ,owner,p.ai.digest));
        if(!row)throw stale();const actions=(JSON.parse(String(row.payload)) as {adopted:AdoptedAction[]}).adopted;
        for(const i of b.adopted){const a=actions[i];if(!a)throw stale();if(!adopted.some(prior=>JSON.stringify(prior)===JSON.stringify(a)))adopted.push(a);}}}
    if(old?.digest===p.digest&&old?.discussion===text&&old?.adopted===JSON.stringify(adopted))return;
    const rev=Number(old?.revision??0);if(b.revision!==rev)throw stale();
    (await d.db.prepare('INSERT INTO meeting_preparation_versions VALUES(?,?,?,?,?,?,?,?,?,?)').run(occ,owner,rev+1,p.cutoff,p.cutoff,p.meeting.startsAt,p.digest,JSON.stringify(p.items),text,JSON.stringify(adopted)));}));
  return (await preparationView(d,occ,owner,actor));
}
