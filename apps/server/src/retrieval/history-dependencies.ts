import {AppError} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import type {SourceDependencyRef} from '../indexing/sources.ts';

/** RLS can hide a revoked edge. Compare the visible dependencies with the immutable count in the same snapshot. */
export async function readVersionDependencies(db:PgDatabase,sourceId:string,revision:number):Promise<SourceDependencyRef[]> {
  const [version]=await db.postgres.query<{expected:number;dependencies:SourceDependencyRef[]}>(`
    SELECT coalesce((v.metadata->>'dependencyCount')::integer,0) AS expected,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',d.dependency_id,'revision',d.dependency_revision,'contentHash',p.content_hash)),'[]'::jsonb)
       FROM source_dependencies d JOIN source_versions p ON p.source_id=d.dependency_id AND p.revision=d.dependency_revision
       WHERE d.source_id=v.source_id AND d.revision=v.revision) AS dependencies
    FROM source_versions v WHERE v.source_id=$1 AND v.revision=$2`,[sourceId,revision]);
  if(!version||version.dependencies.length!==version.expected)throw new AppError('not_found','来源不存在或不可访问。');
  return version.dependencies;
}

/** An authorized old version stays readable while every dependency of that version stays readable. */
export async function assertSourceVersionReadable(db:PgDatabase,sourceId:string,revision:number,seen=new Set<string>()):Promise<void> {
  const key=JSON.stringify([sourceId,revision]);
  if(seen.has(key)||seen.size>16)throw new AppError('not_found','来源不存在或不可访问。');
  const dependencies=await readVersionDependencies(db,sourceId,revision);
  if(!dependencies.length)return;
  const next=new Set(seen).add(key);
  for(const dep of dependencies)await assertSourceVersionReadable(db,dep.sourceId,dep.revision,next);
}

export async function historyDependenciesReadable(db:PgDatabase,sourceId:string,revision:string):Promise<boolean>{
  try{await assertSourceVersionReadable(db,sourceId,Number(revision));return true;}
  catch(error){if(error instanceof AppError && error.code==='not_found')return false;throw error;}
}
