import {createHash} from 'node:crypto';
import type {Client} from 'pg';
import type {SourceRefV2} from '@knowpilot/shared';
import {PLATFORM_UPGRADES} from '../../../apps/server/src/db/platform-upgrades.ts';

/** Start the fixture at the real last schema which could contain published Wiki/FAQ. */
export async function seedLegacyCitations(schema:Client,workspaceId:string,ownerId:string){
  for(const migration of PLATFORM_UPGRADES.filter(m=>m.version<27)){
    const checksum=createHash('sha256').update(migration.sql.replace(/\s+/gu,' ').trim()).digest('hex');
    await schema.query(migration.sql);
    await schema.query('INSERT INTO platform_schema_migrations(version,checksum) VALUES($1,$2)',[migration.version,checksum]);
  }
  const wiki=['第一段记录。','第二段记录。'],faq='历史发布的准确答案。';
  const originals:{source:SourceRefV2;body:string}[]=[];
  for(const kind of ['wiki','faq'] as const){
    const id='retired-'+kind,body=kind==='wiki'?wiki.join('\n\n'):faq,hash=createHash('sha256').update(body).digest('hex');
    await schema.query(`INSERT INTO platform_sources(id,workspace_id,kind,owner_id,visibility,state,title) VALUES($1,$2,$3,$4,'private','published',$1)`,[id,workspaceId,kind,ownerId]);
    await schema.query('INSERT INTO source_versions(source_id,revision,content_hash,body,author_id,metadata) VALUES($1,1,$2,$3,$4,$5::jsonb)',[id,hash,body,ownerId,JSON.stringify(kind==='wiki'?{}:{question:'历史问题？',answer:faq})]);
    const ref=kind==='wiki'?{kind,locator:{sectionId:'chapter'}}:{kind,locator:{answerPartId:'answer'}};
    const parts=kind==='wiki'?wiki:['历史问题？','曾登记的相似问？',faq];
    for(const [i,text] of parts.entries())await schema.query('INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind) VALUES($1,$2,1,$3,$4,$5::jsonb,$6)',[id+i,id,i,text,JSON.stringify(ref.locator),kind==='wiki'?'wiki_section':['faq_question','faq_alias','faq_answer'][i]]);
    originals.push({source:{sourceId:id,workspaceId,revision:'1',contentHash:hash,...ref},body});
  }
  return originals;
}
