import {createHash} from 'node:crypto';
import type {FeedbackSource} from '@knowpilot/shared';
import type {Db} from '../../db/index.ts';

export const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Only a complete line beginning with the mentor's exact account label can be selected.
// The mentor explicitly attests to the selected line before any model request.
export function labeledLines(text:string,labels:string[],meta:Pick<FeedbackSource,'kind'|'materialId'|'title'|'page'|'section'|'block'>){
  let start=0;
  const lines:FeedbackSource[]=[];
  for(const raw of text.split('\n')){
    const m=/^\s*([^:：\r\n]{1,100})[:：][ \t]*(\S[^\r\n]*?)[ \t]*\r?$/du.exec(raw);
    if(m&&labels.includes(m[1]!.trim())&&m[2]!.length<=1000){
      const utterance=m[2]!;
      const offset=start+m.indices![2]![0];
      const source={...meta,speaker:m[1]!.trim(),offset,text:utterance};
      lines.push({...source,key:hash(source)});
    }
    start+=raw.length+1;
  }
  return lines;
}
export async function materialLines(db:Db,occ:string,owner:string,actor:string,labels:string[]){
  const rows=(await db.prepare(`SELECT m.id,m.name,m.blocks_json FROM meeting_materials m
    JOIN meeting_material_originals f ON f.material_id=m.id JOIN meeting_submissions s ON s.occurrence_id=m.occurrence_id AND s.owner_id=m.owner_id
    JOIN meeting_occurrences o ON o.id=s.occurrence_id JOIN meeting_series_scopes g ON g.id=o.series_id
    JOIN meeting_participants p ON p.user_id=s.owner_id AND p.occurrence_id=o.id AND p.included=1
    JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=m.owner_id
    WHERE m.occurrence_id=? AND m.owner_id=? AND s.state='submitted' AND m.status='ready' AND a.viewer_id=?
    ORDER BY m.id`).all(occ,owner,actor));
  const result:FeedbackSource[]=[];
  for(const row of rows){
    const blocks=JSON.parse(String(row.blocks_json)) as {text:string;index:number;page:number|null;sectionPath:string[]}[];
    for(const b of blocks){
      result.push(...labeledLines(b.text,labels,{kind:'material',materialId:String(row.id),title:String(row.name),page:b.page,block:b.index,section:b.sectionPath}));
      if(result.length>=100)return result.slice(0,100);
    }
  }
  return result;
}
