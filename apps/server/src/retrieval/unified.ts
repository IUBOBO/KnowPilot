import {readLedgerRef} from './ledger-answers.ts';
import {assertSourceVersionReadable} from './history-dependencies.ts';
import type {AuthUser} from '@knowpilot/shared';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {Value} from 'typebox/value';
import {AppError,RetrievalRequestV2Schema,SourceRefV2Schema,type RetrievalResultV2,type RetrievalHitV2,type SourceRefV2,type RagDiagnostics,type RagIntent} from '@knowpilot/shared';
import type {AppConfig} from '../config.ts';
import {embeddingModelKey} from '../config.ts';
import {PgDatabase} from '../db/pg-database.ts';
import {EMBED_DIM,embedTexts,isModelReady} from '../documents/embed.ts';
import {scoreRagPassagesQueued,RerankUnavailableError} from '../documents/rerank.ts';
import {KnowledgeVectorIndex} from '../indexing/qdrant.ts';
import {authorizedSourceGroups,sourceGenerationFilter,type AuthorizedSource,type SourceScopeOptions} from './authorized-sources.ts';
import {workspaceRagProfile,RAG_PROFILE_VERSION,type RagProfile} from './profile.ts';

type Diagnostic=Extract<RetrievalResultV2,{state:'partial'}>['diagnostics'][number];
export interface CanonicalPart extends AuthorizedSource{point_id:string;part_id:string;body:string;locator:Record<string,unknown>;content_hash:string;title:string;metadata:Record<string,unknown>;record_kind:string}
export interface UnifiedRetrievalOptions extends SourceScopeOptions{
 vectors?:KnowledgeVectorIndex;embedQuery?:(query:string)=>Promise<Float32Array>;profile?:RagProfile;signal?:AbortSignal;
 evidenceProtocol?:2|3;intent?:RagIntent;onDiagnostics?:(value:RagDiagnostics)=>void;
 /** Offline evaluator only. No HTTP or model parameter can enable this. */
 captureRankingOrders?:boolean;
}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),clients=new Map<string,KnowledgeVectorIndex>();
export function vectorIndex(cfg:AppConfig){const url=process.env['QDRANT_URL']??'http://127.0.0.1:16333',key=embeddingModelKey(cfg),id=url+'|'+key;let client=clients.get(id);if(!client){client=new KnowledgeVectorIndex(url,{key,dimensions:EMBED_DIM});clients.set(id,client);}return client;}
export function canonicalRef(part:Pick<CanonicalPart,'source_id'|'workspace_id'|'revision'|'content_hash'|'kind'|'locator'>):SourceRefV2{
 const common={sourceId:part.source_id,workspaceId:part.workspace_id,revision:String(part.revision),contentHash:part.content_hash};let ref:unknown;
 if(part.kind==='document')ref={...common,kind:part.kind,locator:{chunkId:part.locator['chunkId'],page:part.locator['page']??null,sectionPath:part.locator['sectionPath']??[]}};
 else if(part.kind==='wiki')ref={...common,kind:part.kind,locator:{sectionId:part.locator['sectionId']}};
 else if(part.kind==='faq')ref={...common,kind:part.kind,locator:{answerPartId:part.locator['answerPartId']}};
 else ref={...common,kind:part.kind,locator:{recordType:part.locator['recordType']}};
 if(!Value.Check(SourceRefV2Schema,ref))throw Error('Stored source locator is invalid');return ref;
}
export async function readSourceRef(db:PgDatabase,ref:SourceRefV2,requireCurrent=true,viewer?:AuthUser):Promise<{source:SourceRefV2;title:string;body:string;metadata:Record<string,unknown>;locator:Record<string,unknown>}>{
 if(!Value.Check(SourceRefV2Schema,ref))throw new AppError('invalid_argument','来源引用无效。');
 if(ref.kind==='record'&&!/^\d+$/u.test(ref.revision)) return readLedgerRef(db,ref,viewer);
 const partId=ref.kind==='document'?ref.locator.chunkId:ref.kind==='wiki'?ref.locator.sectionId:ref.kind==='faq'?ref.locator.answerPartId:null;
 const rows=await db.postgres.query<CanonicalPart>(`SELECT s.id AS source_id,s.workspace_id,s.kind,v.revision,v.content_hash,v.metadata,coalesce(v.metadata->>'title',s.title) AS title,p.id AS part_id,p.body,p.locator,p.record_kind
 FROM platform_sources s JOIN source_versions v ON v.source_id=s.id JOIN source_parts p ON p.source_id=v.source_id AND p.revision=v.revision
 WHERE s.id=$1 AND s.workspace_id=$2 AND v.revision::text=$3 AND v.content_hash=$4
 AND ($5::text IS NULL OR p.id=$5 OR p.locator->>'sectionId'=$5 OR p.locator->>'chunkId'=$5 OR p.locator->>'answerPartId'=$5)
 ${requireCurrent?'AND s.current_revision=v.revision AND knowpilot.source_is_grounded(s.id,s.current_revision)':''} ORDER BY (p.record_kind='faq_answer') DESC,p.ordinal`,[ref.sourceId,ref.workspaceId,ref.revision,ref.contentHash,partId]);
 const row=rows[0];
 if(!row)throw new AppError('not_found','来源不存在、版本已变化或不可访问。');
 if(!requireCurrent)await assertSourceVersionReadable(db,ref.sourceId,row.revision);
 // Converted documents keep the immutable original version and source-owned locator.
 // These old references resolve only for history, never for a fresh retrieval scope.
 const archived = !requireCurrent && row.kind==='document' && row.metadata['origin']==='converted-knowledge' && (
   (ref.kind==='wiki' && row.locator['legacyRecordKind']==='wiki_section' && row.locator['sectionId']===ref.locator.sectionId) ||
   (ref.kind==='faq' && String(row.locator['legacyRecordKind']).startsWith('faq_') && row.locator['answerPartId']===ref.locator.answerPartId)
 );
 if(!archived&&!isDeepStrictEqual(canonicalRef(row),ref))throw new AppError('not_found','来源不存在、版本已变化或不可访问。');
 const body=ref.kind==='wiki'?rows.map(p=>p.body).join('\n\n'):ref.kind==='faq'&&typeof row.metadata['answer']==='string'?String(row.metadata['answer']):row.body;
 return {source:archived?ref:canonicalRef(row),title:row.title,body,metadata:row.metadata,locator:row.locator};
}
const sourceKey=(s:Pick<AuthorizedSource,'source_id'|'revision'|'generation'>)=>`${s.source_id}:${s.revision}:${s.generation}`;
const voteKey=(p:CanonicalPart)=>p.kind==='faq'?`${p.source_id}:${p.revision}`:p.kind==='wiki'?`${p.source_id}:${p.revision}:${String(p.locator['sectionId'])}`:p.point_id;

