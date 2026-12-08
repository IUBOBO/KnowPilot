import {Type,type Static} from 'typebox';
import {PlatformIdSchema} from './platform-fields.ts';
import {SourceRefV2Schema} from './sources-v2.ts';

export const KnowledgeDependencySchema=Type.Object({sourceId:PlatformIdSchema,revision:Type.Integer({minimum:1,maximum:2147483647}),contentHash:Type.String({pattern:'^[a-f0-9]{64}$'})},{additionalProperties:false});
export const FaqContentSchema=Type.Object({question:Type.String({minLength:1,maxLength:500}),aliases:Type.Array(Type.String({minLength:1,maxLength:500}),{maxItems:30}),
  answer:Type.String({minLength:1,maxLength:12000}),conditions:Type.Array(Type.String({minLength:1,maxLength:200}),{maxItems:20}),counterexamples:Type.Array(Type.String({minLength:1,maxLength:500}),{maxItems:30})},{additionalProperties:false});
export type FaqContent=Static<typeof FaqContentSchema>;
export const KnowledgeProposalInputSchema=Type.Object({kind:Type.Enum(['wiki','faq']),title:Type.String({minLength:1,maxLength:300}),body:Type.String({minLength:1,maxLength:100000}),faq:Type.Optional(FaqContentSchema),
  evidence:Type.Optional(Type.Array(Type.Object({source:SourceRefV2Schema,title:Type.String(),excerpt:Type.String({minLength:1,maxLength:1000})},{additionalProperties:false}),{maxItems:30})),
  dependencies:Type.Array(KnowledgeDependencySchema,{maxItems:100,uniqueItems:true}),targetSourceId:Type.Optional(PlatformIdSchema),expectedSourceRevision:Type.Optional(Type.Integer({minimum:1,maximum:2147483647}))},{additionalProperties:false});
export type KnowledgeProposalInput=Static<typeof KnowledgeProposalInputSchema>;
export const ModelKnowledgePreviewSchema=Type.Object({kind:Type.Enum(['wiki','faq','answer']),question:Type.String({minLength:1,maxLength:2000}),sourceIds:Type.Array(PlatformIdSchema,{minItems:1,maxItems:100,uniqueItems:true}),
  maxRequests:Type.Integer({minimum:1,maximum:3}),maxTokens:Type.Integer({minimum:4000,maximum:24000})},{additionalProperties:false});
export type ModelKnowledgePreview=Static<typeof ModelKnowledgePreviewSchema>;
export const ConfirmKnowledgeGenerationSchema=Type.Object({consentId:PlatformIdSchema,idempotencyKey:PlatformIdSchema,confirmed:Type.Literal(true)},{additionalProperties:false});
export const KnowledgeProposalSchema=Type.Object({id:PlatformIdSchema,kind:Type.Enum(['wiki','faq']),title:Type.String(),body:Type.String(),faq:Type.Optional(FaqContentSchema),dependencies:Type.Array(KnowledgeDependencySchema),
  evidence:Type.Optional(Type.Array(Type.Object({source:SourceRefV2Schema,title:Type.String(),excerpt:Type.String()},{additionalProperties:false}))),
  targetSourceId:Type.Optional(PlatformIdSchema),expectedSourceRevision:Type.Optional(Type.Integer()),revision:Type.Integer(),state:Type.Enum(['draft','submitted','published','rejected']),ownerId:PlatformIdSchema,updatedAt:Type.String(),publishedSourceId:Type.Union([PlatformIdSchema,Type.Null()])},{additionalProperties:false});
export type KnowledgeProposal=Static<typeof KnowledgeProposalSchema>;
export const KnowledgeAnswerSchema=Type.Object({version:Type.Literal(2),mode:Type.Enum(['faq_direct','rag','evidence_only']),text:Type.String(),
  originRootCount:Type.Optional(Type.Integer({minimum:0})),
  citations:Type.Array(Type.Object({source:SourceRefV2Schema,title:Type.String(),excerpt:Type.String(),verification:Type.Literal('excerpt_matched')},{additionalProperties:false})),diagnostics:Type.Array(Type.String())},{additionalProperties:false});
export type KnowledgeAnswer=Static<typeof KnowledgeAnswerSchema>;
