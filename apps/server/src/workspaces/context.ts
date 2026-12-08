import { Value } from 'typebox/value';
import {
  AppError, WorkspaceMembershipSchema, WorkspaceSelectionSchema,
  type AuthUser, type WorkspaceMembership,
} from '@knowpilot/shared';

export interface WorkspaceAccessStore {
  membershipFor(userId: string, workspaceId: string): Promise<WorkspaceMembership | null>;
  legacyWorkspaceFor(userId: string): Promise<string | null>;
}

export interface WorkspaceAuthzContext {
  readonly userId: string;
  readonly workspaceId: string;
  readonly membershipRevision: number;
  readonly role: WorkspaceMembership['role'];
}

const trustedContexts = new WeakSet<object>();

function currentMembership(
  membership: WorkspaceMembership | null, userId: string, workspaceId: string,
): WorkspaceMembership {
  if (!membership || !Value.Check(WorkspaceMembershipSchema, membership)
    || membership.userId !== userId || membership.workspaceId !== workspaceId
    || membership.status !== 'active' || membership.workspaceStatus !== 'active') {
    throw new AppError('not_found', '课题组不存在或不可访问。');
  }
  return membership;
}

// The caller supplies a server-resolved session; selection never supplies identity or roles.
export async function resolveWorkspaceContext(
  user: AuthUser | null, selection: unknown, store: WorkspaceAccessStore,
): Promise<WorkspaceAuthzContext> {
  if (!user) throw new AppError('unauthenticated', '请先登录。');
  if (!Value.Check(WorkspaceSelectionSchema, selection)) {
    throw new AppError('invalid_argument', '课题组选择无效。');
  }
  const workspaceId = selection.workspaceId ?? await store.legacyWorkspaceFor(user.id);
  if (!workspaceId) {
    throw new AppError('permission_denied', '请明确选择已加入的课题组。');
  }
  const member = currentMembership(await store.membershipFor(user.id, workspaceId), user.id, workspaceId);
  const context = Object.freeze({
    userId: user.id, workspaceId, membershipRevision: member.revision, role: member.role,
  });
  trustedContexts.add(context);
  return context;
}

export function assertWorkspaceContext(value: unknown): asserts value is WorkspaceAuthzContext {
  if (!value || typeof value !== 'object' || !trustedContexts.has(value)) {
    throw new AppError('permission_denied', '课题组上下文无效。');
  }
}

// This proves current membership only; resource grants, source versions and model consent need their own checks.
export async function revalidateWorkspaceContext(
  context: WorkspaceAuthzContext, store: WorkspaceAccessStore,
): Promise<void> {
  assertWorkspaceContext(context);
  const member = currentMembership(
    await store.membershipFor(context.userId, context.workspaceId), context.userId, context.workspaceId,
  );
  if (member.revision !== context.membershipRevision || member.role !== context.role) {
    throw new AppError('permission_denied', '课题组权限已变化，请重新加载。');
  }
}
