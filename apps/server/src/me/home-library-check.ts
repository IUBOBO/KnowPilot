import assert from 'node:assert/strict';
import type { Client } from 'pg';
import type { HomeOverviewResponse } from '@knowpilot/shared';

/** Run in the disposable Postgres migration fixture with real workspace sessions. */
export async function checkHomeLibrary(
  owner: Client, workspace: string, ownerId: string, request: (asPeer: boolean) => Promise<Response> | Response,
) {
  async function read(asPeer = false) {
    const response = await request(asPeer);
    assert.equal(response.status, 200);
    const body = await response.json() as HomeOverviewResponse;
    assert.deepEqual(Object.keys(body).sort(), ['askRecords', 'library', 'pending', 'reviewQueue']);
    assert.ok(body.library);
    return body.library;
  }
  const own = await read(), peer = await read(true);
  // Newest date wins, even when the upload has no source version yet.
  await owner.query(`INSERT INTO documents(id, workspace_id, uploaded_by, title, material, content_hash, status, created_at)
    VALUES ('home-upload',$1,$2,'正在导入的资料','paper','home-upload-hash','uploaded','2099-01-03'),
           ('home-shared',$1,$2,'共享资料原件','paper','home-shared-hash','ready','2099-01-01')`, [workspace, ownerId]);
  await owner.query(`WITH sources AS (
    INSERT INTO platform_sources(id, workspace_id, owner_id, title, kind, state, visibility, updated_at, active_generation, pending_generation)
    VALUES ('home-shared',$1,$2,'共享资料','document','published','workspace','2099-01-01','home-live','home-replacement'),
           ('home-private',$1,$2,'私有草案','document','draft','private','2099-01-02',NULL,'home-failure')
    RETURNING id, current_revision, owner_id, updated_at)
    INSERT INTO source_versions(source_id, revision, content_hash, body, author_id, created_at)
    SELECT id, current_revision, repeat('a',64), '合成资料正文', owner_id, updated_at FROM sources`, [workspace, ownerId]);
  await owner.query(`INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,status,error_code,point_count,dense_count)
    VALUES ('home-live',$1,'home-shared',1,'home-live','upsert','completed',NULL,1,0),
           ('home-replacement',$1,'home-shared',1,'home-replacement','upsert','failed','index_failed',0,0),
           ('home-failure',$1,'home-private',1,'home-failure','upsert','failed','model_unavailable',0,0)`, [workspace]);

  // A later edit and a newer ledger record should not displace newly added material.
  await owner.query("UPDATE platform_sources SET updated_at='2099-02-01' WHERE id='home-shared'");
  await owner.query(`WITH record AS (
    INSERT INTO platform_sources(id,workspace_id,owner_id,title,kind,state,visibility,updated_at)
    VALUES ('home-record',$1,$2,'台账','record','published','workspace','2099-02-02')
    RETURNING id, current_revision, owner_id, updated_at)
    INSERT INTO source_versions(source_id,revision,content_hash,body,author_id,created_at)
    SELECT id,current_revision,repeat('a',64),'台账正文',owner_id,updated_at FROM record`,[workspace,ownerId]);
  const current = await read();
  assert.equal(current.total, own.total + 2);
  assert.deepEqual(current.recent.map(i => [i.id, i.target, i.status]), [
    ['home-upload','document','processing'], ['home-private','source','failed'], ['home-shared','source','ready'],
  ]);
  assert.match(current.recent[1]!.failureReason!, /模型/);
  assert.equal(current.recent[2]!.failureReason, null);
  const shared = await read(true);
  assert.equal(shared.total, peer.total + 1);
  assert.deepEqual(shared.recent[0], current.recent[2]);
  await owner.query(`INSERT INTO document_ingest_jobs(workspace_id,document_id,status,queued_at,updated_at,error)
    VALUES ($1,'home-upload','FAILED','2099-01-03','2099-01-03','文件已损坏')`, [workspace]);
  assert.deepEqual((await read()).recent[0], {...current.recent[0], status:'failed', failureReason:'文件已损坏'});
  await owner.query(`WITH staged AS (
    INSERT INTO platform_sources(id,workspace_id,owner_id,title,kind,updated_at)
    SELECT id,workspace_id,uploaded_by,title,'document','2099-01-03' FROM documents WHERE id='home-upload'
    RETURNING id, current_revision, owner_id)
    INSERT INTO source_versions(source_id,revision,content_hash,body,author_id)
    SELECT id,current_revision,repeat('b',64),'资料正文',owner_id FROM staged`);
  const staged = await read();
  assert.equal(staged.total, current.total + 1);
  assert.deepEqual(staged.recent.map(i => i.id), current.recent.map(i => i.id));
  assert.equal(staged.recent[0]!.target, 'source');
  await owner.query("UPDATE platform_sources SET visibility = 'private' WHERE id = 'home-shared'");
  assert.deepEqual(await read(true), peer);
}
