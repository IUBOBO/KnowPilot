import { randomUUID } from 'node:crypto';
import { AppError, type SourceObjection } from '@knowpilot/shared';
import type { PgDatabase } from '../db/pg-database.ts';
import { assertSourceVersionReadable, historyDependenciesReadable } from '../retrieval/history-dependencies.ts';

function message(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 1000) {
    throw new AppError('invalid_argument', '请填写 1 至 1000 字的说明。');
  }
  return value.trim();
}

const missing = () => new AppError('not_found', '资料或质疑不存在，或已不可访问。');

async function document(db: PgDatabase, id: string) {
  const [source] = await db.postgres.query<{current_revision:number; is_owner:boolean}>(`
    SELECT current_revision, owner_id=knowpilot.current_user_id() AS is_owner
    FROM platform_sources WHERE id=$1 AND workspace_id=knowpilot.current_workspace_id()
      AND kind='document' AND state='published' AND knowpilot.can_read_source(id)`, [id]);
  if (!source) throw missing();
  await assertSourceVersionReadable(db, id, source.current_revision);
  return source;
}

const READ = `
  SELECT o.id, o.source_id AS "sourceId", o.revision, u.display_name AS "reporterName",
    o.reason, o.response, o.created_at AS "createdAt", o.resolved_at AS "resolvedAt"
  FROM source_objections o JOIN users u ON u.id=o.reporter_id`;

export async function listObjections(db: PgDatabase, sourceId: string) {
  return db.transaction(async () => {
    const source = await document(db, sourceId);
    const items = await db.postgres.query<SourceObjection>(READ + ' WHERE o.source_id=$1 ORDER BY o.created_at DESC,o.id', [sourceId]);
    const allowed = new Set([source.current_revision]);
    for (const revision of new Set(items.map(item => item.revision))) {
      if (!allowed.has(revision) && await historyDependenciesReadable(db, sourceId, String(revision))) allowed.add(revision);
    }
    return items.filter(item => allowed.has(item.revision));
  });
}

export async function raiseObjection(db: PgDatabase, id: string, revision: number, rawReason: unknown, key:unknown) {
  const reason = message(rawReason);
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(key)) throw new AppError('invalid_argument','缺少有效的请求标识。');
  return db.transaction(async () => {
    const source = await document(db, id);
    if (source.is_owner) throw new AppError('invalid_argument', '只能对其他成员的资料提出质疑。');
    const receipt = async () => {
      const [item] = await db.postgres.query<SourceObjection>(READ + ` WHERE o.workspace_id=knowpilot.current_workspace_id()
        AND o.reporter_id=knowpilot.current_user_id() AND o.request_key=$1`, [key]);
      if (item && (item.sourceId!==id || item.revision!==revision || item.reason!==reason))
        throw new AppError('invalid_argument','同一请求标识已用于其他质疑。',{httpStatus:409});
      if (item) await assertSourceVersionReadable(db,id,revision);
      return item;
    };
    const previous = await receipt();
    if (previous) return previous;
    if (source.current_revision !== revision) throw new AppError('invalid_argument', '资料版本已变更，请核对当前版本后再提交。', {httpStatus:409});
    await db.postgres.query(`INSERT INTO source_objections(id,workspace_id,source_id,revision,reporter_id,reason,request_key)
      VALUES($1,knowpilot.current_workspace_id(),$2,$3,knowpilot.current_user_id(),$4,$5)
      ON CONFLICT (workspace_id,reporter_id,request_key) DO NOTHING`, [randomUUID(),id,revision,reason,key]);
    const item = await receipt();
    if (!item) throw new AppError('invalid_argument','记录已变化，请刷新。',{httpStatus:409});
    return item;
  });
}

export async function resolveObjection(db: PgDatabase, id: string, objectionId: string, rawResponse: unknown) {
  const response = message(rawResponse);
  return db.transaction(async () => {
    const source = await document(db, id);
    if (!source.is_owner) throw missing();
    const where = ' WHERE o.source_id=$1 AND o.id=$2';
    const params = [id,objectionId];
    const [item] = await db.postgres.query<SourceObjection>(READ + where, params);
    if (!item) throw missing();
    await assertSourceVersionReadable(db,id,item.revision);
    if (item.resolvedAt !== null) {
      if (item.response !== response) throw new AppError('invalid_argument','这条质疑已处理。',{httpStatus:409});
      return item;
    }
    await db.postgres.query('UPDATE source_objections o SET response=$3,resolved_at=now()' + where + ' AND o.resolved_at IS NULL', [...params,response]);
    const [updated] = await db.postgres.query<SourceObjection>(READ + where, params);
    if (updated?.response !== response) throw new AppError('invalid_argument','质疑已由其他操作处理，请刷新。',{httpStatus:409});
    return updated;
  });
}
