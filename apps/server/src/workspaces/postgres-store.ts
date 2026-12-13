import type { WorkspaceMembership } from '@knowpilot/shared';
import type { Postgres } from '../db/postgres.ts';
import type { WorkspaceAccessStore } from './context.ts';

export class PgWorkspaceAccessStore implements WorkspaceAccessStore {
  constructor(private readonly db: Postgres) {}
  async membershipFor(userId: string, workspaceId: string): Promise<WorkspaceMembership | null> {
    // No join to workspaces here: its RLS intentionally requires a selected workspace.
    const rows = await this.db.query<WorkspaceMembership & Record<string, unknown>>(`
      SELECT m.workspace_id AS "workspaceId",m.user_id AS "userId",knowpilot.member_role(m.workspace_id) AS role,m.status,m.revision,
      knowpilot.workspace_status(m.workspace_id) AS "workspaceStatus"
      FROM workspace_memberships m WHERE m.user_id=$1 AND m.workspace_id=$2`, [userId, workspaceId]);
    return rows[0] ?? null;
  }
  async legacyWorkspaceFor(userId: string): Promise<string | null> {
    const rows = await this.db.query<{workspace_id: string}>('SELECT workspace_id FROM legacy_workspace_mapping WHERE user_id=$1', [userId]);
    return rows[0]?.workspace_id ?? null;
  }
}