/** Same-collection batches merge by score; separate collections merge by rank. */
export function mergeCollectionRanks(lists:ReadonlyMap<string,readonly {id:string;score:number}[]>):{id:string;score:number}[]{
 const merged:{id:string;score:number;rank:number}[]=[];
 for(const list of lists.values()){const byId=new Map<string,{id:string;score:number}>();for(const hit of list){const old=byId.get(hit.id);if(!old||old.score<hit.score)byId.set(hit.id,hit);}const sorted=[...byId.values()].sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));sorted.forEach((hit,i)=>merged.push({...hit,rank:i+1}));}
 return merged.sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id)).slice(0,100).map(({id,rank})=>({id,score:1/(60+rank)}));
}

async function legacyProjections(db:PgDatabase,hits:readonly RetrievalHitV2[],rows:Map<string,CanonicalPart>,limit:number){
 const output:RetrievalHitV2[]=[];
 for(const hit of hits){const key=hit.source.kind==='document'?hit.source.locator.chunkId:hit.source.kind==='wiki'?hit.source.locator.sectionId:hit.source.kind==='faq'?hit.source.locator.answerPartId:'';const row=rows.get(hit.source.sourceId+':'+key),ids=row?.locator['compatIds'];
  if(hit.source.kind!=='document'||!Array.isArray(ids)||!ids.length){output.push(hit);continue;}
  const parts=await db.postgres.query<CanonicalPart>(`SELECT p.id AS part_id,p.body,p.locator,s.id AS source_id,s.workspace_id,s.kind,v.revision,v.content_hash FROM source_parts p JOIN platform_sources s ON s.id=p.source_id AND s.current_revision=p.revision JOIN source_versions v ON v.source_id=p.source_id AND v.revision=p.revision WHERE p.source_id=$1 AND p.revision=$2 AND p.id=ANY($3::text[]) AND p.record_kind='document_compat' ORDER BY p.ordinal`,[hit.source.sourceId,Number(hit.source.revision),ids]);
  for(const part of parts)output.push({...hit,source:canonicalRef(part),excerpt:part.body.slice(0,8000)});
 }
 return output.slice(0,limit);
}

