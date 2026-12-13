import assert from 'node:assert/strict';
import type {Client} from 'pg';
import type {KnowledgeSourcePage} from '@knowpilot/shared';

type Request=(path:string,who:string,workspace?:string,method?:string,body?:unknown)=>Response|Promise<Response>;

export async function checkLibraryPermissions(schema:Client,request:Request,workspace:string,otherWorkspace:string,
  student:string,mentor:string,admin:string){
  const prefix='dev5-library-';
  const fixtures=[
    ['student',student,workspace,'private'],['mentor',mentor,workspace,'private'],['admin',admin,workspace,'private'],
    ['shared',mentor,workspace,'workspace'],['delegated',student,workspace,'private'],['remote',admin,otherWorkspace,'private'],
  ] as const;
  for(const [suffix,owner,lab,visibility] of fixtures){
    const id=prefix+suffix;
    await schema.query(`INSERT INTO documents(id,workspace_id,material,title,content_hash,uploaded_by,status,created_at)
      VALUES($1,$2,'paper',$1,$1,$3,'ready','2026-12-01')`,[id,lab,owner]);
    await schema.query(`WITH added AS (
      INSERT INTO platform_sources(id,workspace_id,kind,owner_id,title,visibility,state)
      VALUES($1,$2,'document',$3,$1,$4,'published') RETURNING id,owner_id)
      INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
      SELECT id,1,repeat('a',64),'合成权限样本',owner_id FROM added`,[id,lab,owner,visibility]);
  }
  await schema.query(`INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id,grantee_user_id)
    VALUES('dev5-mentor',$1,$2,$1,$3),('dev5-remote',$4,$5,$1,NULL)`,[workspace,prefix+'delegated',mentor,otherWorkspace,prefix+'remote']);

  const shared=prefix+'shared';
  await schema.query(`WITH ready AS (
    INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,status,point_count)
    VALUES('dev5-ready',$1,$2,1,'dev5-indexed','upsert','completed',1) RETURNING generation
  ), rebuilding AS (
    INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,status)
    VALUES('dev5-rebuild',$1,$2,1,'dev5-pending','upsert','queued') RETURNING generation
  ) UPDATE platform_sources SET active_generation=(SELECT generation FROM ready),
    pending_generation=(SELECT generation FROM rebuilding),pending_revision=1 WHERE id=$2`,[workspace,shared]);

  for(const [actor,own,visible] of [
    [student,'student',['student','shared','delegated','remote']],
    [mentor,'mentor',['mentor','shared','delegated','remote']],
    [admin,'admin',['admin','shared','remote']],
  ] as const){
    const response=await request('/api/v2/sources?page=1&q='+prefix,actor,workspace);
    assert.equal(response.status,200);
    const page=await response.json() as KnowledgeSourcePage;
    assert.deepEqual(new Set(page.sources.map(s=>s.id)),new Set(visible.map(v=>prefix+v)));
    for(const s of page.sources){
      assert.equal(s.canEdit,s.id!==prefix+'remote'&&(s.id!==shared||actor!==student));
      assert.equal(s.hasSearchIndex,s.id===shared);
      if(s.id===shared&&s.canEdit)assert.equal(s.indexState,'pending');
      assert.equal(s.canDelete,actor===admin&&s.id!==prefix+'remote');
    }
    assert.equal((await request('/api/v2/sources/'+prefix+own,actor,workspace)).status,200);
    const remove=(suffix:string)=>request('/api/v1/documents/'+prefix+suffix,actor,workspace,'DELETE');
    assert.equal((await remove('remote')).status,actor===admin?404:403);
    if(actor!==admin)assert.equal((await remove(own)).status,403);
  }
  assert.equal((await request('/api/v2/sources/'+prefix+'student/grants',admin,workspace)).status,404);
  assert.equal((await request('/api/v2/sources/'+prefix+'student/withdraw',mentor,workspace,'POST',{expectedRevision:1})).status,404);
  assert.equal((await request('/api/v1/documents/'+prefix+'student',admin,workspace,'DELETE')).status,404);
  assert.equal((await request('/api/v1/documents/'+prefix+'remote/reindex',admin,workspace,'POST')).status,404);
  await schema.query(`INSERT INTO document_parse_requests(id,workspace_id,owner_id,document_id,request_key,request_hash,options)
    VALUES('dev5-parse',$1,$2,$3,'dev5-parse','fixture','{}')`,[workspace,student,shared]);
  await schema.query(`INSERT INTO document_ingest_jobs(workspace_id,document_id,status,queued_at,updated_at,rag_request_id)
    VALUES($1,$2,'COMPLETED','2026-12-01','2026-12-01','dev5-parse')`,[workspace,shared]);
  const removed=await request('/api/v1/documents/'+prefix+'shared',admin,workspace,'DELETE');
  assert.equal(removed.status,200,await removed.clone().text());
  assert.equal((await removed.json() as {status:string}).status,'deleted');
  assert.equal((await schema.query('SELECT id FROM documents WHERE id=$1',[shared])).rowCount,0);
  assert.equal((await schema.query('SELECT id FROM document_parse_requests WHERE document_id=$1',[shared])).rowCount,0);
  assert.equal((await schema.query('SELECT id FROM documents WHERE id=$1',[prefix+'remote'])).rowCount,1);
  assert.equal((await request('/api/v2/sources/'+prefix+'shared',student,workspace)).status,404);
  console.log('PASS: three-role library visibility, review and cross-workspace grants, edit scope and synthetic document deletion.');
}
