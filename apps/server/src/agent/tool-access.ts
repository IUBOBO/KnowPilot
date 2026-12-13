import { setTimeout as delay } from 'node:timers/promises';
import { AppError, hasPermission, type AuthUser, type Permission } from '@knowpilot/shared';
import { canReadSubmissions, canReadPatents } from '../auth/scope.ts';
import type { Db } from '../db/index.ts';
import { currentUser } from '../research/sources.ts';

const permissions: Record<string, Permission> = {
  retrieve: 'knowledge.read', retrieve_evidence: 'knowledge.read', read_paper: 'knowledge.read',
  read_section: 'knowledge.read', read_document: 'knowledge.read',
  probe_dataset: 'code.read', query_journal: 'journal.read',
  query_people: 'people.read', query_theses: 'thesis.read',
};

export async function authorizeTool(db: Db, expected: AuthUser | null, name: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!expected) return; // CLI / offline verification callers have no workspace session.
  const fresh = await currentUser(db, expected.id);
  const allowed = name === 'query_submissions' ? canReadSubmissions(fresh.role)
    : name === 'query_patents' ? canReadPatents(fresh.role) : hasPermission(fresh.role, permissions[name] ?? 'chat.use');
  if (fresh.role !== expected.role || fresh.groupId !== expected.groupId || !allowed) {
    throw new AppError('permission_denied', '工具调用前身份或资料权限已变化，请重新打开任务。');
  }
  signal.throwIfAborted();
}

/** Only retry a transient read before it returned evidence. The caller charges each physical attempt. */
export async function retryRead<T>(
  read: () => Promise<T>,
  beforeRetry: () => Promise<void>,
  signal: AbortSignal,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof AppError) || !['upstream_unavailable', 'rate_limited'].includes(error.code)) throw error;
    signal.throwIfAborted();
    await delay(error.retryDelayMs ?? 250, undefined, { signal });
    await beforeRetry();
    signal.throwIfAborted();
    return read();
  }
}
