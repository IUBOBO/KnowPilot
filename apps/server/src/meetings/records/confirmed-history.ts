import type { RecordItem } from '@knowpilot/shared';
import type { Db } from '../../db/index.ts';
import type { ConfirmedHistoryReader } from './sources.ts';

type Version={id:string;occurrence_id:string;owner_id:string;group_id:string;items_json:string;revoked:number;included:number;state:string};
const versionQuery=`SELECT v.id,v.occurrence_id,v.owner_id,g.group_id,v.items_json,(rv.version_id IS NOT NULL) AS revoked,p.included,sub.state
  FROM meeting_record_versions v JOIN meeting_occurrences o ON o.id=v.occurrence_id JOIN meeting_series_scopes g ON g.id=o.series_id
  JOIN meeting_participants p ON p.occurrence_id=v.occurrence_id AND p.user_id=v.owner_id
  JOIN meeting_submissions sub ON sub.occurrence_id=v.occurrence_id AND sub.owner_id=v.owner_id
  LEFT JOIN meeting_record_revocations rv ON rv.version_id=v.id`;
export function projection(db:Db,owner:string,group:string){
  const cache=new Map<string,Awaited<ReturnType<typeof assess>>>();
  let visits=0;
  async function assess(id:string,seen:Set<string>):Promise<{items:(RecordItem&{unavailable:boolean})[];complete:boolean}>{
    const cached=cache.get(id);if(cached)return cached;
    if(seen.has(id)||seen.size>=32||++visits>512)return {items:[],complete:false};
    const v=(await db.prepare(versionQuery+' WHERE v.id=? AND v.owner_id=? AND g.group_id=?').get(id,owner,group)) as unknown as Version|undefined;
    if(!v||v.revoked||!v.included||v.state!=='submitted')return {items:[],complete:false};
    const chain=new Set(seen).add(id);
    const items=(await Promise.all((JSON.parse(v.items_json) as RecordItem[]).map(async item=>{
      const a=item.anchor;
      let available=true;
      if(a?.kind==='material')available=!!(await db.prepare("SELECT 1 FROM meeting_materials m JOIN meeting_material_originals f ON f.material_id=m.id WHERE m.id=? AND m.occurrence_id=? AND m.owner_id=? AND m.status='ready'").get(a.sourceId,v.occurrence_id,owner));
      if(a?.kind==='history')available=(await assess(a.sourceId,chain)).complete;
      return available?{...item,unavailable:false}:{field:item.field,text:'来源已撤回或不可访问',review:'需核实' as const,anchor:null,unavailable:true};
    })));
    const result={items,complete:items.every(i=>!i.unavailable)};cache.set(id,result);return result;
  }
  return async (id:string)=>(await assess(id,new Set()));
}
export const confirmedHistory:ConfirmedHistoryReader=async (db,group,owner,before)=>{
  const rows=(await db.prepare(`SELECT v.id,v.revision,s.title FROM meeting_record_versions v JOIN meeting_occurrences o ON o.id=v.occurrence_id
    JOIN meeting_series s ON s.id=o.series_id JOIN meeting_series_scopes g ON g.id=s.id
    JOIN meeting_subject_access a ON a.group_id=g.group_id AND a.student_id=v.owner_id AND a.viewer_id=v.owner_id
    WHERE g.group_id=? AND v.owner_id=? AND o.starts_at<? AND NOT EXISTS (SELECT 1 FROM meeting_record_revocations r WHERE r.version_id=v.id)
      AND v.revision=(SELECT MAX(x.revision) FROM meeting_record_versions x WHERE x.occurrence_id=v.occurrence_id AND x.owner_id=v.owner_id)
    ORDER BY o.starts_at DESC,v.id LIMIT 8`).all(group,owner,before));
  const view=projection(db,owner,group);
  return (await Promise.all(rows.map(async r=>{const result=await view(String(r.id));return !result.complete||!result.items.length?[]:[{id:String(r.id),revision:Number(r.revision),
    title:String(r.title)+' · 已确认第 '+r.revision+' 版',text:result.items.map(i=>i.text).join('\n')}];}))).flat();
};
