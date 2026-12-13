import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import type {Client} from 'pg';
import type {AuthUser,SourceRefV2} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {asWorkspaceUser} from '../db/application.ts';
import {stageSourceVersion} from '../indexing/sources.ts';
import {activateDocumentChunks} from '../documents/activate-chunks.ts';

type Request=(path:string,who?:string,workspace?:string,method?:string,body?:unknown)=>Response|Promise<Response>;

export async function checkSavedMethodAccess(db:PgDatabase,fixtures:Client,reader:AuthUser,author:AuthUser,workspace:string,request:Request){
 const id='personal-method-grant-source',quote='合成交接记录要求在周五签收。';
 const hash=createHash('sha256').update(quote).digest('hex');
 await fixtures.query(`WITH inserted AS (INSERT INTO platform_sources(id,workspace_id,owner_id,kind,state,title,visibility)
   VALUES($1,$2,$3,'document','published','合成审核附件','private') RETURNING id,owner_id)
   INSERT INTO source_versions(source_id,revision,content_hash,body,author_id) SELECT id,1,$4,$5,owner_id FROM inserted`,[id,workspace,author.id,hash,quote]);
 const parent='/api/v2/sources/'+id;
 const asReader=(path:string,body?:unknown)=>request(path,reader.id,workspace,body===undefined?'GET':'POST',body);
 const asAuthor=(path:string,body:unknown)=>request(path,author.id,workspace,'POST',body);
 assert.equal((await asReader(parent)).status,404);
 const share=await asAuthor(parent+'/review-request',{reviewerId:reader.id,expectedRevision:1,confirmed:true});
 assert.equal(share.status,200);
 const {grantId}=await share.json() as {grantId:string};
 const saved=await asReader(parent+'/methods',{title:'合成签收方法',steps:'核对签收日',quote,revision:1});
 assert.equal(saved.status,201);
 const {sourceId}=await saved.json() as {sourceId:string},method='/api/v2/sources/'+sourceId;
 const info=await asReader(method);
 assert.equal(info.status,200);
 const {source}=await info.json() as {source:{state:string;body:string;contentHash:string}};
 assert.equal(source.state,'draft');
 const ref:SourceRefV2={kind:'document',workspaceId:workspace,sourceId,revision:'1',contentHash:source.contentHash,locator:{chunkId:sourceId+'-0',page:null,sectionPath:['出处']}};
 const inspect=()=>[asReader(method),asReader(method+'?revision=1'),asReader('/api/v2/sources/read',{version:2,source:ref,history:true}),
   asReader('/api/v1/documents/'+sourceId+'/file'),asReader(method+'/original?revision=1')];
 for(const response of await Promise.all(inspect())){assert.equal(response.status,200);assert.ok((await response.text()).includes(quote));}
 // Simulate a completed index acknowledgment. The new revision is staged via the regular production writer.
 await fixtures.query("UPDATE platform_sources SET state='published',active_generation=pending_generation,pending_generation=NULL,pending_revision=NULL WHERE id=$1",[sourceId]);
 await asWorkspaceUser(db,reader,workspace,()=>db.postgres.transaction(()=>activateDocumentChunks(db,sourceId,1)));
 const next=await asWorkspaceUser(db,reader,workspace,()=>stageSourceVersion(db,{sourceId,kind:'document',expectedRevision:1,title:'合成签收方法',body:source.body,
   visibility:'private',metadata:{origin:'saved-method',originalHash:source.contentHash},modelKey:'synthetic',
   parts:[{id:'method-access-v2-part',body:quote,locator:{chunkId:'method-access-v2-part',page:null,sectionPath:[]},recordKind:'document_chunk'}]}));
 assert.equal(next.revision,2);
 const copied=await fixtures.query('SELECT dependency_id FROM source_dependencies WHERE source_id=$1 AND revision=2',[sourceId]);
 assert.deepEqual(copied.rows,[{dependency_id:id}]);
 await fixtures.query('UPDATE platform_sources SET current_revision=pending_revision,active_generation=pending_generation,pending_revision=NULL,pending_generation=NULL WHERE id=$1',[sourceId]);
 await asWorkspaceUser(db,reader,workspace,()=>db.postgres.transaction(()=>activateDocumentChunks(db,sourceId,next.revision)));
 const chunk='/api/v1/chunks/method-access-v2-part',oldChunk='/api/v1/chunks/'+sourceId+'-0';
 for(const path of [chunk,oldChunk]){
   const response=await asReader(path);assert.equal(response.status,200);assert.ok((await response.text()).includes(quote));
 }
 for(const response of await Promise.all(inspect())){assert.equal(response.status,200);assert.ok((await response.text()).includes(quote));}
 const revoke=await asAuthor(parent+'/grants/'+grantId+'/revoke',{expectedRevision:1});
 assert.equal(revoke.status,200);
 for(const response of await Promise.all([...inspect(),asReader(method+'?revision=2'),asReader(method+'/preview?revision=1'),
     asReader('/api/v1/documents/'+sourceId+'/file?preview=pdf'),asReader(parent),asReader(chunk),asReader(oldChunk)])){
   assert.equal(response.status,404);
   assert.ok(!(await response.text()).includes(quote));
 }
 assert.equal((await request(parent,author.id,workspace)).status,200);
 console.log('PASS: saved-method draft and retained version accessible while shared. Shared original revocation removes detail, current and historical text, downloads and previews, including rebuilt method versions.');
}
