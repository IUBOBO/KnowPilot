import { sourceRefKey, type AuthUser } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { everyAsync } from '../db/async-collections.ts';
import type { Evidence } from '../agent/evidence.ts';
import type { ResearchRun } from './repo.ts';
import { sourceValid, dependencyOf, type SourceDependency } from './sources.ts';

export function uniqueInputs(inputs: readonly SourceDependency[]): SourceDependency[] {
  return [...new Map(inputs.map(input => [JSON.stringify(input), input])).values()];
}

export type RunInputs = Pick<ResearchRun, 'id' | 'owner_id' | 'topic_id' | 'updated_at' | 'projection_json' | 'evidence_json'>;

export async function researchInputs(db: Db, user: AuthUser, run: RunInputs): Promise<SourceDependency[] | null> {
  if (run.owner_id !== user.id) return null;
  const projection = JSON.parse(run.projection_json ?? '{}') as {researchInputs?: SourceDependency[]};
  if (projection.researchInputs) return projection.researchInputs;

  // Older projections tracked tool evidence but did not identify the selected memories.
  const other = await db.prepare(
    "SELECT 1 FROM research_memories WHERE owner_id=? AND topic_id=? AND created_at<=? AND COALESCE(json_extract(body_json,'$.sourceRunId'),'')<>? LIMIT 1",
  ).get(user.id, run.topic_id, run.updated_at, run.id);
  if (other) return null;
  return (JSON.parse(run.evidence_json) as Evidence[]).map(dependencyOf);
}

/** Persisted answers can use uncited sources and private memories. Check every input before displaying derived text. */
export async function researchInputsCurrent(db: Db, user: AuthUser, run: RunInputs, roots: readonly string[] = [], verifiedHistoricalSources: ReadonlySet<string> = new Set()) {
  const inputs = await researchInputs(db, user, run);
  return inputs !== null && everyAsync(inputs, dep =>
    dep.kind === 'knowledge' && verifiedHistoricalSources.has(sourceRefKey(dep.source))
    || sourceValid(db, user, dep, roots));
}

export async function linkedResearchInputsCurrent(db: Db, user: AuthUser, runId: string, roots: readonly string[] = []) {
  const run = await db.prepare(
    'SELECT id,owner_id,topic_id,updated_at,projection_json,evidence_json FROM research_runs WHERE id=?',
  ).get(runId) as RunInputs | undefined;
  return !run || researchInputsCurrent(db, user, run, roots);
}
