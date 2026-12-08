import { Type, type Static } from 'typebox';
import { ROLES } from './auth.ts';
import { PlatformIdSchema, PlatformRevisionSchema } from './platform-fields.ts';

export const WorkspaceRoleSchema = Type.Enum(ROLES);
export const WorkspaceSchema = Type.Object({
  id: PlatformIdSchema,
  name: Type.String({ minLength: 1, maxLength: 80, pattern: '\\S' }),
  status: Type.Union([Type.Literal('active'), Type.Literal('archived')]),
  revision: PlatformRevisionSchema,
}, { additionalProperties: false });
export type Workspace = Static<typeof WorkspaceSchema>;

// Matching role names do not grant a global account role access to a workspace.
export const WorkspaceMembershipSchema = Type.Object({
  workspaceId: PlatformIdSchema,
  userId: PlatformIdSchema,
  role: WorkspaceRoleSchema,
  status: Type.Union([Type.Literal('active'), Type.Literal('suspended')]),
  workspaceStatus: Type.Union([Type.Literal('active'), Type.Literal('archived')]),
  revision: PlatformRevisionSchema,
}, { additionalProperties: false });
export type WorkspaceMembership = Static<typeof WorkspaceMembershipSchema>;

export const WorkspaceSelectionSchema = Type.Object({
  workspaceId: Type.Optional(PlatformIdSchema),
}, { additionalProperties: false });
export type WorkspaceSelection = Static<typeof WorkspaceSelectionSchema>;

export const ListWorkspacesResponseSchema = Type.Object({
  version: Type.Literal(1),
  workspaces: Type.Array(WorkspaceSchema),
  legacyWorkspaceId: Type.Union([PlatformIdSchema, Type.Null()]),
}, { additionalProperties: false });
export type ListWorkspacesResponse = Static<typeof ListWorkspacesResponseSchema>;
