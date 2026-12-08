import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isolatedRagEnvironment} from './fixtures/rag/isolated.ts';
import {applyPlatformUpgrades} from '../apps/server/src/db/platform-upgrades.ts';
import {pointId,type VectorPoint} from '../apps/server/src/indexing/qdrant.ts';
import {retrieveUnified,mergeCollectionRanks} from '../apps/server/src/retrieval/unified.ts';
import {scoreRagPassagesQueued,rerankRuntimeStats} from '../apps/server/src/documents/rerank.ts';
import type {RagDiagnostics} from '@knowpilot/shared';
const e=await isolatedRagEnvironment('ranking'),vector=new Float32Array(1024);vector[0]=1;
try{
 await e.owner.query('BEGIN');await applyPlatformUpgrades(e.owner);await e.owner.query('GRANT SELECT,INSERT,UPDATE,DELETE ON source_parse_artifacts,source_nodes,source_spans,workspace_rag_profiles TO knowpilot_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA knowpilot TO knowpilot_app');await e.owner.query('COMMIT');
 const points:VectorPoint[]=[],ids:string[]=[];let faq='',wiki='';
 await e.owner.query('BEGIN');
 for(let index=0;index<259;index++){
  const id=e.workspace+'-source-'+index,kind=index===257?'faq':index===258?'wiki':'document',generation=randomUUID(),answerId=id+'-answer',title=kind+' scopebatchprobe';ids.push(id);if(kind==='faq')faq=id;if(kind==='wiki')wiki=id;
  const body='scopebatchprobe 仪器使用需要两人同行。高压实验还需要教师在场。';
  const metadata={title,visibility:'workspace',...(kind==='faq'?{question:'scopebatchprobe 可以独自操作吗',answer:body,aliases:['scopebatchprobe 如何操作'],conditions:['完成培训'],counterexamples:['未授权人员不得操作']}:{})};
  await e.owner.query("INSERT INTO platform_sources(id,workspace_id,owner_id,kind,title,state,visibility,active_generation) VALUES($1,$2,$3,$4,$5,'published','workspace',$6)",[id,e.workspace,e.user.id,kind,title,generation]);
  await e.owner.query("INSERT INTO source_versions(source_id,revision,content_hash,body,metadata,author_id) VALUES($1,1,repeat('a',64),$2,$3::jsonb,$4)",[id,body,JSON.stringify(metadata),e.user.id]);
  const size=kind==='faq'?12:1;
  for(let alias=0;alias<size;alias++){
   const part=alias===0?answerId:id+'-alias-'+alias,locator=kind==='faq'?{answerPartId:answerId}:kind==='wiki'?{sectionId:answerId}:{chunkId:part,page:1,sectionPath:['合成章节']};
   await e.owner.query("INSERT INTO source_parts(id,source_id,revision,ordinal,body,locator,record_kind) VALUES($1,$2,1,$3,$4,$5::jsonb,$6)",[part,id,alias,body,JSON.stringify(locator),kind==='faq'?(alias===0?'faq_answer':'faq_alias'):kind==='wiki'?'wiki_section':'document_chunk']);
   const point=pointId(id,part,generation,e.vectors.model.key);points.push({id:point,sourceId:id,partId:part,revision:1,generation,kind,text:title+' '+body,vector:[...vector]});
  }
  await e.owner.query("INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,model_key,status,collection_name,point_count,dense_count) VALUES($1,$2,$3,1,$4,'upsert',$5,'completed',$6,$7,$7)",[randomUUID(),e.workspace,id,generation,e.vectors.model.key,e.vectors.collection(e.workspace),size]);
 }
 for(const p of points)await e.owner.query('INSERT INTO index_points(point_id,workspace_id,source_id,revision,part_id,generation,model_key,collection_name) VALUES($1,$2,$3,1,$4,$5,$6,$7)',[p.id,e.workspace,p.sourceId,p.partId,p.generation,e.vectors.model.key,e.vectors.collection(e.workspace)]);
 await e.owner.query('COMMIT');await e.vectors.upsert(e.workspace,points);
 const filters:unknown[]=[];const query=e.vectors.client.query.bind(e.vectors.client);e.vectors.client.query=async(name,args)=>{filters.push(args.filter);return query(name,args);};
 const request={version:2,workspaceId:e.workspace,query:'scopebatchprobe',limit:12,requestedStrategy:'hybrid'},options={vectors:e.vectors,embedQuery:async()=>vector,profile:'legacy' as const};
 let diagnostics:RagDiagnostics|undefined;
 const all=await e.under(()=>retrieveUnified(e.db,e.cfg,request,{...options,onDiagnostics:d=>diagnostics=d}));assert.ok(all.hits.length);assert.ok(filters.length>=4,'259 sources require two batches per route');assert.ok(filters.every(f=>!JSON.stringify(f).includes('has_id')));
 for(const filter of filters){const value=filter as {should:{must:{key:string;match:unknown}[]}[]};assert.ok(value.should.length<=256);assert.ok(value.should.every(s=>['source_id','revision','generation','workspace_id'].every(k=>s.must.some(c=>c.key===k))));}
 assert.equal(new Set(all.hits.map(h=>h.source.sourceId)).size,all.hits.length);
 const scoped=await e.under(()=>retrieveUnified(e.db,e.cfg,{...request,sourceIds:[ids[0],faq,wiki]},{...options}));assert.deepEqual(new Set(scoped.hits.map(h=>h.source.kind)),new Set(['document','faq','wiki']));assert.equal(scoped.hits.filter(h=>h.source.kind==='faq').length,1);
 const denied=await e.peerUnder(()=>retrieveUnified(e.db,e.cfg,{...request,workspaceId:e.peerWorkspace},options));assert.equal(denied.hits.length,0);
 const grant=randomUUID();await e.owner.query("INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id) VALUES($1,$2,$3,$4)",[grant,e.workspace,ids[0],e.peerWorkspace]);
 const shared=await e.peerUnder(()=>retrieveUnified(e.db,e.cfg,{...request,workspaceId:e.peerWorkspace},options));assert.equal(shared.hits.length,1);assert.equal(shared.hits[0]!.source.sourceId,ids[0]);
 await e.owner.query('UPDATE resource_grants SET revoked_at=now() WHERE id=$1',[grant]);assert.equal((await e.peerUnder(()=>retrieveUnified(e.db,e.cfg,{...request,workspaceId:e.peerWorkspace},options))).hits.length,0);
 const ranks=mergeCollectionRanks(new Map([['a',[{id:'a1',score:1},{id:'a2',score:.5},{id:'a1',score:.9}]],['b',[{id:'b1',score:100000}]]]));assert.equal(ranks.length,3);assert.ok(ranks.findIndex(r=>r.id==='b1')<ranks.findIndex(r=>r.id==='a2'));
 await writeFile(join(e.folder,'authorization-result.json'),JSON.stringify({status:'PASS',sources:ids.length,filters:filters.length,checks:['grouped_source_revision_generation','batch_256','three_types','faq_once_per_route','cross_group_denied','shared_source_collection','revocation','cross_collection_rank'],vectorFixture:'synthetic unit vectors; not semantic quality evidence'},null,2));
 if(process.argv.includes('--authorization-only')){console.log('PASS: 259-source authorization, batching, three types, grant/revocation and collection ranking. Real rerank NOT_RUN in this mode.');}
 else {
 const passages=[{id:'relevant',title:'安全制度',body:'介绍。'.repeat(700)+'高压实验还需要教师在场，禁止独自操作。'},{id:'other',title:'采购流程',body:'采购办公室只处理仪器报销。'}];
 await scoreRagPassagesQueued(e.cfg,'高压实验可以独自操作吗',passages,{timeoutMs:30000});
 const actual=await scoreRagPassagesQueued(e.cfg,'高压实验可以独自操作吗',passages,{timeoutMs:3000});assert.equal(actual.scores.length,2);assert.ok(actual.windows.every(w=>w.pairTokens<=512));assert.ok(actual.windows[0]!.start>0);assert.ok(actual.scores[0]!>actual.scores[1]!);
 const timed=scoreRagPassagesQueued(e.cfg,'高压实验',Array.from({length:40},(_,i)=>({...passages[0]!,id:String(i)})),{timeoutMs:1});
 const after=scoreRagPassagesQueued(e.cfg,'高压实验',passages,{timeoutMs:30000});await assert.rejects(timed,/超时/);await after;assert.equal(rerankRuntimeStats().peakActive,1);
 let actualDiagnostic:RagDiagnostics|undefined;
 await e.under(()=>retrieveUnified(e.db,{...e.cfg,rerankTimeoutMs:10000},{...request,sourceIds:[ids[0],faq,wiki]},{...options,profile:'rag-v2',onDiagnostics:d=>actualDiagnostic=d}));assert.equal(actualDiagnostic?.actualRanking,'cross_encoder');
 let fallback:RagDiagnostics|undefined;await e.under(()=>retrieveUnified(e.db,{...e.cfg,embedModelDir:join(e.folder,'missing-models')},{...request,sourceIds:[ids[0]]},{...options,profile:'rag-v2',onDiagnostics:d=>fallback=d}));assert.equal(fallback?.actualRanking,'rrf_fallback');assert.equal(fallback.rankingReason,'model_missing');
 const abort=new AbortController();abort.abort();await assert.rejects(e.under(()=>retrieveUnified(e.db,e.cfg,request,{...options,signal:abort.signal})),/abort/iu);
 const receipt=JSON.stringify({status:'PASS',sources:ids.length,vectorFixture:'synthetic unit vectors; not semantic quality evidence',filters:filters.length,actualRanking:actualDiagnostic,queue:rerankRuntimeStats(),checks:['grouped_source_revision_generation','batch_256','three_types','faq_once_per_route','cross_group_denied','shared_source_collection','revocation','cross_collection_rank','real_pair512_window','real_cpu_rerank','serial_after_timeout','model_missing_fallback','cancel_before_query'],cloudCalls:0},null,2);
 await writeFile(join(e.folder,'result.json'),receipt);await writeFile('tmp/rag-refactor/ranking-result.json',receipt);
 console.log('PASS: 259-source authorization/batching, FAQ/Wiki/docs, revocation, real local rerank/windows and bounded fallback');
 }
}finally{await e.close();}
