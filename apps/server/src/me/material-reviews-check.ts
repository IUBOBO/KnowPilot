import assert from 'node:assert/strict';
import type {Client} from 'pg';
import type {HomeOverviewResponse,SourceObjection} from '@knowpilot/shared';

type Request=(path:string,user?:string,workspace?:string,method?:string,body?:unknown)=>Response|Promise<Response>;

export async function checkMaterialReviews(sql:Client, request:Request, owner:string, reader:string, otherWorkspace:string) {
  const workspace='check-lab', id='review-source', path='/api/v2/sources/'+id+'/objections';
  const queue=async(actor:string,ws=workspace)=>{
    const res=await request('/api/v1/me/overview?view=home',actor,ws);
    assert.equal(res.status,200);
    return (await res.json() as HomeOverviewResponse).reviewQueue;
  };
  await sql.query(`WITH s AS (
    INSERT INTO platform_sources(id,workspace_id,owner_id,title,kind,state,visibility)
    VALUES($1,$2,$3,'合成方法原文','document','published','workspace') RETURNING *)
    INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
    SELECT id,1,repeat('b',64),'合成正文',owner_id FROM s`,[id,workspace,owner]);
  await sql.query(`INSERT INTO knowledge_entries(id,workspace_id,kind,status,content,source_type,observed_at,group_id,created_by)
    VALUES ('review-draft',$1,'fact','proposed','待确认的合成草案','manual',now(),'one',$2),
           ('review-clash',$1,'fact','conflicted','待裁决的合成内容','manual',now(),'two',$3)`,[workspace,reader,owner]);
  await sql.query(`INSERT INTO documents(id,workspace_id,uploaded_by,title,material,content_hash,status,created_at)
    VALUES('review-upload',$1,$2,'上传待确认','paper','review-upload','uploaded',now())`,[workspace,reader]);
  await sql.query(`INSERT INTO document_parse_requests(id,workspace_id,owner_id,document_id,request_key,request_hash,options,progress)
    VALUES ('review-old',$1,$2,'review-upload','old','old','{}','{"state":"preview_ready"}'),
           ('review-new',$1,$2,'review-upload','new','new','{}','{"state":"needs_review"}')`,[workspace,reader]);
  await sql.query("INSERT INTO document_ingest_jobs(document_id,workspace_id,status,queued_at,updated_at,rag_request_id) VALUES('review-upload',$1,'COMPLETED',now(),now(),'review-new')",[workspace]);
  const body={revision:1,reason:'请核对第三步所用条件。',requestId:'review-request'};
  const post=(user:string,value:unknown=body)=>request(path,user,workspace,'POST',value);
  assert.equal((await post(owner)).status,400);
  assert.equal((await post(reader,{...body,revision:2})).status,409);
  const response=await post(reader);
  assert.equal(response.status,201);
  const {item}=await response.json() as {item:SourceObjection};
  assert.equal(item.reporterName,reader);
  assert.equal((await (await post(reader)).json() as {item:SourceObjection}).item.id,item.id);
  assert.equal((await post(reader,{...body,reason:'不同质疑'})).status,409);
  const ownItems=await queue(owner),others=await queue(reader);
  assert.ok(ownItems.some(e=>e.id===item.id && e.kind==='objection' && e.description===body.reason));
  assert.ok(ownItems.some(e=>e.id==='review-clash' && e.kind==='conflict'));
  assert.ok(!ownItems.some(e=>e.id==='review-draft'||e.id==='review-new'));
  assert.ok(others.some(e=>e.id==='review-draft' && e.kind==='draft'));
  assert.ok(others.some(e=>e.id==='review-new' && e.kind==='parse'));
  assert.ok(!others.some(e=>[item.id,'review-clash','review-old'].includes(e.id)));
  assert.equal((await request('/api/v1/me/overview?view=home',owner,otherWorkspace)).status,404);
  assert.equal((await request(path,owner,otherWorkspace)).status,404);
  await sql.query("UPDATE platform_sources SET visibility='private' WHERE id=$1",[id]);
  assert.equal((await request(path,reader)).status,404);
  assert.equal((await post(reader)).status,404);
  const resolve=(user:string,text:string)=>request(path+'/'+item.id+'/resolve',user,workspace,'POST',{response:text});
  assert.equal((await resolve(reader,'自行解决')).status,404);
  assert.equal((await resolve(owner,'已核对原文')).status,200);
  assert.equal((await resolve(owner,'已核对原文')).status,200);
  assert.equal((await resolve(owner,'覆盖之前的决定')).status,409);
  assert.ok(!(await queue(owner)).some(e=>e.id===item.id));
  await sql.query("UPDATE platform_sources SET visibility='workspace' WHERE id=$1",[id]);
  const replay=await (await post(reader)).json() as {item:SourceObjection};
  assert.equal(replay.item.id,item.id);
  assert.equal(replay.item.response,'已核对原文');
  const concurrent = await post(reader,{...body,reason:'需要再次核对日期。',requestId:'concurrent-review'});
  assert.equal(concurrent.status,201);
  const second=(await concurrent.json() as {item:SourceObjection}).item;
  const resolveSecond=(value:string)=>request(path+'/'+second.id+'/resolve',owner,workspace,'POST',{response:value});
  const attempts=await Promise.all([resolveSecond('以新日期为准'),resolveSecond('原日期无误')]);
  assert.deepEqual(attempts.map(res=>res.status).sort(),[200,409]);
  const winner=(await attempts.find(res=>res.status===200)!.json() as {item:SourceObjection}).item;
  const persisted=(await (await request(path,reader)).json() as {items:SourceObjection[]}).items.find(entry=>entry.id===second.id);
  assert.equal(persisted?.response,winner.response);
  await sql.query("UPDATE knowledge_entries SET status='deleted' WHERE id IN ('review-clash','review-draft')");
  await sql.query("UPDATE document_parse_requests SET cancel_requested=true WHERE id='review-new'");
  assert.ok(!(await queue(reader)).some(e=>e.id==='review-draft'||e.id==='review-new'));
  console.log('PASS: source objections, version and request replay, role/owner/workspace isolation, revocation, actionable material review queues.');
}
