import {AppError,type AdvicePreview,type PrepItem,type PrepVersion,type PreparationView} from '@knowpilot/shared';
import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {withWriteTransaction} from '../../db/index.ts';
import {researchHistory} from '../history/service.ts';
import {adviceList} from '../advice/service.ts';
import {digest} from '../advice/sources.ts';
import {taskScope} from '../tasks/sources.ts';
import {resolveModelSettings} from '../../agent/model-config.ts';
import {previewFits,runAdvisor} from '../../agent/meeting/history-advisor.ts';
const absent=()=>new AppError('not_found','没有可访问的组会准备报告。');
const stale=()=>new AppError('invalid_argument','资料、场次或报告版本已变化，请重新预览。',{httpStatus:409});
const activeRuns=new WeakMap<object,Set<string>>();
const question='依据已授权的组会材料选择待讨论的核验事项。';
function build(d:KnowledgeDeps,occ:string,owner:string,actor:string,cutoff:string){
  const db=d.db;
  const o=db.prepare(`SELECT o.id,o.status,o.starts_at,o.sequence_no,o.series_id,s.title,g.group_id FROM meeting_occurrences o JOIN meeting_series s ON s.id=o.series_id
    JOIN meeting_series_scopes g ON g.id=s.id JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=? AND p.included=1 JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=p.user_id AND a.viewer_id=? JOIN users u ON u.id=p.user_id AND u.role='member' WHERE o.id=?`).get(owner,actor,occ);
  if(!o)throw absent();
  const group=String(o.group_id),scope=taskScope(db,group,owner,actor);
  const previous=db.prepare("SELECT o.id FROM meeting_occurrences o JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=? AND p.included=1 WHERE series_id=? AND sequence_no<? AND status='held' AND held_at<=? ORDER BY sequence_no DESC LIMIT 1").get(owner,String(o.series_id),Number(o.sequence_no),cutoff);
  const h=researchHistory(db,group,owner,actor,undefined,new Date(Date.parse(cutoff)+1).toISOString(),new Date(cutoff));
  const items:PrepItem[]=[],tasks=new Map<string,PrepItem>();
  const unresolved=new Set(h.metrics.find(m=>m.label==='本人标记持续的问题')?.numerator??[]);
  for(const q of h.questions.filter(q=>q.track===null)){const src=h.sources.find(e=>e.id===q.source);if(src)items.push({id:'untracked:'+q.key,kind:'question',title:'本人记录的问题 · 未标记解决状态',text:q.text,href:src.href});}
  for(const e of h.sources){
    if(e.kind==='meeting')continue;
    const item={id:e.id,kind:e.kind,title:e.title,text:e.detail,href:e.href};
    if(e.kind==='task'){const key=e.id.slice(0,e.id.lastIndexOf(':')),old=tasks.get(key);
      if(!old||Number(old.id.split(':').at(-1))<Number(e.id.split(':').at(-1)))tasks.set(key,item);
    }else if(e.kind==='progress'){const u=new URL(e.href??'/','https://fixture.invalid');
      if(u.searchParams.get('series')===o.series_id&&Number(u.searchParams.get('sequence'))===Number(o.sequence_no)-1)items.push(item);
    }else if(e.kind==='question'?unresolved.has(e.id):previous&&e.href?.includes('/meetings/'+previous.id+'/'))items.push(item);
  }
  items.push(...tasks.values());
  for(const a of adviceList(d,group,owner,actor)){
    const row=db.prepare('SELECT created_at FROM research_advice WHERE id=?').get(a.id);
    if(!row||String(row.created_at)>cutoff)continue;
    for(const [i,x] of a.items.entries())items.push({id:'advice:'+a.id+':'+i,kind:'advice',title:x.kind,text:x.proposal+' · '+x.verify,href:'/research-advice?'+new URLSearchParams({group,owner})});
  }
  const meeting={id:occ,title:String(o.title),status:String(o.status),startsAt:String(o.starts_at)};
  const key=digest([meeting,owner,items]);
  const settings=resolveModelSettings(db,d.config);let destination='';try{destination=new URL(settings.baseUrl).origin;}catch{}
  const sources=items.map((e,i)=>({id:'H'+(i+1),kind:'history' as const,originalId:e.id,version:digest(e),title:e.title,text:e.text,href:e.href}));
  const ai:AdvicePreview={input:{question,cutoff,documents:[]},sources,digest:digest([key,settings.reasonerModel,settings.baseUrl,sources]),destination,model:settings.reasonerModel,available:settings.available&&!!destination,overBudget:!previewFits(question,sources)};
  return {meeting,canEdit:scope.mine&&scope.active&&Date.parse(meeting.startsAt)>Date.now()&&['planned','rescheduled'].includes(meeting.status),cutoff,digest:key,items,ai};
}
export function preparationView(d:KnowledgeDeps,occ:string,owner:string,actor:string,now=new Date()):PreparationView{
  return withWriteTransaction(d.db,()=>{
    const p=build(d,occ,owner,actor,now.toISOString());
    const versions=d.db.prepare('SELECT * FROM meeting_preparation_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision DESC').all(occ,owner).map(v=>{
      const then=build(d,occ,owner,actor,String(v.cutoff)),allowed=new Set(then.items.map(digest));
      const all=JSON.parse(String(v.items_json)) as PrepItem[],items=all.filter(e=>allowed.has(digest(e))),hidden=all.length-items.length;
      return {revision:Number(v.revision),createdAt:String(v.created_at),cutoff:String(v.cutoff),startsAt:String(v.starts_at),discussion:hidden?'来源已撤回或不再可见，讨论提纲已隐藏。':String(v.discussion),items,hidden} satisfies PrepVersion;
    });
    return {...p,versions};
  });
}
export async function updatePreparation(d:KnowledgeDeps,occ:string,owner:string,actor:string,b:Record<string,unknown>){
  const verify=()=>{const p=build(d,occ,owner,actor,new Date().toISOString());
    if(!p.canEdit)throw new AppError('permission_denied','仅在组学生本人可为已排期组会准备报告。');
    if(b.digest!==p.digest)throw stale();return p;};
  if(b.action==='generate'){
    const check=()=>{const p=verify();if(b.consent!==true||b.aiDigest!==p.ai.digest||b.model!==p.ai.model||b.destination!==p.ai.destination||!p.ai.available||p.ai.overBudget||!p.ai.sources.length)throw stale();return p.ai;};
    const ai=withWriteTransaction(d.db,check),running=activeRuns.get(d.db)??new Set<string>();
    activeRuns.set(d.db,running);if(running.has(ai.digest))throw stale();running.add(ai.digest);
    try{const result=await runAdvisor(d,owner,ai,()=>withWriteTransaction(d.db,check));withWriteTransaction(d.db,check);return {suggestions:result};}
    finally{running.delete(ai.digest);}
  }
  if(b.action!=='save'||typeof b.discussion!=='string'||b.discussion.length>3000)throw new AppError('invalid_argument','请填写不超过 3000 字的讨论提纲。');
  withWriteTransaction(d.db,()=>{const p=verify(),text=String(b.discussion).trim();
    const old=d.db.prepare('SELECT * FROM meeting_preparation_versions WHERE occurrence_id=? AND owner_id=? ORDER BY revision DESC LIMIT 1').get(occ,owner);
    if(old?.digest===p.digest&&old?.discussion===text)return;
    const rev=Number(old?.revision??0);if(b.revision!==rev)throw stale();
    d.db.prepare('INSERT INTO meeting_preparation_versions VALUES(?,?,?,?,?,?,?,?,?)').run(occ,owner,rev+1,p.cutoff,p.cutoff,p.meeting.startsAt,p.digest,JSON.stringify(p.items),text);});
  return preparationView(d,occ,owner,actor);
}
