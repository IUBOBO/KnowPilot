import {MATERIALS} from './documents.ts';
import { Type,type Static } from 'typebox';
import { SourceKindV2Schema,SourceRefV2Schema } from './sources-v2.ts';
import { PlatformIdSchema,SourceRevisionSchema } from './platform-fields.ts';

export const KnowledgeSourceSummarySchema=Type.Object({
  id:PlatformIdSchema,workspaceId:PlatformIdSchema,kind:SourceKindV2Schema,title:Type.String({minLength:1,maxLength:500}),
  revision:SourceRevisionSchema,state:Type.Enum(['draft','published','withdrawn','deleted']),visibility:Type.Enum(['private','workspace']),
  pendingRevision:Type.Union([SourceRevisionSchema,Type.Null()]),indexState:Type.Enum(['ready','pending','failed','partial','unindexed']),
  grounded:Type.Boolean(),hasSearchIndex:Type.Optional(Type.Boolean()),canEdit:Type.Boolean(),canDelete:Type.Optional(Type.Boolean()),updatedAt:Type.String(),
  directoryId:Type.Optional(Type.Union([PlatformIdSchema,Type.Null()])),organizationRevision:Type.Optional(Type.Integer({minimum:1})),
  ownerId:Type.Optional(PlatformIdSchema), material:Type.Optional(Type.Union([Type.Enum(MATERIALS),Type.Null()])),
},{additionalProperties:false});
export type KnowledgeSourceSummary=Static<typeof KnowledgeSourceSummarySchema>;
export const ReadKnowledgeSourceSchema=Type.Object({version:Type.Literal(2),source:SourceRefV2Schema,history:Type.Optional(Type.Boolean())},{additionalProperties:false});
export const ListKnowledgeSourcesResponseSchema=Type.Object({version:Type.Literal(2),sources:Type.Array(KnowledgeSourceSummarySchema),total:Type.Integer({minimum:0})},{additionalProperties:false});
export type ListKnowledgeSourcesResponse=Static<typeof ListKnowledgeSourcesResponseSchema>;

const Count = Type.Integer({minimum:0});
export const KnowledgeSourcePageSchema = Type.Object({
  ...ListKnowledgeSourcesResponseSchema.properties,
  page:Type.Integer({minimum:1}),
  counts:Type.Object({all:Count, document:Count}, {additionalProperties:false}),
}, {additionalProperties:false});
export type KnowledgeSourcePage = Static<typeof KnowledgeSourcePageSchema>;
