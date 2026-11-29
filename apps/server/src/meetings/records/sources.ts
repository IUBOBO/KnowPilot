import { createHash } from 'node:crypto';
import { AppError, type RecordAnchor } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';

export type RecordSource=Omit<RecordAnchor,'offset'|'excerpt'> & { key:string; text:string };
export interface ConfirmedSource { id:string; revision:number; title:string; text:string }
export type ConfirmedHistoryReader=(db:Db,groupId:string,owner:string,before:string)=>ConfirmedSource[];
// The versioned confirmation workflow supplies this reader when confirmed records exist.
const noHistory:ConfirmedHistoryReader=()=>[];
export function collectSources(db:Db,occ:string,owner:string,history:ConfirmedHistoryReader=noHistory) {
  const row=db.prepare(`SELECT sub.body,sub.revision,g.group_id,o.starts_at,s.title,m.active,o.submission_open
    FROM meeting_submissions sub JOIN meeting_occurrences o ON o.id=sub.occurrence_id
    JOIN meeting_series s ON s.id=o.series_id JOIN meeting_series_scopes g ON g.id=s.id
    JOIN meeting_participants p ON p.occurrence_id=o.id AND p.user_id=sub.owner_id
    JOIN meeting_memberships m ON m.group_id=g.group_id AND m.user_id=p.user_id
    JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=p.user_id AND a.viewer_id=p.user_id
    WHERE o.id=? AND sub.owner_id=? AND a.relationship='owner' AND p.included=1 AND o.status='held' AND sub.state='submitted'`).get(occ,owner);
  if(!row)throw new AppError('not_found','没有可整理的本人已提交材料。');
  const files=db.prepare(`SELECT id,name,status,sha256,blocks_json FROM meeting_materials
    WHERE occurrence_id=? AND owner_id=? AND status<>'withdrawn' ORDER BY id`).all(occ,owner);
  const past=history(db,String(row.group_id),owner,String(row.starts_at));
  const fingerprint=createHash('sha256').update(JSON.stringify(['record-v1',occ,owner,row.revision,row.body]));
  const sources:RecordSource[]=[];
  let chars=0,truncated=false;
  function add(input:Omit<RecordSource,'key'>) {
    if(!input.text.trim())return;
    const budget=Math.min(2000,16000-chars);
    if(budget<=0||sources.length>=64){truncated=true;return;}
    const text=input.text.slice(0,budget);
    if(text.length<input.text.length)truncated=true;
    sources.push({...input,text,key:'S'+(sources.length+1)});chars+=text.length;
  }
  String(row.body).split(/\r?\n/).forEach((text,block)=>add({kind:'submission',sourceId:occ,title:String(row.title),page:null,section:[],block,text}));
  for(const file of files){
    fingerprint.update(JSON.stringify([file.id,file.status,file.sha256,file.blocks_json]));
    if(file.status!=='ready'||typeof file.blocks_json!=='string')continue;
    for(const b of JSON.parse(file.blocks_json) as {index:number;text:string;page:number|null;sectionPath:string[]}[]){
      add({kind:'material',sourceId:String(file.id),title:String(file.name),block:b.index,page:b.page??null,section:b.sectionPath??[],text:b.text});
    }
  }
  for(const item of past){fingerprint.update(JSON.stringify(item));add({kind:'history',sourceId:item.id,title:item.title,page:null,section:[],block:0,text:item.text});}
  return {sources,canEdit:row.active===1&&row.submission_open===1,version:fingerprint.digest('hex'),truncated,pendingMaterials:files.some(f=>f.status==='queued'||f.status==='processing')};
}
