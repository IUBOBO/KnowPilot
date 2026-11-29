import { randomUUID } from 'node:crypto';
import { AppError,RECORD_FIELDS,type MeetingRecordDraft,type RecordDraftView,type RecordItem } from '@knowpilot/shared';
import type { KnowledgeDeps } from '../../knowledge/generate.ts';
import { withWriteTransaction,type Db } from '../../db/index.ts';
import { requireModelSettings,resolveModelSettings } from '../../agent/model-config.ts';
import { extractRecord } from '../../agent/meeting/record-extractor.ts';
import { assertSubmissionOpen } from '../instances.ts';
import { collectSources } from './sources.ts';

type Input=Record<string,unknown>;
const conflict=(msg:string)=>new AppError('invalid_argument',msg,{httpStatus:409});
export function readCurrentDraft(db:Db,occ:string,owner:string,version:string):MeetingRecordDraft|null {
  const row=db.prepare('SELECT * FROM meeting_record_drafts WHERE occurrence_id=? AND owner_id=? AND source_version=?').get(occ,owner,version);
  return row ? {occurrenceId:occ,ownerId:owner,sourceVersion:version,revision:Number(row.revision),origin:row.origin as MeetingRecordDraft['origin'],
    items:JSON.parse(String(row.items_json)) as RecordItem[],updatedAt:String(row.updated_at)} : null;
}
function snapshot(deps:KnowledgeDeps,occ:string,owner:string) {
  const source=collectSources(deps.db,occ,owner);
  const settings=resolveModelSettings(deps.db,deps.config);
  const model=settings.available?settings.reasonerModel:null;
  let destination:string|null=null;
  if(model){try{destination=new URL(settings.baseUrl).origin;}catch{/* manual entry is still available */}}
  const draft=readCurrentDraft(deps.db,occ,owner,source.version);
  const view:RecordDraftView={sourceVersion:source.version,draft,model,destination,sourceCount:source.sources.length,canEdit:source.canEdit,truncated:source.truncated,pendingMaterials:source.pendingMaterials};
  return {source,view,settings};
}
export function draftView(deps:KnowledgeDeps,occ:string,owner:string){
  return withWriteTransaction(deps.db,()=>snapshot(deps,occ,owner).view);
}
function editable(deps:KnowledgeDeps,occ:string,owner:string,input:Input){
  assertSubmissionOpen(deps.db,occ,owner);
  const state=snapshot(deps,occ,owner);
  if(input.sourceVersion!==state.source.version||input.revision!==(state.view.draft?.revision??0))throw conflict('材料或草稿已更新，请重新读取后再操作。');
  return state;
}
function persist(db:Db,occ:string,owner:string,version:string,origin:MeetingRecordDraft['origin'],items:RecordItem[]){
  db.prepare(`INSERT INTO meeting_record_drafts(occurrence_id,owner_id,source_version,revision,origin,items_json,updated_at)
    VALUES(?,?,?,1,?,?,?) ON CONFLICT(occurrence_id,owner_id) DO UPDATE SET source_version=excluded.source_version,
    revision=meeting_record_drafts.revision+1,origin=excluded.origin,items_json=excluded.items_json,updated_at=excluded.updated_at`)
    .run(occ,owner,version,origin,JSON.stringify(items),new Date().toISOString());
}
export function saveManual(deps:KnowledgeDeps,occ:string,owner:string,input:Input){
  return withWriteTransaction(deps.db,()=>{
    const {view}=editable(deps,occ,owner,input);
    if(!Array.isArray(input.items)||input.items.length>40)throw new AppError('invalid_argument','草稿最多包含 40 条。');
    const items:RecordItem[]=input.items.map((p:unknown)=>{
      if(!p||typeof p!=='object'||!('field' in p)||!RECORD_FIELDS.some(f=>f===p.field)||!('text' in p)||typeof p.text!=='string'||!p.text.trim()||p.text.length>800)
        throw new AppError('invalid_argument','每一条内容需选择类别并填写 1–800 字。');
      const field=p.field as RecordItem['field'],text=p.text.trim();
      const old='originalIndex' in p&&typeof p.originalIndex==='number'?view.draft?.items[p.originalIndex]:null;
      return old&&old.field===field&&old.text===text?old:{field,text,review:'需核实',anchor:null};
    });
    persist(deps.db,occ,owner,view.sourceVersion,'manual',items);
    return snapshot(deps,occ,owner).view;
  });
}
export async function generateRecord(deps:KnowledgeDeps,occ:string,owner:string,input:Input){
  const {db}=deps,run=randomUUID(),stats={rounds:0,tools:0};
  const check=()=>{
    const state=editable(deps,occ,owner,input);
    if(input.consent!==true)throw new AppError('permission_denied','请先确认本次材料发送范围。');
    requireModelSettings(db,deps.config);
    if(!state.view.destination||input.model!==state.view.model||input.destination!==state.view.destination)throw conflict('模型配置已更改，请重新确认发送目标。');
    if(!state.source.sources.length||state.source.pendingMaterials)throw conflict('材料尚未就绪，可手动填写或待解析结束后重试。');
    return state;
  };
  const state=withWriteTransaction(db,()=>{
    const state=check();
    if(state.view.draft?.origin==='agent')return state;
    if(state.view.draft)throw conflict('已有人工编辑的草稿，请继续手动编辑。');
    db.prepare("UPDATE meeting_record_runs SET outcome='abandoned',ended_at=? WHERE occurrence_id=? AND owner_id=? AND outcome='running' AND started_at<?").run(Date.now(),occ,owner,Date.now()-120000);
    if(db.prepare("SELECT 1 FROM meeting_record_runs WHERE occurrence_id=? AND owner_id=? AND outcome='running'").get(occ,owner))throw conflict('正在整理，请稍后刷新。');
    db.prepare("INSERT INTO meeting_record_runs(id,occurrence_id,owner_id,source_version,outcome,started_at) VALUES(?,?,?,?,'running',?)").run(run,occ,owner,state.source.version,Date.now());
    return state;
  });
  if(state.view.draft)return state.view;
  function revalidate(){
    const fresh=check();
    if(fresh.settings.baseUrl!==state.settings.baseUrl||!db.prepare("SELECT 1 FROM meeting_record_runs WHERE id=? AND outcome='running'").get(run))throw conflict('本次整理授权已失效。');
  }
  const end=(outcome:string)=>db.prepare('UPDATE meeting_record_runs SET outcome=?,ended_at=?,rounds=?,tools=? WHERE id=?').run(outcome,Date.now(),stats.rounds,stats.tools,run);
  try {
    const items=await extractRecord(deps,{runId:run,actor:owner,sources:state.source.sources,settings:state.settings,stats,revalidate});
    return withWriteTransaction(db,()=>{
      revalidate();persist(db,occ,owner,state.source.version,'agent',items);end('completed');
      return snapshot(deps,occ,owner).view;
    });
  }catch(err){end('failed');throw err;}
}
