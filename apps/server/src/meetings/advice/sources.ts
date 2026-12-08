import { filterAsync } from '../../db/async-collections.ts';
import {createHash} from 'node:crypto';
import {AppError,type AdviceEvidence,type AdviceInput,type AdvicePreview} from '@knowpilot/shared';
import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {resolveModelSettings} from '../../agent/model-config.ts';
import {previewFits} from '../../agent/meeting/history-advisor.ts';
import {researchHistory} from '../history/service.ts';
import {taskScope} from '../tasks/sources.ts';
import {findUserById,toAuthUser} from '../../auth/users.ts';
import {resolveAskScopeDocuments} from '../../agent/document-scope.ts';
import {retrieveDocumentPage} from '../../retrieval/service.ts';
import {EvidencePool} from '../../agent/evidence.ts';
import {loadChunkEvidenceRows} from '../../documents/repo.ts';
export const digest=(obj:unknown)=>createHash('sha256').update(JSON.stringify(obj)).digest('hex');
export const changed=()=>new AppError('invalid_argument','材料、权限或模型目标已变化，请重新预览并授权。',{httpStatus:409});
export function parseInput(raw:Record<string,unknown>):AdviceInput{
  if(typeof raw.question!=='string'||!raw.question.trim()||raw.question.length>300||typeof raw.cutoff!=='string'||!Number.isFinite(Date.parse(raw.cutoff))||
    new Date(raw.cutoff).toISOString()!==raw.cutoff||Date.parse(raw.cutoff)>Date.now()+1000||!Array.isArray(raw.documents)||raw.documents.length>8||!raw.documents.every(d=>typeof d==='string'&&d.length<=128))throw new AppError('invalid_argument','请提供问题、有效截止时间及至多八份资料。');
  return {question:raw.question.trim(),cutoff:raw.cutoff,documents:[...new Set(raw.documents as string[])]};
}
export async function user(deps:KnowledgeDeps,actor:string){
  const row=(await findUserById(deps.db,actor));if(!row||row.status!=='active')throw new AppError('permission_denied','当前身份不可用。');return toAuthUser(row);
}
export async function historySources(deps:KnowledgeDeps,group:string,owner:string,actor:string,input:AdviceInput):Promise<AdviceEvidence[]>{
  const h=(await researchHistory(deps.db,group,owner,actor,undefined,input.cutoff));
  const events=new Map(h.sources.map(s=>[s.id,s]));
  return h.timeline.map(id=>events.get(id)!).filter(s=>['record','feedback','task','progress','question'].includes(s.kind)&&s.detail.trim()).slice(0,14).map((s,i)=>({
    id:'H'+(i+1),kind:'history',originalId:s.id,version:digest(s),title:s.at.slice(0,10)+' · '+s.title,text:s.detail.slice(0,750),href:s.href}));
}
export async function literature(deps:KnowledgeDeps,actor:string,docs:string[],ids:string[]):Promise<AdviceEvidence[]>{
  if(!docs.length&&!ids.length)return [];
  const approved=new Map((await resolveAskScopeDocuments(deps.db,(await user(deps,actor)),docs)).map(d=>[d.id,d.version]));
  if(approved.size!==docs.length)throw changed();
  if(ids.length){
    const placeholders=(values:string[])=>values.map(()=>'?').join(',');
    if(!docs.length||(await deps.db.prepare(`SELECT c.id FROM doc_chunks c JOIN documents d ON d.id=c.doc_id WHERE c.id IN (${placeholders(ids)}) AND c.doc_id IN (${placeholders(docs)}) AND d.consent_confirmed_by IS NOT NULL AND d.consent_confirmed_at IS NOT NULL AND d.status='ready'`).all(...ids,...docs)).length!==ids.length)throw changed();
  }
  const rows=(await loadChunkEvidenceRows(deps.db,ids));
  return (await Promise.all(ids.map(async (id,i)=>{const r=rows.get(id);
    if(!r||!approved.has(r.documentId)||!(await deps.db.prepare('SELECT 1 FROM documents WHERE id=? AND consent_confirmed_by IS NOT NULL AND consent_confirmed_at IS NOT NULL').get(r.documentId)))throw changed();
    return {id:'E'+(i+1),kind:'literature',originalId:id,documentId:r.documentId,version:digest([approved.get(r.documentId),r]),title:r.documentTitle+(r.page?' · 第 '+r.page+' 页':''),text:r.text.slice(0,900),href:'/chunk/'+encodeURIComponent(id)};
  })));
}
export async function checkSources(deps:KnowledgeDeps,group:string,owner:string,actor:string,input:AdviceInput,prior:AdviceEvidence[]){
  const fresh=[...(await historySources(deps,group,owner,actor,input)),...(await literature(deps,actor,input.documents,prior.filter(s=>s.kind==='literature').map(s=>s.originalId)))];
  if(digest(fresh)!==digest(prior))throw changed();
}
export async function preview(deps:KnowledgeDeps,group:string,owner:string,actor:string,input:AdviceInput):Promise<AdvicePreview>{
  const scope=(await taskScope(deps.db,group,owner,actor));if(!scope.mine||!scope.active)throw new AppError('permission_denied','仅在组学生本人可以准备发送授权。');
  const sources=(await historySources(deps,group,owner,actor,input));
  const allowed=input.documents.length===0?[]:(await filterAsync((await resolveAskScopeDocuments(deps.db,(await user(deps,actor)),input.documents)), async d=>(await deps.db.prepare('SELECT 1 FROM documents WHERE id=? AND consent_confirmed_by IS NOT NULL AND consent_confirmed_at IS NOT NULL').get(d.id))));
  if(allowed.length!==input.documents.length)throw changed();
  if(allowed.length){
    const r=await retrieveDocumentPage(deps.db,deps.config,{version:1,scope:{kind:'document'},strategy:'keyword',limit:6,offset:0,candidateLimit:6,query:input.question},undefined,allowed.map(d=>d.id));
    const pool=new EvidencePool(),ids:string[]=[];
    for(const hit of r.search.hits){if(!allowed.some(d=>d.id===hit.documentId))throw changed();
      if(pool.addDoc(hit,hit.segments.map(s=>s.text).join('')).isNew)ids.push(hit.chunkId);}
    sources.push(...(await literature(deps,actor,input.documents,ids)));
  }
  const s=(await resolveModelSettings(deps.db,deps.config));
  let destination='';try{destination=new URL(s.baseUrl).origin;}catch{/* manual browsing remains available */}
  return {input,sources,overBudget:!previewFits(input.question,sources),digest:digest([group,owner,input,sources,s.reasonerModel,s.baseUrl]),model:s.reasonerModel,destination,available:s.available&&!!destination};
}
