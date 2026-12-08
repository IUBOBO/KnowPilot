import type { Db } from './index.ts';
import { PgDatabase } from './pg-database.ts';
import { asPersistedJobOwner } from './application.ts';

/** Dispatch identifiers only; every body read happens after the persisted actor is restored. */
export async function forPendingActors(db:Db,lane:'documents'|'private-material'|'progress-material'|'growth-advice',operation:()=>Promise<unknown>):Promise<void>{
  if(!(db instanceof PgDatabase)){await operation();return;}
  const contexts=await db.postgres.query<{workspace_id:string;user_id:string}>('SELECT * FROM knowpilot.pending_worker_contexts($1)',[lane]);
  for(const ctx of contexts)await asPersistedJobOwner(db,ctx.user_id,ctx.workspace_id,operation);
}

export async function forWorkspaceCurators(db:Db,operation:()=>Promise<unknown>):Promise<void>{
  if(!(db instanceof PgDatabase)){await operation();return;}
  const contexts=await db.postgres.query<{workspace_id:string;user_id:string}>('SELECT * FROM knowpilot.worker_contexts()');
  const visited=new Set<string>();
  for(const ctx of contexts){
    if(visited.has(ctx.workspace_id))continue;
    await asPersistedJobOwner(db,ctx.user_id,ctx.workspace_id,async()=>{
      if(!['admin','mentor'].includes(db.postgres.identity()!.role))return;
      visited.add(ctx.workspace_id);await operation();
    });
  }
}
export async function forActiveActors(db:Db,operation:()=>Promise<unknown>):Promise<void>{
  if(!(db instanceof PgDatabase)){await operation();return;}
  const contexts=await db.postgres.query<{workspace_id:string;user_id:string}>('SELECT * FROM knowpilot.worker_contexts()');
  for(const ctx of contexts)await asPersistedJobOwner(db,ctx.user_id,ctx.workspace_id,operation);
}
