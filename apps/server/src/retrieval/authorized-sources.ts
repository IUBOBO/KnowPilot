import {distinctFileSources} from '../knowledge/distinct-file-sources.ts';
import {currentRuleAt,asOfDate} from '../knowledge/rule-period.ts';
import {AppError,type RetrievalRequestV2,type SourceRefV2} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {revalidateWorkspaceContext} from '../workspaces/context.ts';
import {PgWorkspaceAccessStore} from '../workspaces/postgres-store.ts';
import {RAG_V2_DEFAULTS} from './profile.ts';

export interface AuthorizedSource extends Record<string,unknown>{workspace_id:string;source_id:string;revision:number;generation:string;model_key:string;collection_name:string;kind:SourceRefV2['kind'];diagnostics:string[];dense_count:number;point_count:number;index_stale:boolean;allowed_part_ids:string[]|null}
export interface SourceScopeOptions{excludedSourceIds?:readonly string[];authorizedSourceIds?:readonly string[];partIds?:ReadonlySet<string>;publicOnly?:boolean;scopeAfter?:string}
export async function authorizedSourceGroups(db:PgDatabase,input:RetrievalRequestV2,options:SourceScopeOptions={}):Promise<{sources:AuthorizedSource[];partial:boolean;missingIndex?:boolean;cursor?:string}>{
 const identity=db.postgres.identity();if(!identity||identity.workspaceId!==input.workspaceId)throw new AppError('permission_denied','检索工作区与当前身份不一致。');
 await revalidateWorkspaceContext(identity,new PgWorkspaceAccessStore(db.postgres));
 const refIds=input.sourceRefs?.map(s=>s.sourceId),selected=input.sourceIds&&refIds?input.sourceIds.filter(id=>refIds.includes(id)):input.sourceIds??refIds;
 if(selected){const allowed=await db.postgres.query<{id:string}>("SELECT id FROM platform_sources WHERE id=ANY($1::text[]) AND kind='document' AND state='published' AND knowpilot.source_is_grounded(id,current_revision)",[selected]);if(new Set(allowed.map(s=>s.id)).size!==new Set(selected).size)throw new AppError('not_found','选定来源不存在、已变化或不可访问。');}
 if(selected?.length===0||options.authorizedSourceIds?.length===0||options.partIds?.size===0)return {sources:[],partial:false};
 const params:unknown[]=[input.sourceKinds?.filter(kind=>kind==='document')??['document']],clauses=["s.kind=ANY($1::text[])","s.state='published'",'knowpilot.source_is_grounded(s.id,s.current_revision)'];
 const add=(sql:string,value:unknown)=>{params.push(value);clauses.push(sql.replaceAll('?',`$${params.length}`));};
 if(!selected&&!options.partIds){
   params.push(asOfDate(input.query));clauses.push(currentRuleAt('$'+params.length,options.publicOnly??false));
 }
 if(selected)add('s.id=ANY(?::text[])',selected);if(options.authorizedSourceIds)add('s.id=ANY(?::text[])',options.authorizedSourceIds);
 if(options.excludedSourceIds?.length)add('NOT(s.id=ANY(?::text[]))',options.excludedSourceIds);if(options.publicOnly)clauses.push('knowpilot.source_group_readable(s.id)');
 let partSelect='NULL::text[] AS allowed_part_ids';
 if(options.partIds){params.push([...options.partIds]);const parameter=`$${params.length}`;const partWhere=`p.source_id=s.id AND p.revision=s.current_revision AND p.record_kind<>'document_compat' AND (p.id=ANY(${parameter}::text[]) OR coalesce(p.locator->'compatIds','[]'::jsonb) ?| ${parameter}::text[])`;
  partSelect=`ARRAY(SELECT p.id FROM source_parts p WHERE ${partWhere}) AS allowed_part_ids`;clauses.push(`EXISTS(SELECT 1 FROM source_parts p WHERE ${partWhere})`);
 }
 const missingIndex=(await db.postgres.query(`SELECT s.id FROM platform_sources s WHERE ${clauses.join(' AND ')} AND NOT EXISTS(SELECT 1 FROM index_outbox o WHERE o.generation=s.active_generation AND o.revision=s.current_revision AND o.status='completed') LIMIT 1`,params)).length>0;
 const hasIndex=`EXISTS(SELECT 1 FROM index_outbox o WHERE o.generation=s.active_generation AND o.revision=s.current_revision AND o.status='completed')`;
 const candidates=`SELECT s.* FROM platform_sources s WHERE ${clauses.join(' AND ')} AND ${hasIndex}`;
 // Part and citation scopes are pinned to concrete IDs. Preserve every supplied reference.
 const unique=selected||options.partIds?candidates:distinctFileSources(candidates);
 const after=options.scopeAfter?`WHERE s.id>$${params.push(options.scopeAfter)}`:'';

 const rows=await db.postgres.query<AuthorizedSource>(`SELECT s.id AS source_id,s.workspace_id,s.current_revision AS revision,s.active_generation AS generation,s.kind,
 o.model_key,o.collection_name,o.diagnostics,o.dense_count,o.point_count,(s.pending_generation IS NOT NULL) AS index_stale,${partSelect}
 FROM (${unique}) s JOIN index_outbox o ON o.generation=s.active_generation AND o.revision=s.current_revision AND o.status='completed'
 ${after} ORDER BY s.id LIMIT ${RAG_V2_DEFAULTS.maxAuthorizedSources+1}`,params);
 return {sources:rows.slice(0,RAG_V2_DEFAULTS.maxAuthorizedSources),missingIndex,partial:missingIndex||rows.length>RAG_V2_DEFAULTS.maxAuthorizedSources,...(rows.length>RAG_V2_DEFAULTS.maxAuthorizedSources?{cursor:rows[RAG_V2_DEFAULTS.maxAuthorizedSources-1]!.source_id}:{})};
}

export function sourceGenerationFilter(sources:readonly AuthorizedSource[]){
 if(!sources.length)throw Error('Never send an empty/unbounded authorization filter');
 return {should:sources.map(s=>({must:[{key:'source_id',match:{value:s.source_id}},{key:'revision',match:{value:s.revision}},{key:'generation',match:{value:s.generation}},{key:'workspace_id',match:{value:s.workspace_id}},...(s.allowed_part_ids?[{key:'part_id',match:{any:s.allowed_part_ids}}]:[])]}))};
}