export async function retrieveUnified(db:PgDatabase,cfg:AppConfig,request:unknown,options:UnifiedRetrievalOptions={}):Promise<RetrievalResultV2>{
 if(!Value.Check(RetrievalRequestV2Schema,request))throw new AppError('invalid_argument','检索请求无效。');
 const input=request,started=performance.now();options.signal?.throwIfAborted();for(const ref of input.sourceRefs??[])await readSourceRef(db,ref);
 const profile=options.profile??await workspaceRagProfile(db),scope=await authorizedSourceGroups(db,input,options),sources=scope.sources;
 const diag:RagDiagnostics={profileVersion:profile==='rag-v2'?RAG_PROFILE_VERSION:'legacy',intent:options.intent??'fact',actualRanking:'rrf',bm25Candidates:0,denseCandidates:0,fusedCandidates:0,rerankedCandidates:0,scopePartial:scope.partial,timings:{}};
 if(scope.cursor)diag.scopeCursor=scope.cursor;
 if(scope.missingIndex)diag.scopeMissingIndex=true;
 const base={version:2 as const,queryId:randomUUID(),requestedStrategy:input.requestedStrategy,scopeRevision:hash([db.postgres.identity(),input.sourceIds,input.sourceRefs,options.authorizedSourceIds,sources.map(sourceKey)]),corpusVersion:hash(sources.map(sourceKey))};
 const finish=(result:RetrievalResultV2)=>{diag.timings['total']=performance.now()-started;options.onDiagnostics?.(diag);return result;};
 if(input.requestedStrategy==='structured')return finish({...base,state:'unavailable',actualStrategy:null,hits:[],diagnostics:['index_unavailable']});
 if(!sources.length)return finish(scope.missingIndex?{...base,state:'unavailable',actualStrategy:null,hits:[],diagnostics:['index_unavailable']}:{...base,state:'empty',actualStrategy:input.requestedStrategy,hits:[],diagnostics:[]});
 const vectors=options.vectors??vectorIndex(cfg),diagnostics=new Set<Diagnostic>();if(sources.some(s=>s.index_stale))diagnostics.add('index_stale');if(scope.partial)diagnostics.add('index_unavailable');
 let pageFailed=false;
 let queryVector:Float32Array|undefined;
 if(input.requestedStrategy!=='keyword'){const t=performance.now();try{if(options.embedQuery)queryVector=await options.embedQuery(input.query);else if(isModelReady(cfg))queryVector=(await embedTexts(cfg,[input.query]))[0];}catch{diagnostics.add('vector_unavailable');}if(!queryVector)diagnostics.add('vector_unavailable');diag.timings['embedding']=performance.now()-t;}
 const routeLists={bm25:new Map<string,{id:string;score:number}[]>(),dense:new Map<string,{id:string;score:number}[]>()};let bm25Worked=false,denseWorked=false,requests=0,visited=0;
 while(visited<sources.length){
  options.signal?.throwIfAborted();let size=Math.min(256,sources.length-visited),groups=new Map<string,AuthorizedSource[]>();
  const makeGroups=()=>{groups=new Map();for(const s of sources.slice(visited,visited+size)){const key=s.collection_name+'|'+s.workspace_id,list=groups.get(key)??[];list.push(s);groups.set(key,list);}};makeGroups();
  while(groups.size*2>32-requests&&size>1){size=Math.max(1,Math.floor(size/2));makeGroups();}
  if(groups.size*2>32-requests){diag.scopePartial=true;diag.scopeCursor=sources[Math.max(0,visited-1)]!.source_id;diagnostics.add('index_unavailable');break;}
  for(const group of groups.values()){
   const source=group[0]!,collection=source.collection_name,run=async(mode:'bm25'|'dense',eligible:AuthorizedSource[])=>{
    if(!eligible.length)return false;requests++;const t=performance.now();
    try{const result=await vectors.client.query(collection,{query:mode==='dense'?[...queryVector!]:{text:input.query},using:mode==='dense'?'dense':'text',filter:sourceGenerationFilter(eligible),limit:100,with_payload:false,with_vector:false});
     const list=routeLists[mode].get(collection)??[];list.push(...result.points.filter(p=>Number.isFinite(p.score)&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(String(p.id))).map(p=>({id:String(p.id),score:p.score})));routeLists[mode].set(collection,list);if(mode==='dense')denseWorked=true;else bm25Worked=true;return true;
    }catch{diagnostics.add(mode==='dense'?'vector_unavailable':'bm25_unavailable');return false;}finally{diag.timings[mode]=(diag.timings[mode]??0)+performance.now()-t;}
   };
   const denseEligible=group.filter(s=>s.model_key===vectors.model.key&&s.dense_count===s.point_count);
   if(queryVector&&denseEligible.length<group.length)diagnostics.add('vector_unavailable');
   const modes:Promise<boolean>[]=[];
   if(input.requestedStrategy!=='semantic'||!queryVector)modes.push(run('bm25',group));
   if(input.requestedStrategy!=='keyword'&&queryVector)modes.push(run('dense',denseEligible));
   const outcomes=await Promise.all(modes);if(input.requestedStrategy==='semantic'&&!outcomes.some(Boolean))outcomes.push(await run('bm25',group));
   if(!outcomes.some(Boolean))pageFailed=true;
  }
  visited+=size;
 }
 options.signal?.throwIfAborted();
 // A failed shard must be retried at this page's start, even when another shard returned evidence.
 if(pageFailed){diag.scopePartial=true;diag.scopeCursor=options.scopeAfter??'';}
 if(!bm25Worked&&!denseWorked)return finish({...base,state:'unavailable',actualStrategy:null,hits:[],diagnostics:[...diagnostics,'index_unavailable']});
 const routes={bm25:mergeCollectionRanks(routeLists.bm25),dense:mergeCollectionRanks(routeLists.dense)};diag.bm25Candidates=routes.bm25.length;diag.denseCandidates=routes.dense.length;
 const pointIds=[...new Set([...routes.bm25,...routes.dense].map(h=>h.id))],allowed=new Set(sources.map(sourceKey));
 const rows=pointIds.length?await db.postgres.query<CanonicalPart>(`SELECT p.point_id::text,p.workspace_id,p.source_id,p.revision,p.part_id,p.generation,p.model_key,p.collection_name,s.kind,part.body,part.locator,part.record_kind,v.content_hash,v.metadata,coalesce(v.metadata->>'title',s.title) AS title
 FROM index_points p JOIN platform_sources s ON s.id=p.source_id AND s.active_generation=p.generation AND s.current_revision=p.revision JOIN source_versions v ON v.source_id=s.id AND v.revision=p.revision JOIN source_parts part ON part.source_id=p.source_id AND part.revision=p.revision AND part.id=p.part_id
 WHERE p.point_id=ANY($1::uuid[]) AND s.id=ANY($2::text[]) AND s.state='published' AND knowpilot.source_is_grounded(s.id,s.current_revision)`,[pointIds,sources.map(s=>s.source_id)]):[];
 const authorizedByKey=new Map(sources.map(s=>[sourceKey(s),s]));
 const byId=new Map(rows.filter(p=>allowed.has(sourceKey(p))&&(!authorizedByKey.get(sourceKey(p))?.allowed_part_ids||authorizedByKey.get(sourceKey(p))!.allowed_part_ids!.includes(p.part_id))).map(p=>[p.point_id,p])),fusion=new Map<string,{row:CanonicalPart;score:number;modes:Set<'dense'|'bm25'>}>();
 for(const mode of ['bm25','dense'] as const){const seen=new Set<string>();let rank=0;for(const hit of routes[mode]){const row=byId.get(hit.id);if(!row)continue;const key=voteKey(row);if(seen.has(key))continue;seen.add(key);rank++;const old=fusion.get(key)??{row,score:0,modes:new Set<'dense'|'bm25'>()};old.score+=1/(60+rank);old.modes.add(mode);fusion.set(key,old);}}
 let ordered=[...fusion.values()].sort((a,b)=>b.score-a.score||a.row.point_id.localeCompare(b.row.point_id)).slice(0,Math.max(40,input.limit));diag.fusedCandidates=ordered.length;
 if(options.captureRankingOrders)diag.candidateOrders={rrf:ordered.map(p=>({sourceId:p.row.source_id,unitId:p.row.part_id})),ranked:[]};
 if((profile==='rag-v2'||cfg.rerankEnabled)&&ordered.length){const t=performance.now();try{
  const ranking=await scoreRagPassagesQueued(cfg,input.query,ordered.map(p=>({id:p.row.part_id,title:p.row.title,sectionPath:Array.isArray(p.row.locator['sectionPath'])?p.row.locator['sectionPath'].filter((v):v is string=>typeof v==='string'):[],body:p.row.body})),options.signal?{signal:options.signal}:{});
  ordered=ordered.map((p,i)=>({...p,rerankScore:ranking.scores[i]??-Infinity})).sort((a,b)=>b.rerankScore-a.rerankScore||a.row.point_id.localeCompare(b.row.point_id));diag.actualRanking='cross_encoder';diag.rerankedCandidates=ranking.scores.length;diag.rerankWindows=ranking.windows;
 }catch(error){if(options.signal?.aborted)options.signal.throwIfAborted();diag.actualRanking='rrf_fallback';diag.rankingReason=error instanceof RerankUnavailableError?error.reason:'inference_failed';diagnostics.add('rerank_fallback');}finally{diag.timings['rerank']=performance.now()-t;}}
 const fresh=await authorizedSourceGroups(db,input,options),freshKeys=new Set(fresh.sources.map(sourceKey));
 if(diag.candidateOrders)diag.candidateOrders.ranked=ordered.map(p=>({sourceId:p.row.source_id,unitId:p.row.part_id}));
 ordered=ordered.filter(p=>{if(!freshKeys.has(sourceKey(p.row))){diagnostics.add('source_changed');return false;}return true;});
 const roots=await sourceOriginRoots(db,ordered.map(p=>p.row.source_id)),hits:RetrievalHitV2[]=[],parentSeen=new Set<string>(),canonicalRows=new Map<string,CanonicalPart>();
 for(const item of ordered){const row=item.row,parent=String(row.locator['parentId']??voteKey(row)),key=row.source_id+':'+parent;if(parentSeen.has(key))continue;parentSeen.add(key);
  const source=canonicalRef(row),body=source.kind==='faq'?(await readSourceRef(db,source)).body:row.body;
  canonicalRows.set(row.source_id+':'+row.part_id,row);hits.push({source,title:row.title,excerpt:body.slice(0,8000),score:item.score,matchedBy:[...item.modes],originRootIds:roots.get(row.source_id)??[]});
 }
 const selected:RetrievalHitV2[]=[],remaining=[...hits],sourceCounts=new Map<string,number>(),families=new Set<string>();
 for(const round of [0,1,2]){for(let i=0;i<remaining.length&&selected.length<input.limit;){const h=remaining[i]!,family=JSON.stringify(h.originRootIds),count=sourceCounts.get(h.source.sourceId)??0;if(round===0&&families.has(family)||round<2&&count>=2){i++;continue;}selected.push(h);remaining.splice(i,1);families.add(family);sourceCounts.set(h.source.sourceId,count+1);}}
 options.signal?.throwIfAborted();const actualStrategy=denseWorked?(bm25Worked?'hybrid':'semantic'):'keyword';
 const finalHits=options.evidenceProtocol===3?selected:await legacyProjections(db,selected,canonicalRows,input.limit),finalBase={...base,originRootCount:new Set(finalHits.flatMap(h=>h.originRootIds??[])).size};
 if(diagnostics.size)return finish({...finalBase,state:'partial',actualStrategy,hits:finalHits,diagnostics:[...diagnostics]});
 if(!finalHits.length)return finish({...finalBase,state:'empty',actualStrategy,hits:[],diagnostics:[]});
 return finish({...finalBase,state:'ok',actualStrategy,hits:finalHits,diagnostics:[]});
}

