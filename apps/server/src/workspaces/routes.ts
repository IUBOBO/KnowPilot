import { Hono } from 'hono';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { AppError, type AuthUser, type ListWorkspacesResponse, type Workspace } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';

type Environment = { Variables: { user: AuthUser | null } };
const updateLimits = Type.Object({
  maxDailyRequests: Type.Integer({minimum:1,maximum:10000}),
  maxDailyTokens: Type.Integer({minimum:24000,maximum:100000000}),
  expectedRevision: Type.Integer({minimum:1}),
}, {additionalProperties:false});

export function workspaceRoutes(db: Db): Hono<Environment> {
  const app = new Hono<Environment>();
  function postgres() {
    if (!(db instanceof PgDatabase)) throw new AppError('upstream_unavailable','请先配置 PostgreSQL 业务库。');
    return db.postgres;
  }
  app.use('*', async (c,next) => {
    if (!c.get('user')) throw new AppError('unauthenticated','请先登录。');
    await next();
  });
  // Compatibility for clients that need the library ID to construct source references.
  app.get('/workspaces', async c => {
    const pg = postgres();
    const workspaces = await pg.query<Workspace & Record<string,unknown>>(
      "SELECT id,'默认资料库' AS name,status,revision FROM workspaces WHERE is_default");
    return c.json({version:1,workspaces,legacyWorkspaceId:workspaces[0]?.id ?? null} satisfies ListWorkspacesResponse);
  });
  app.get('/model-limits', async c => {
    const [result] = await postgres().query<{limits:unknown}>('SELECT knowpilot.knowledge_limits() AS limits');
    return c.json({version:2,limits:result!.limits});
  });
  app.patch('/model-limits', async c => {
    if (c.get('user')?.role !== 'admin') throw new AppError('permission_denied','只有管理员可修改模型限额。');
    const body: unknown = await c.req.json();
    if (!Value.Check(updateLimits,body)) throw new AppError('invalid_argument','模型限额无效。');
    await postgres().query('SELECT knowpilot.set_knowledge_limits($1,$2,$3)',[body.maxDailyRequests,body.maxDailyTokens,body.expectedRevision]);
    return c.json({version:2,updated:true});
  });
  return app;
}
