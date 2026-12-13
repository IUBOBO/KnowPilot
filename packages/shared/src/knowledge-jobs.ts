import { Type, type Static } from 'typebox';
import { KnowledgeAnswerSchema } from './knowledge-workflow.ts';
import { PlatformIdSchema } from './platform-fields.ts';

export const KnowledgeJobV2Schema = Type.Object({
  id: PlatformIdSchema,
  kind: Type.Literal('answer'),
  status: Type.Enum(['queued', 'running', 'completed', 'failed', 'cancelled']),
  progress: Type.Integer({minimum: 0, maximum: 100}),
  cancelRequested: Type.Boolean(),
  errorCode: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  result: Type.Union([KnowledgeAnswerSchema, Type.Null()]),
}, {additionalProperties: false});
export type KnowledgeJobV2 = Static<typeof KnowledgeJobV2Schema>;
export type KnowledgeJobResponse = {version: 2; job: KnowledgeJobV2};