/** Provenance lineage is distinct from independent semantic support. */
export async function sourceOriginRoots(db:PgDatabase,sourceIds:readonly string[]):Promise<Map<string,string[]>>{
 if(!sourceIds.length)return new Map();
 const rows=await db.postgres.query<{origin_id:string;root:string}>(`WITH RECURSIVE lineage(origin_id,source_id,revision) AS (
 SELECT id,id,current_revision FROM platform_sources WHERE id=ANY($1::text[]) AND knowpilot.source_is_grounded(id,current_revision)
 UNION SELECT l.origin_id,d.dependency_id,d.dependency_revision FROM lineage l JOIN source_dependencies d ON d.source_id=l.source_id AND d.revision=l.revision
 ) SELECT DISTINCT l.origin_id,l.source_id||':'||l.revision::text||':'||v.content_hash AS root FROM lineage l JOIN source_versions v ON v.source_id=l.source_id AND v.revision=l.revision
 WHERE NOT EXISTS(SELECT 1 FROM source_dependencies d WHERE d.source_id=l.source_id AND d.revision=l.revision) ORDER BY l.origin_id,root`,[sourceIds]);
 const roots=new Map<string,string[]>();for(const row of rows){const list=roots.get(row.origin_id)??[];list.push(row.root);roots.set(row.origin_id,list);}return roots;
}
