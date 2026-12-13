import {AppError,type Material} from '@knowpilot/shared';
import {loadConfig,type AppConfig} from '../config.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import {retrieveUnified,readSourceRef} from './unified.ts';
export interface IndexedDocumentRow{chunk_id:string;doc_id:string;text:string;page:number|null;section_path:string|null;doc_title:string;material:Material;score:number}

async function documentHits(db:PgDatabase,cfg:AppConfig,query:string,limit:number,scope:ReadonlySet<string>|undefined,options:{vector?:readonly number[];material?:Material}={}){
 const identity=db.postgres.identity();if(!identity)throw new AppError('permission_denied','无法确认当前账号的资料库权限。');
 const ids=options.material?(await db.postgres.query<{id:string}>("SELECT id FROM documents WHERE material=$1 AND status='ready'",[options.material])).map(d=>d.id):undefined;
 return retrieveUnified(db,cfg,{version:2,workspaceId:identity.workspaceId,query:query||'向量查询',limit:Math.min(50,Math.max(1,limit)),sourceKinds:['document'],requestedStrategy:options.vector?'semantic':'keyword'},
  {...(scope?{partIds:scope}:{}),...(ids?{authorizedSourceIds:ids}:{}),...(options.vector?{embedQuery:async()=>Float32Array.from(options.vector!)}:{})});
}
/** Legacy vector/keyword callers share authorization, ranking and real page projections. */
export async function rankDocumentIndex(db:PgDatabase,query:string,limit:number,scope:ReadonlySet<string>|undefined,options:{config?:AppConfig;modelKey?:string;vector?:readonly number[];material?:Material}={}):Promise<{chunkId:string;score:number}[]>{
 const result=await documentHits(db,options.config??loadConfig(),query,limit,scope,options);
 return result.hits.flatMap(h=>h.source.kind==='document'?[{chunkId:h.source.locator.chunkId,score:h.score}]:[]);
}
export async function keywordDocumentIndex(db:PgDatabase,cfg:AppConfig,query:string,limit:number,material?:Material,scope?:ReadonlySet<string>):Promise<IndexedDocumentRow[]>{
 const result=await documentHits(db,cfg,query,limit,scope,material?{material}:{}),rows:IndexedDocumentRow[]=[];
 for(const hit of result.hits){if(hit.source.kind!=='document')continue;const read=await readSourceRef(db,hit.source),doc=(await db.postgres.query<{material:Material}>('SELECT material FROM documents WHERE id=$1',[hit.source.sourceId]))[0];if(!doc)continue;
  rows.push({chunk_id:hit.source.locator.chunkId,doc_id:hit.source.sourceId,text:read.body,page:hit.source.locator.page,section_path:JSON.stringify(hit.source.locator.sectionPath),doc_title:read.title,material:doc.material,score:hit.score});
 }return rows;
}
