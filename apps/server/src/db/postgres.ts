import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, type PoolClient, type PoolConfig, type QueryResultRow } from 'pg';
import type { AuthUser } from '@knowpilot/shared';
import { AppError } from '@knowpilot/shared';
import { assertWorkspaceContext, type WorkspaceAuthzContext } from '../workspaces/context.ts';

type Execution = { identity?: WorkspaceAuthzContext; sessionUserId?: string; client?: PoolClient };

/** Every transaction owns one checked-out connection, including nested repositories. */
export class Postgres {
  readonly pool: Pool;
  private readonly execution = new AsyncLocalStorage<Execution>();
  private cliIdentity:WorkspaceAuthzContext|undefined;
  /** Only a dedicated offline CLI connection may opt into a validated, explicit operator identity. */
  setCliIdentity(identity:WorkspaceAuthzContext):void{assertWorkspaceContext(identity);if(this.cliIdentity||this.execution.getStore())throw new Error('CLI identity already configured');this.cliIdentity=identity;}

  constructor(config: PoolConfig) {
    this.pool = new Pool({ max: 6, idleTimeoutMillis: 15_000, connectionTimeoutMillis: 5_000, ...config });
    this.pool.on('error', () => console.error('PostgreSQL 空闲连接中断；后续操作将重新连接。'));
  }

  withIdentity<T>(identity: WorkspaceAuthzContext, operation: () => Promise<T>): Promise<T> {
    assertWorkspaceContext(identity);
    if (this.execution.getStore()?.client) throw new Error('Cannot change identity inside a transaction');
    return this.execution.run({ identity }, operation);
  }

  identity(): WorkspaceAuthzContext | undefined { return this.execution.getStore()?.identity??this.cliIdentity; }
  inTransaction(): boolean { return !!this.execution.getStore()?.client; }

  // Call only after server-side session verification; this grants membership lookup, not tenant access.
  withSession<T>(user: AuthUser, operation: () => Promise<T>): Promise<T> {
    if (this.execution.getStore()?.client) throw new Error('Cannot change session inside a transaction');
    return this.execution.run({ sessionUserId: user.id }, operation);
  }

  async transaction<T>(operation: (client: PoolClient) => Promise<T>, isolation: 'read committed'|'serializable' = 'read committed'): Promise<T> {
    if(!this.execution.getStore()&&this.cliIdentity)return this.withIdentity(this.cliIdentity,()=>this.transaction(operation,isolation));
    const existing = this.execution.getStore();
    if (existing?.client) {
      const savepoint = `nested_${crypto.randomUUID().replaceAll('-', '')}`;
      await existing.client.query(`SAVEPOINT ${savepoint}`);
      try {
        const result = await operation(existing.client);
        await existing.client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        await existing.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        throw error;
      }
    }
    const client = await this.pool.connect();
    try {
      await client.query(isolation === 'serializable' ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN');
      if (existing?.identity) {
        const { workspaceId, userId } = existing.identity;
        await client.query("SELECT set_config('knowpilot.workspace_id',$1,true), set_config('knowpilot.user_id',$2,true)", [workspaceId, userId]);
        if(existing.identity===this.cliIdentity){const membership=(await client.query("SELECT knowpilot.member_role(workspace_id) AS role,revision FROM workspace_memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active'",[workspaceId,userId])).rows[0];if(membership?.role!=='admin'||membership.revision!==existing.identity.membershipRevision)throw new AppError('permission_denied','CLI 操作者的课题组权限已变化。');}
      } else if (existing?.sessionUserId) {
        await client.query("SELECT set_config('knowpilot.user_id',$1,true)", [existing.sessionUserId]);
      }
      const result = await this.execution.run({ ...existing, client }, () => operation(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if(error && typeof error==='object' && 'code' in error && ['40001','40P01'].includes(String(error.code))) {
        throw new AppError('invalid_argument','数据已被其他操作更新，请重新读取后重试。',{httpStatus:409});
      }
      if(error && typeof error==='object' && 'code' in error && String(error.code)==='42501') {
        throw new AppError('permission_denied','当前账号没有执行此操作的权限。');
      }
      throw error;
    } finally { client.release(); }
  }

  async query<R extends QueryResultRow = QueryResultRow>(sql: string, params: readonly unknown[] = []): Promise<R[]> {
    if(!this.execution.getStore()&&this.cliIdentity)return this.withIdentity(this.cliIdentity,()=>this.query<R>(sql,params));
    const current = this.execution.getStore();
    if (current?.client) return (await current.client.query<R>(sql, [...params])).rows;
    if (current?.identity || current?.sessionUserId) return this.transaction(async client => (await client.query<R>(sql, [...params])).rows);
    return (await this.pool.query<R>(sql, [...params])).rows;
  }

  async close(): Promise<void> { await this.pool.end(); }
}
