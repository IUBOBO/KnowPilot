import assert from 'node:assert/strict';
import type {Client} from 'pg';
import {Value} from 'typebox/value';
import {KnowledgeSourcePageSchema, ListKnowledgeSourcesResponseSchema, type KnowledgeSourcePage} from '@knowpilot/shared';

/** Call from the isolated migration fixture with two independent workspace sessions. */
export async function checkKnowledgeSourcePages(
  owner:Client, workspace:string, otherWorkspace:string, ownerId:string,
  request:(path:string,asPeer?:boolean)=>Response|Promise<Response>
) {
  const title = '分页回归 AbC%_';
  await owner.query(`INSERT INTO knowledge_directories(id,workspace_id,owner_id,name,visibility)
    VALUES('page-folder',$1,$2,'分页目录','workspace')`,[workspace,ownerId]);
  await owner.query(`WITH sources AS (INSERT INTO platform_sources(id,workspace_id,kind,owner_id,title,visibility,state,directory_id,updated_at)
    SELECT id,wid,kind,$3,CASE WHEN id='page-8' THEN '分页回归 AbCX8' ELSE $4||suffix END,visibility,state,folder,'2026-01-01'::timestamptz FROM (VALUES
      ('page-1',$1::text,'document','1','workspace','published','page-folder'),
      ('page-2',$1,'wiki','2','workspace','published','page-folder'),
      ('page-3',$1,'document','3','workspace','published',NULL),
      ('page-4',$1,'faq','4','private','draft',NULL),
      ('page-5',$1,'record','5','workspace','published',NULL),
      ('page-6',$2,'document','6','workspace','published',NULL),
      ('page-7',$1,'wiki','7','private','deleted',NULL),
      ('page-8',$1,'wiki','8','workspace','published',NULL)
    ) AS fixtures(id,wid,kind,suffix,visibility,state,folder) RETURNING id,current_revision,owner_id)
    INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
    SELECT id,current_revision,repeat('b',64),'合成正文',owner_id FROM sources`,[workspace,otherWorkspace,ownerId,title]);
  const read = (params:Record<string,string>,asPeer=false) =>
    request('/api/v2/sources?'+new URLSearchParams({q:'分页回归 aBc%_',...params}),asPeer);
  async function page(params:Record<string,string>={},asPeer=false):Promise<KnowledgeSourcePage> {
    const response=await read({page:'1',limit:'2',...params},asPeer);
    assert.equal(response.status,200);
    const data:unknown=await response.json();
    assert.ok(Value.Check(KnowledgeSourcePageSchema,data));
    return data;
  }
  const first=await page();
  assert.deepEqual(first.counts,{all:5,document:2,wiki:1,faq:1,record:1});
  assert.equal(first.total,5);
  assert.deepEqual(first.sources.map(s=>s.id),['page-1','page-2']);
  assert.equal((await page({focus:'page-5'})).page,3);
  assert.equal((await page({page:'9007199254740991'})).page,3);
  const combination=await page({kind:'document',directory:'page-folder',visibility:'workspace',state:'published'});
  assert.deepEqual(combination.sources.map(s=>s.id),['page-1']);
  assert.deepEqual(combination.counts,{all:2,document:1,wiki:1,faq:0,record:0});
  assert.equal(combination.total,1);
  assert.deepEqual((await page({directory:'root',kind:'document'})).sources.map(s=>s.id),['page-3']);
  assert.equal((await page({visibility:'private'})).total,1);
  const peer=await page({focus:'page-4'},true);
  assert.equal(peer.counts.all,4);
  assert.equal(peer.page,1);
  const shared=await page({visibility:'private',page:'3'},true);
  assert.deepEqual([shared.page,shared.total,shared.counts.all,shared.sources.length],[1,0,0,0]);
  assert.equal((await page({q:'分页回归 AbCX_'})).total,0);
  await owner.query(`INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id)
    VALUES('page-grant',$1,'page-6',$2)`,[otherWorkspace,workspace]);
  assert.deepEqual((await page({focus:'page-6'},true)).sources.map(s=>s.id),['page-6']);
  await owner.query("UPDATE resource_grants SET revoked_at=now() WHERE id='page-grant'");
  assert.deepEqual(await page({focus:'page-6'},true),peer);
  const legacy=await (await read({limit:'2',offset:'20'})).json();
  assert.ok(Value.Check(ListKnowledgeSourcesResponseSchema,legacy));
  assert.equal(legacy.total,5);
  assert.deepEqual(legacy.sources,[]);
  for (const params of [{page:'-1'},{page:'1',offset:'5'},{page:'2',limit:'0'},{page:'1',visibility:'invalid'}] as Record<string,string>[]) {
    assert.equal((await read(params)).status,400);
  }
}
