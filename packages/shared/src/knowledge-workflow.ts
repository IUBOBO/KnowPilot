import {Type,type Static} from 'typebox';
import {PlatformIdSchema} from './platform-fields.ts';
import {SourceRefV2Schema} from './sources-v2.ts';
import {KnowledgeSourceSummarySchema} from './knowledge-base.ts';

export const KnowledgeDependencySchema=Type.Object({sourceId:PlatformIdSchema,revision:Type.Integer({minimum:1,maximum:2147483647}),contentHash:Type.String({pattern:'^[a-f0-9]{64}$'})},{additionalProperties:false});
export const ModelKnowledgePreviewSchema=Type.Object({kind:Type.Literal('answer'),question:Type.String({minLength:1,maxLength:2000}),sourceIds:Type.Array(PlatformIdSchema,{minItems:1,maxItems:100,uniqueItems:true}),
  maxRequests:Type.Integer({minimum:1,maximum:3}),maxTokens:Type.Integer({minimum:4000,maximum:24000})},{additionalProperties:false});
export type ModelKnowledgePreview=Static<typeof ModelKnowledgePreviewSchema>;
export const ConfirmKnowledgeGenerationSchema=Type.Object({consentId:PlatformIdSchema,idempotencyKey:PlatformIdSchema,confirmed:Type.Literal(true)},{additionalProperties:false});
const elapsed = Type.Integer({minimum:0});
const ChatTimingSchema = Type.Object({
  startedAt:Type.String(), durationMs:elapsed,
  steps:Type.Array(Type.Object({
    stepId:Type.String(), message:Type.String(), atMs:elapsed, durationMs:elapsed,
  },{additionalProperties:false}),{maxItems:32}),
},{additionalProperties:false});
export const KnowledgeAnswerSchema=Type.Object({version:Type.Literal(2),mode:Type.Enum(['faq_direct','rag','evidence_only']),text:Type.String(),
  timing:Type.Optional(ChatTimingSchema),
  catalog:Type.Optional(Type.Object({
    total:Type.Integer({minimum:0}),
    items:Type.Array(Type.Object({
      sourceId:PlatformIdSchema,title:KnowledgeSourceSummarySchema.properties.title,
      material:KnowledgeSourceSummarySchema.properties.material,state:KnowledgeSourceSummarySchema.properties.state,
      grounded:Type.Boolean(),
    },{additionalProperties:false}),{maxItems:10}),
  },{additionalProperties:false})),
  paperComparison:Type.Optional(Type.Array(Type.Object({
    sourceCitation:Type.Integer({minimum:0}),cells:Type.Array(Type.Union([Type.Integer({minimum:0}),Type.Null()]),{minItems:3,maxItems:3}),
  },{additionalProperties:false}),{minItems:2,maxItems:4})),
  originRootCount:Type.Optional(Type.Integer({minimum:0})),
  citations:Type.Array(Type.Object({source:SourceRefV2Schema,title:Type.String(),excerpt:Type.String(),verification:Type.Literal('excerpt_matched')},{additionalProperties:false})),diagnostics:Type.Array(Type.String())},{additionalProperties:false});
export type KnowledgeAnswer=Static<typeof KnowledgeAnswerSchema>;
