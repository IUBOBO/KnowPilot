import {randomUUID} from 'node:crypto';
import {AppError,type FeedbackSource,type FeedbackView,type FeedbackRevision,type MentorFeedback} from '@knowpilot/shared';
import type {KnowledgeDeps} from '../../knowledge/generate.ts';
import {withWriteTransaction,type Db} from '../../db/index.ts';
import {confirmedVersionForActor} from '../records/confirmation.ts';
import {requireModelSettings,resolveModelSettings} from '../../agent/model-config.ts';
import {selectFeedback} from '../../agent/meeting/feedback-extractor.ts';
import {hash,labeledLines,materialLines} from './sources.ts';

export interface FeedbackScope {occ:string;owner:string;actor:string;version:string}
type Input=Record<string,unknown>;
const absent=()=>new AppError('not_found','没有可访问的反馈或原始记录。');
const conflict=(m:string)=>new AppError('invalid_argument',m,{httpStatus:409});
function bounded(value:unknown,max:number,label:string){
  if(typeof value!=='string'||!value.trim()||value.length>max)throw new AppError('invalid_argument','请填写有效的'+label+'。');
  return value.trim();
}
function access(db:Db,s:FeedbackScope,write=false){
  confirmedVersionForActor(db,s.occ,s.owner,s.actor,s.version);
  if(write&&s.actor===s.owner)throw new AppError('permission_denied','仅授权导师能录入和决定反馈。');
  const u=db.prepare('SELECT display_name,username FROM users WHERE id=? AND status=\'active\'').get(s.actor);
  if(!u)throw absent();
  const names=[...new Set([String(u.display_name),String(u.username)])];
  const ambiguity=db.prepare(`SELECT 1 FROM meeting_memberships m JOIN users other ON other.id=m.user_id
    JOIN meeting_series_scopes g ON g.group_id=m.group_id JOIN meeting_occurrences o ON o.series_id=g.id
    WHERE o.id=? AND m.user_id<>? AND (other.display_name=? OR other.username=?)`);
  return [...names.filter(n=>!ambiguity.get(s.occ,s.actor,n,n)),'@'+String(u.username)];
}
function versions(db:Db,id:string):FeedbackRevision[]{
  return db.prepare('SELECT id,revision,text,reason,confirmed_by AS confirmedBy,created_at AS createdAt FROM meeting_feedback_versions WHERE feedback_id=? ORDER BY revision DESC').all(id) as unknown as FeedbackRevision[];
}
function sourceAvailable(db:Db,s:FeedbackScope,source:FeedbackSource|null){
  return !source||source.kind==='transcript'||materialLines(db,s.occ,s.owner,s.actor,[source.speaker]).some(l=>l.key===source.key);
}
// Caller keeps this authorization and its dependent write in one transaction.
export function formalFeedbackForActor(db:Db,s:FeedbackScope,feedbackId:string,revisionId:string,currentOnly=false){
  access(db,s);
  const row=db.prepare(`SELECT v.id,v.revision,v.text,f.source_json,f.id feedbackId,f.author_id authorId FROM meeting_feedback_versions v
    JOIN meeting_feedback f ON f.id=v.feedback_id WHERE f.id=? AND v.id=? AND f.record_version_id=? AND f.status='confirmed'
    AND (?=0 OR NOT EXISTS(SELECT 1 FROM meeting_feedback_versions newer WHERE newer.feedback_id=f.id AND newer.revision>v.revision))`).get(feedbackId,revisionId,s.version,Number(currentOnly));
  if(!row||!sourceAvailable(db,s,row.source_json?JSON.parse(String(row.source_json)):null))throw absent();
  return {id:String(row.id),feedbackId:String(row.feedbackId),authorId:String(row.authorId),revision:Number(row.revision),text:String(row.text),recordVersionId:s.version};
}
function endpoint(deps:KnowledgeDeps){
  const settings=resolveModelSettings(deps.db,deps.config);
  let destination:string|null=null;
  if(settings.available){try{destination=new URL(settings.baseUrl).origin;}catch{/* manual remains available */}}
  return {settings,destination,model:destination?settings.reasonerModel:null};
}
function view(deps:KnowledgeDeps,s:FeedbackScope):FeedbackView{
  const db=deps.db,labels=access(db,s),canWrite=s.actor!==s.owner;
  const rows=db.prepare(`SELECT f.*,u.display_name AS authorName FROM meeting_feedback f JOIN users u ON u.id=f.author_id
    WHERE f.record_version_id=? AND (f.status='confirmed' OR (f.author_id=? AND f.status IN ('pending','rejected'))) ORDER BY f.started_at DESC,f.id`).all(s.version,s.actor);
  const entries:MentorFeedback[]=[];
  for(const r of rows){
    const source=r.source_json?JSON.parse(String(r.source_json)) as FeedbackSource:null;
    if(!sourceAvailable(db,s,source))continue;
    const candidate=r.candidate as string|null;
    let offset=r.candidate_offset===null?null:Number(r.candidate_offset);
    // v48 recorded the line but not the selected occurrence within a repeated quote.
    if(offset===null&&source&&candidate){
      const first=source.text.indexOf(candidate);
      if(first>=0&&source.text.indexOf(candidate,first+1)===-1)offset=source.offset+first;
    }
    entries.push({id:String(r.id),authorId:String(r.author_id),authorName:String(r.authorName),sourceType:r.source_type as MentorFeedback['sourceType'],
      status:r.status as MentorFeedback['status'],source:r.author_id===s.actor?source:source?{...source,text:'',key:''}:null,
      candidate:r.author_id===s.actor?r.candidate as string|null:null,
      candidateOffset:r.author_id===s.actor?offset:null,rejection:r.author_id===s.actor?r.rejection as string|null:null,versions:versions(db,String(r.id))});
  }
  const {model,destination}=endpoint(deps);
  return {entries,canWrite,speaker:labels[0]!,sources:canWrite?materialLines(db,s.occ,s.owner,s.actor,labels):[],model:canWrite?model:null,destination:canWrite?destination:null};
}
export function feedbackView(deps:KnowledgeDeps,s:FeedbackScope){return withWriteTransaction(deps.db,()=>view(deps,s));}
function append(db:Db,id:string,revision:number,actor:string,text:string,reason:string){
  db.prepare('INSERT INTO meeting_feedback_versions VALUES(?,?,?,?,?,?,?)').run(randomUUID(),id,revision,text,reason,actor,new Date().toISOString());
}
export function decideFeedback(deps:KnowledgeDeps,s:FeedbackScope,input:Input){
  const db=deps.db;
  return withWriteTransaction(db,()=>{
    access(db,s,true);
    if(input.action==='manual'){
      const text=bounded(input.text,2000,'反馈'),key=bounded(input.requestId,100,'请求标识');
      const requestKey='manual:'+key;
      const old=db.prepare('SELECT request_hash FROM meeting_feedback WHERE record_version_id=? AND author_id=? AND source_key=?').get(s.version,s.actor,requestKey);
      if(old){if(old.request_hash!==hash(text))throw conflict('请求标识已用于其他内容。');return view(deps,s);}
      const id=randomUUID();
      db.prepare("INSERT INTO meeting_feedback(id,record_version_id,author_id,source_type,source_key,status,request_hash,started_at,decided_at) VALUES(?,?,?,'manual',?,'confirmed',?,?,?)")
        .run(id,s.version,s.actor,requestKey,hash(text),Date.now(),new Date().toISOString());
      append(db,id,1,s.actor,text,'导师手动录入');
    }else{
      const id=bounded(input.feedbackId,100,'反馈编号');
      const r=db.prepare('SELECT * FROM meeting_feedback WHERE id=? AND record_version_id=? AND author_id=?').get(id,s.version,s.actor);
      if(!r||!sourceAvailable(db,s,r.source_json?JSON.parse(String(r.source_json)):null))throw absent();
      const revision=Number(db.prepare('SELECT coalesce(max(revision),0) AS n FROM meeting_feedback_versions WHERE feedback_id=?').get(id)?.n);
      if(input.revision!==revision)throw conflict('反馈已变化，请重新加载。');
      if(input.action==='reject'&&r.status==='pending'){
        db.prepare("UPDATE meeting_feedback SET status='rejected',rejection=?,decided_at=? WHERE id=?").run(bounded(input.reason,500,'驳回原因'),new Date().toISOString(),id);
      }else if((input.action==='confirm'&&r.status==='pending')||(input.action==='amend'&&r.status==='confirmed')){
        const text=bounded(input.text,2000,'反馈');
        const reason=input.action==='amend'?bounded(input.reason,500,'修订原因'):'导师核对候选';
        append(db,id,revision+1,s.actor,text,reason);
        db.prepare("UPDATE meeting_feedback SET status='confirmed',decided_at=? WHERE id=?").run(new Date().toISOString(),id);
      }else throw conflict('当前反馈状态不接受此操作。');
    }
    return view(deps,s);
  });
}
function selected(db:Db,s:FeedbackScope,input:Input,labels:string[]){
  if(typeof input.materialKey==='string'&&!input.transcript){
    const found=materialLines(db,s.occ,s.owner,s.actor,labels).find(l=>l.key===input.materialKey);
    if(!found)throw absent();return found;
  }
  const raw=bounded(input.transcript,1300,'带本人姓名的单行转写');
  if(raw.includes('\n'))throw new AppError('invalid_argument','每次仅核对一条带本人标签的发言。');
  const [source]=labeledLines(raw,labels,{kind:'transcript',materialId:null,title:'导师核对的转写',page:null,section:[],block:0});
  if(!source)throw new AppError('invalid_argument','说话人未明确标为本人，请保留真实标签或使用手动录入。');
  return source;
}
export async function extractFeedback(deps:KnowledgeDeps,s:FeedbackScope,input:Input){
  const db=deps.db,run=randomUUID();
  function check(){
    const labels=access(db,s,true);
    if(input.speakerConfirmed!==true||input.consent!==true)throw new AppError('permission_denied','请确认本人发言及本次发送授权。');
    const {settings,destination,model}=endpoint(deps);
    requireModelSettings(db,deps.config);
    if(!destination||input.destination!==destination||input.model!==model)throw conflict('模型目标已变化，请重新核对。');
    return {source:selected(db,s,input,labels),settings};
  }
  const reserve=withWriteTransaction(db,()=>{
    const state=check(),key=state.source.key;
    const old=db.prepare('SELECT id,status,started_at FROM meeting_feedback WHERE record_version_id=? AND author_id=? AND source_key=?').get(s.version,s.actor,key);
    if(old&&['pending','rejected','confirmed'].includes(String(old.status)))return {...state,id:null};
    if(old?.status==='extracting'&&Number(old.started_at)>Date.now()-90000)throw conflict('正在提取该发言。');
    const id=old?String(old.id):randomUUID();
    if(old)db.prepare("UPDATE meeting_feedback SET status='extracting',lease=?,started_at=? WHERE id=?").run(run,Date.now(),id);
    else db.prepare("INSERT INTO meeting_feedback(id,record_version_id,author_id,source_type,source_key,source_json,status,request_hash,lease,started_at) VALUES(?,?,?,?,?,?,'extracting',?,?,?)")
      .run(id,s.version,s.actor,state.source.kind,key,JSON.stringify(state.source),key,run,Date.now());
    return {...state,id};
  });
  if(!reserve.id)return feedbackView(deps,s);
  function checkLease(){
    const next=check();
    if(next.settings.baseUrl!==reserve.settings.baseUrl||next.source.key!==reserve.source.key||!db.prepare("SELECT 1 FROM meeting_feedback WHERE id=? AND lease=? AND status='extracting'").get(reserve.id!,run))throw conflict('来源或本次授权已失效。');
  }
  try{
    const quote=await selectFeedback(deps,reserve.settings,s.actor,run,reserve.source.text,()=>withWriteTransaction(db,checkLease));
    return withWriteTransaction(db,()=>{
      checkLease();
      db.prepare("UPDATE meeting_feedback SET status='pending',candidate=?,candidate_offset=?,lease=NULL WHERE id=?").run(quote.text,reserve.source.offset+quote.offset,reserve.id!);
      return view(deps,s);
    });
  }catch(err){
    db.prepare("UPDATE meeting_feedback SET status='failed',lease=NULL WHERE id=? AND lease=?").run(reserve.id,run);
    throw err;
  }
}
