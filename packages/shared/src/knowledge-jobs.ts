import { Type, type Static } from 'typebox';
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
