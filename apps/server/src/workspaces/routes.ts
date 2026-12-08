import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { AppError, WorkspaceRoleSchema, type AuthUser, type ListWorkspacesResponse, type Workspace } from '@knowpilot/shared';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';

const Create=Type.Object({name:Type.String({minLength:1,maxLength:80,pattern:'\\S'})},{additionalProperties:false});
const Add=Type.Object({username:Type.String({minLength:1,maxLength:64}),role:WorkspaceRoleSchema},{additionalProperties:false});
const Update=Type.Object({role:WorkspaceRoleSchema,status:Type.Enum(['active','suspended']),expectedRevision:Type.Integer({minimum:1})},{additionalProperties:false});
type Environment={Variables:{user:AuthUser|null}};

export function workspaceRoutes(db:Db):Hono<Environment> {
  const app=new Hono<Environment>();
  function pg():PgDatabase {if(!(db instanceof PgDatabase))throw new AppError('upstream_unavailable','请先配置已迁移的 PostgreSQL 业务库。');return db;}
  app.use('*',async(c,next)=>{if(!c.get('user'))throw new AppError('unauthenticated','请先登录。');await next();});
  app.get('/workspaces',async c=>{
    const store=pg().postgres;
    const workspaces=await store.query<Workspace & Record<string,unknown>>('SELECT * FROM knowpilot.list_workspaces()');
    const mapping=(await store.query<{workspace_id:string}>('SELECT workspace_id FROM legacy_workspace_mapping WHERE user_id=$1',[c.get('user')!.id]))[0];
    return c.json({version:1,workspaces,legacyWorkspaceId:mapping?.workspace_id??null} satisfies ListWorkspacesResponse);
  });
  app.post('/workspaces',async c=>{
    const body:unknown=await c.req.json();if(!Value.Check(Create,body))throw new AppError('invalid_argument','请填写 1–80 字的课题组名称。');
    const id=randomUUID();await pg().postgres.query('SELECT knowpilot.create_workspace($1,$2)',[id,body.name.trim()]);
    return c.json({version:1,workspaceId:id},201);
  });
  app.use('/workspaces/:workspaceId/*',async(c,next)=>{
    if(pg().postgres.identity()?.workspaceId!==c.req.param('workspaceId'))throw new AppError('not_found','课题组不存在或不可访问。');
    if(c.req.method!=='GET' && pg().postgres.identity()?.role!=='admin')throw new AppError('permission_denied','只有组内管理员可以维护成员。');
    await next();
  });
  app.get('/workspaces/:workspaceId/model-limits',async c=>c.json({version:2,limits:(await pg().postgres.query<{limits:unknown}>('SELECT knowpilot.knowledge_limits() AS limits'))[0]!.limits}));
  app.patch('/workspaces/:workspaceId/model-limits',async c=>{
    const body:unknown=await c.req.json();const schema=Type.Object({maxDailyRequests:Type.Integer({minimum:1,maximum:10000}),maxDailyTokens:Type.Integer({minimum:24000,maximum:100000000}),expectedRevision:Type.Integer({minimum:1})},{additionalProperties:false});
    if(!Value.Check(schema,body))throw new AppError('invalid_argument','模型限额无效。');
    await pg().postgres.query('SELECT knowpilot.set_knowledge_limits($1,$2,$3)',[body.maxDailyRequests,body.maxDailyTokens,body.expectedRevision]);return c.json({version:2,updated:true});
  });
  app.get('/workspaces/:workspaceId/members',async c=>{
    const members=await pg().postgres.query(`SELECT m.user_id AS "userId",u.username,u.display_name AS "displayName",m.role,m.status,m.revision
     FROM workspace_memberships m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.display_name,u.id`,[c.req.param('workspaceId')]);
    return c.json({version:1,members});
  });
  app.post('/workspaces/:workspaceId/members',async c=>{
    const body:unknown=await c.req.json();if(!Value.Check(Add,body))throw new AppError('invalid_argument','请提供账号和组内角色。');
    const target=(await pg().postgres.query<{id:string}>("SELECT id FROM users WHERE username=$1 AND status='active'",[body.username.trim().toLowerCase()]))[0];
    if(!target)throw new AppError('not_found','没有可加入的有效账号。');
    await pg().postgres.query('SELECT knowpilot.add_member($1,$2)',[target.id,body.role]);
    return c.json({version:1,userId:target.id},201);
  });
  app.patch('/workspaces/:workspaceId/members/:userId',async c=>{
    const body:unknown=await c.req.json();if(!Value.Check(Update,body))throw new AppError('invalid_argument','成员修改参数无效。');
    try {
      const rows=await pg().postgres.query<{revision:number}>('SELECT knowpilot.update_membership($1,$2,$3,$4) AS revision',[c.req.param('userId'),body.role,body.status,body.expectedRevision]);
      return c.json({version:1,revision:rows[0]!.revision});
    } catch(error){
      if(error&&typeof error==='object'&&'code' in error&&String(error.code)==='23514')throw new AppError('invalid_argument','不能移除课题组最后一位有效管理员。',{httpStatus:409});
      throw error;
    }
  });
  return app;
}
