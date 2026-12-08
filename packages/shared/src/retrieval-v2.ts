import { Type, type Static } from 'typebox';
import { SEARCH_MAX_LIMIT } from './search.ts';
import { SEARCH_MODES } from './documents.ts';
import { PlatformIdSchema, SourceRevisionSchema } from './platform-fields.ts';
import { SourceKindV2Schema, SourceRefV2Schema } from './sources-v2.ts';

const strategy = Type.Enum([...SEARCH_MODES, 'structured'] as const);

export const RetrievalRequestV2Schema = Type.Object({
  version: Type.Literal(2),
  workspaceId: PlatformIdSchema,
  query: Type.String({ minLength: 1, maxLength: 2000, pattern: '\\S' }),
  limit: Type.Integer({ minimum: 1, maximum: SEARCH_MAX_LIMIT }),
  sourceKinds: Type.Optional(Type.Array(SourceKindV2Schema, { minItems: 1, maxItems: 4, uniqueItems: true })),
  sourceIds: Type.Optional(Type.Array(PlatformIdSchema, {minItems:1,maxItems:1000,uniqueItems:true})),
  sourceRefs: Type.Optional(Type.Array(SourceRefV2Schema, { minItems: 1, maxItems: 1000 })),
  requestedStrategy: strategy,
}, { additionalProperties: false });
export type RetrievalRequestV2 = Static<typeof RetrievalRequestV2Schema>;

export const RetrievalHitV2Schema = Type.Object({
  source: SourceRefV2Schema,
  title: Type.String({ minLength: 1, maxLength: 500 }),
  excerpt: Type.String({ minLength: 1, maxLength: 8000 }),
  score: Type.Number(),
  originRootIds: Type.Optional(Type.Array(Type.String({minLength:1,maxLength:256}),{uniqueItems:true})),
  matchedBy: Type.Array(Type.Union([
    Type.Literal('dense'), Type.Literal('bm25'), Type.Literal('structured'),
  ]), { minItems: 1, maxItems: 3, uniqueItems: true }),
}, { additionalProperties: false });
export type RetrievalHitV2 = Static<typeof RetrievalHitV2Schema>;

const diagnostic = Type.Union([
  Type.Literal('index_unavailable'), Type.Literal('index_stale'),
  Type.Literal('vector_unavailable'), Type.Literal('bm25_unavailable'),
  Type.Literal('rerank_fallback'), Type.Literal('source_changed'),
]);
const result = {
  version: Type.Literal(2), queryId: PlatformIdSchema,
  requestedStrategy: strategy, scopeRevision: SourceRevisionSchema, corpusVersion: SourceRevisionSchema,
  originRootCount: Type.Optional(Type.Integer({minimum:0})),
};
export const RetrievalResultV2Schema = Type.Union([
  Type.Object({
    ...result, state: Type.Literal('ok'), actualStrategy: strategy,
    hits: Type.Array(RetrievalHitV2Schema, { minItems: 1, maxItems: SEARCH_MAX_LIMIT }),
    diagnostics: Type.Array(diagnostic, { maxItems: 0 }),
  }, { additionalProperties: false }),
  Type.Object({
    ...result, state: Type.Literal('empty'), actualStrategy: strategy,
    hits: Type.Array(RetrievalHitV2Schema, { maxItems: 0 }),
    diagnostics: Type.Array(diagnostic, { maxItems: 0 }),
  }, { additionalProperties: false }),
  Type.Object({
    ...result, state: Type.Literal('partial'), actualStrategy: strategy,
    hits: Type.Array(RetrievalHitV2Schema, { maxItems: SEARCH_MAX_LIMIT }),
    diagnostics: Type.Array(diagnostic, { minItems: 1, uniqueItems: true }),
  }, { additionalProperties: false }),
  Type.Object({
    ...result, state: Type.Literal('unavailable'), actualStrategy: Type.Null(),
    hits: Type.Array(RetrievalHitV2Schema, { maxItems: 0 }),
    diagnostics: Type.Array(diagnostic, { minItems: 1, uniqueItems: true }),
  }, { additionalProperties: false }),
]);
export type RetrievalResultV2 = Static<typeof RetrievalResultV2Schema>;
