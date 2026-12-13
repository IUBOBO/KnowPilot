import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import type {Client} from 'pg';
import type {AuthUser} from '@knowpilot/shared';
import {asWorkspaceUser} from '../db/application.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import {listDocuments,searchDocumentTitles} from '../documents/repo.ts';
import {homeLibrary} from '../me/repo.ts';
import {authorizedSourceGroups} from '../retrieval/authorized-sources.ts';
import {listKnowledgeSources} from './source-list.ts';

// A historical DB may already contain different IDs for a renamed copy.
// The assertions use the application role, including the peer's RLS policy.
export async function checkDistinctFiles(db:PgDatabase,seed:Client,owner:AuthUser,peer:AuthUser,workspace:string) {
  const prefix='old-file-check-';
  const title='合成文件去重';
  const sum=(data:string)=>createHash('sha256').update(data).digest('hex');
  const ownerRead=<T>(f:()=>Promise<T>)=>asWorkspaceUser(db,owner,workspace,f);
  const before=await ownerRead(()=>homeLibrary(db,owner.id));
  const bindings=[
    ['a','原稿',owner.id,'workspace',sum('same-file'),'2020-01-01'],
    ['b','改名副本',owner.id,'workspace',sum('same-file'),'2020-01-02'],
    ['c','原稿',owner.id,'workspace',sum('different-file'),'2020-01-03'],
    ['d','私人版本',owner.id,'private',sum('same-file'),'2020-01-04'],
    ['e','其他上传者',peer.id,'workspace',sum('same-file'),'2020-01-05'],
  ];
  for(const [suffix,name,actor,visibility,raw,created] of bindings){
    const id=prefix+suffix;
    await seed.query(`WITH doc AS (
        INSERT INTO documents(id,workspace_id,uploaded_by,title,material,status,content_hash,created_at)
        VALUES($1,$2,$3,$4,'paper','ready',$5,$6::timestamptz)), src AS (
        INSERT INTO platform_sources(id,workspace_id,kind,owner_id,title,visibility,state,active_generation)
        VALUES($1,$2,'document',$3,$4,$7,'published',$1)), job AS (
        INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,status)
        VALUES($1,$2,$1,1,$1,'upsert','completed'))
        INSERT INTO source_versions(source_id,revision,content_hash,metadata,body,author_id)
        VALUES($1,1,$8,jsonb_build_object('originalHash',$5::text),'同样的解析正文',$3)`,
      [id,workspace,actor,title+name,raw,created,visibility,sum('identical parsed paragraphs')]);
  }
  const list=(q=title,focus?:string)=>listKnowledgeSources(db,{q,page:'1',limit:'100',...(focus?{focus}:{})});
  const scopeInput={version:2 as const,workspaceId:workspace,query:title,requestedStrategy:'keyword' as const,limit:5};
  const ids=bindings.map(([suffix])=>prefix+suffix);
  await ownerRead(async()=>{
    const docs=await list();assert.equal(docs.total,4);
    assert.ok(docs.sources.some(s=>s.id===ids[0]));assert.ok(!docs.sources.some(s=>s.id===ids[1]));
    const scoped=await authorizedSourceGroups(db,scopeInput,{authorizedSourceIds:ids});
    assert.deepEqual(scoped.sources.map(s=>s.source_id),[ids[0],ids[2],ids[3],ids[4]]);
    assert.deepEqual((await authorizedSourceGroups(db,scopeInput,{authorizedSourceIds:[ids[1]!]})).sources.map(s=>s.source_id),[ids[1]]);
    const candidates=await listDocuments(db,500,'fixture');
    assert.equal(candidates.filter(d=>ids.includes(d.id)).length,4);
    const titles=await searchDocumentTitles(db,title,50);
    assert.equal(titles.length,4);
    assert.deepEqual((await searchDocumentTitles(db,'改名副本',5)).map(d=>d.id),[ids[1]]);
    const after=await homeLibrary(db,owner.id);assert.equal(after.total,before.total+4);
    const focused=await list(title,ids[1]);assert.equal(focused.total,4);assert.ok(focused.sources.some(s=>s.id===ids[1]));
    assert.equal((await list('改名副本')).sources[0]?.id,ids[1]);
  });
  await asWorkspaceUser(db,peer,workspace,async()=>{
    const docs=await list();assert.equal(docs.total,3);assert.ok(!docs.sources.some(s=>s.id===ids[3]));
  });
  // Individual shares and diverging version histories must retain their own entries.
  await seed.query(`INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id,grantee_user_id)
    VALUES($1,$2,$3,$2,$4)`,[prefix+'grant',workspace,ids[1],peer.id]);
  await ownerRead(async()=>assert.equal((await list()).total,5));
  await seed.query('UPDATE resource_grants SET revoked_at=now() WHERE id=$1',[prefix+'grant']);
  await seed.query(`WITH updated AS (UPDATE platform_sources SET current_revision=2 WHERE id=$1 RETURNING id,owner_id)
    INSERT INTO source_versions(source_id,revision,content_hash,metadata,body,author_id)
      SELECT u.id,2,v.content_hash,v.metadata,v.body,u.owner_id FROM updated u JOIN source_versions v ON v.source_id=u.id AND v.revision=1`,[ids[1]]);
  await ownerRead(async()=>assert.equal((await list()).total,5));
}
