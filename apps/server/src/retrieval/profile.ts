import type {PgDatabase} from '../db/pg-database.ts';
export const RAG_PROFILE_VERSION='rag-v2.1';
export const RAG_V2_DEFAULTS={candidateDepth:100,rerankDepth:40,resultLimit:8,maxResultLimit:12,sourceBatchSize:256,maxAuthorizedSources:2048,contextTokens:6000,readTokens:4000,runEvidenceTokens:24000,rerankEnabled:true} as const;
export type RagProfile='legacy'|'rag-v2';
export async function workspaceRagProfile(db:PgDatabase):Promise<RagProfile>{
 const workspace=db.postgres.identity()?.workspaceId;if(!workspace)throw Error('Missing RAG workspace identity');
 return (await db.postgres.query<{profile:RagProfile}>('SELECT profile FROM workspace_rag_profiles WHERE workspace_id=$1',[workspace]))[0]?.profile??'legacy';
}
