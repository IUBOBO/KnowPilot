import { filterAsync } from '../../db/async-collections.ts';
import { everyAsync } from '../../db/async-collections.ts';
import {randomUUID} from 'node:crypto';
import {AppError,type AdviceEvidence,type AdviceItem,type AdviceResult,type AdviceInput} from '@knowpilot/shared';
import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {withWriteTransaction} from '../../db/index.ts';
import {resolveModelSettings} from '../../agent/model-config.ts';
import {runAdvisor} from '../../agent/meeting/history-advisor.ts';
import {taskScope} from '../tasks/sources.ts';
import {changed,checkSources,historySources,literature,digest,preview,parseInput,user} from './sources.ts';

const running=new WeakMap<object,Set<string>>();
async function own(deps:KnowledgeDeps,group:string,owner:string,actor:string){
  (await user(deps,actor));
  const s=(await taskScope(deps.db,group,owner,actor));
  if(!s.mine||!s.active)throw new AppError('permission_denied','仅在组的本人可以授权或更改建议。');
}
async function citationValidator(d:KnowledgeDeps,group:string,owner:string,actor:string,input:AdviceInput,prior:AdviceEvidence[]){
  const live=(await historySources(d,group,owner,actor,input));
  return async (item:AdviceItem)=>item.citations.length>0&&(await everyAsync(item.citations, async c=>{
          const src=prior.find(s=>s.id===c.id);if(!src||!c.excerpt||!src.text.includes(c.excerpt))return false;
          try{
            const current=src.kind==='literature'?(await literature(d,actor,[src.documentId!],[src.originalId]))[0]:live.find(e=>e.originalId===src.originalId);
            return !!current&&current.text.includes(c.excerpt)&&(current.version===src.version||src.kind==='history'&&src.originalId.startsWith('task:'));
          }catch(e){if(e instanceof AppError)return false;throw e;}
        }));
}
async function read(deps:KnowledgeDeps,group:string,owner:string,actor:string,showSharingControl=false):Promise<AdviceResult[]>{
  const s=(await taskScope(deps.db,group,owner,actor));
  const rows=(await deps.db.prepare('SELECT * FROM research_advice WHERE group_id=? AND owner_id=? AND (? OR shared=1) ORDER BY created_at DESC,id').all(group,owner,Number(s.mine)));
  return (await Promise.all(rows.map(async r=>{
    const input=JSON.parse(String(r.input_json)) as AdviceInput,sources=JSON.parse(String(r.sources_json)) as AdviceEvidence[];
    let items=JSON.parse(String(r.items_json)) as AdviceItem[];
    try{(await checkSources(deps,group,owner,actor,input,sources));}catch(e){
      if(!(e instanceof AppError))throw e;
      if(!showSharingControl)return [];
      items=(await filterAsync(items, (await citationValidator(deps,group,owner,actor,input,sources))));
      if(!items.length&&s.mine&&r.shared===1)return [{id:String(r.id),question:'共享授权 · 来源已变化',cutoff:input.cutoff,shared:true,state:r.state as AdviceResult['state'],items:[],sources:[]}];
      if(!items.length)return [];
    }
    const cited=new Set(items.flatMap(i=>i.citations.map(c=>c.id)));
    const visible=sources.filter(e=>cited.has(e.id)).map(e=>({...e,text:items.flatMap(i=>i.citations).filter(c=>c.id===e.id).map(c=>c.excerpt).join('\n')}));
    return [{id:String(r.id),question:input.question,cutoff:input.cutoff,shared:r.shared===1,state:r.state as AdviceResult['state'],items,sources:visible}];
  }))).flat();
}
export async function adviceList(deps:KnowledgeDeps,group:string,owner:string,actor:string,showSharingControl=false){
  if(deps.db.isTransaction)return (await read(deps,group,owner,actor,showSharingControl));
  return (await withWriteTransaction(deps.db,async ()=>(await read(deps,group,owner,actor,showSharingControl))));
}
// Saved reports verify their cited excerpts under today's access, independent of display names.
export async function archivedAdviceItems(d:KnowledgeDeps,group:string,owner:string,actor:string,cutoff:string){
  const scope=(await taskScope(d.db,group,owner,actor));
  return (await Promise.all((await d.db.prepare('SELECT * FROM research_advice WHERE group_id=? AND owner_id=? AND (? OR shared=1) AND created_at<=? ORDER BY created_at DESC,id')
    .all(group,owner,Number(scope.mine),cutoff)).map(async row=>{
      const input=JSON.parse(String(row.input_json)) as AdviceInput,prior=JSON.parse(String(row.sources_json)) as AdviceEvidence[];
      const visibleItems=(await citationValidator(d,group,owner,actor,input,prior));
      return (await Promise.all((JSON.parse(String(row.items_json)) as AdviceItem[]).map(async (item,index)=>{
        const visible=(await (visibleItems(item)));
        return visible?[{id:'advice:'+row.id+':'+index,kind:'advice' as const,title:item.kind,text:item.proposal+' · '+item.verify,href:'/research-advice?'+new URLSearchParams({group,owner})+'#advice-'+row.id}]:[];
      }))).flat();
    }))).flat();
}
export async function generateAdvice(deps:KnowledgeDeps,group:string,owner:string,actor:string,body:Record<string,unknown>){
  (await own(deps,group,owner,actor));
  if(body.consent!==true)throw new AppError('permission_denied','请先预览并明确同意本次发送。');
  const input=parseInput(body),p=await preview(deps,group,owner,actor,input);
  if(p.overBudget)throw new AppError('invalid_argument','本次材料超过发送预算，请缩小范围。');
  if(!p.available||body.digest!==p.digest||body.destination!==p.destination||body.model!==p.model)throw changed();
  if(!p.sources.some(s=>s.kind==='history'))throw new AppError('invalid_argument','暂无可核验的个人历史。');
  const active=running.get(deps.db)??new Set();running.set(deps.db,active);
  if(active.has(p.digest))throw changed();
  active.add(p.digest);
  async function verify(){
    (await own(deps,group,owner,actor));(await checkSources(deps,group,owner,actor,input,p.sources));
    const s=(await resolveModelSettings(deps.db,deps.config));if(!s.available||digest([group,owner,input,p.sources,s.reasonerModel,s.baseUrl])!==p.digest)throw changed();
  }
  try{
    if(!(await deps.db.prepare('SELECT 1 FROM research_advice WHERE group_id=? AND owner_id=? AND digest=?').get(group,owner,p.digest))){
      const items=await runAdvisor(deps,owner,p,async ()=>(await withWriteTransaction(deps.db,verify)));
      (await withWriteTransaction(deps.db,async ()=>{(await verify());(await deps.db.prepare("INSERT INTO research_advice(id,group_id,owner_id,digest,input_json,sources_json,items_json,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
        .run(randomUUID(),group,owner,p.digest,JSON.stringify(input),JSON.stringify(p.sources),JSON.stringify(items),new Date().toISOString()));}));
    }
    return (await adviceList(deps,group,owner,actor));
  }finally{active.delete(p.digest);}
}
export async function markAdvice(deps:KnowledgeDeps,group:string,owner:string,actor:string,id:string,body:Record<string,unknown>){
  return (await withWriteTransaction(deps.db,async ()=>{
    (await own(deps,group,owner,actor));
    if(body.shared===false){
      const result=(await deps.db.prepare('UPDATE research_advice SET shared=0 WHERE id=? AND group_id=? AND owner_id=?').run(id,group,owner));
      if(!result.changes)throw changed();
      return (await read(deps,group,owner,actor,true));
    }
    if(!(await read(deps,group,owner,actor)).some(a=>a.id===id))throw changed();
    if(typeof body.shared==='boolean')(await deps.db.prepare('UPDATE research_advice SET shared=? WHERE id=? AND group_id=? AND owner_id=?').run(Number(body.shared),id,group,owner));
    else if(['待核对','已采纳','已忽略'].includes(String(body.state)))(await deps.db.prepare('UPDATE research_advice SET state=? WHERE id=? AND group_id=? AND owner_id=?').run(String(body.state),id,group,owner));
    else throw new AppError('invalid_argument','建议标记无效。');return (await read(deps,group,owner,actor));
  }));
}
