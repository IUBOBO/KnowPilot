import { Type, type Static } from 'typebox';
import { KnowledgeAnswerSchema } from './knowledge-workflow.ts';
import { PlatformIdSchema, PlatformRevisionSchema } from './platform-fields.ts';

const job = {
  version: Type.Literal(1), id: PlatformIdSchema, requestId: PlatformIdSchema,
  kind: Type.Union([Type.Literal('wiki_generation'), Type.Literal('faq_generation')]),
  revision: PlatformRevisionSchema,
};

// completed means a candidate exists, never that formal knowledge was published.
export const KnowledgeJobReceiptV1Schema = Type.Union([
  Type.Object({
    ...job, status: Type.Literal('completed'), progress: Type.Literal(100),
    retryable: Type.Literal(false), proposalId: PlatformIdSchema,
  }, { additionalProperties: false }),
  Type.Object({
    ...job,
    status: Type.Union([
      Type.Literal('queued'), Type.Literal('running'), Type.Literal('failed'), Type.Literal('cancelled'),
    ]),
    progress: Type.Integer({ minimum: 0, maximum: 100 }), retryable: Type.Boolean(),
    reason: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  }, { additionalProperties: false }),
]);
export type KnowledgeJobReceiptV1 = Static<typeof KnowledgeJobReceiptV1Schema>;

export const KnowledgeJobV2Schema = Type.Object({
  id: PlatformIdSchema,
  kind: Type.Enum(['wiki', 'faq', 'answer']),
  status: Type.Enum(['queued', 'running', 'completed', 'failed', 'cancelled']),
  progress: Type.Integer({minimum: 0, maximum: 100}),
  cancelRequested: Type.Boolean(),
  errorCode: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  result: Type.Union([KnowledgeAnswerSchema, Type.Object({proposalId: PlatformIdSchema}), Type.Null()]),
}, {additionalProperties: false});
export type KnowledgeJobV2 = Static<typeof KnowledgeJobV2Schema>;
export type KnowledgeJobResponse = {version: 2; job: KnowledgeJobV2};
