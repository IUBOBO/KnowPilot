import {Type,type Static} from 'typebox';
import {DocumentSpanSchema,LocationPrecisionSchema,Sha256Schema,SourceRangeSchema} from './document-ir.ts';
import {SourceRefV2Schema,type SourceRefV2} from './sources-v2.ts';

const id=Type.String({minLength:1,maxLength:200});
export const RagIntentSchema=Type.Enum(['fact','document_summary','comparison','exhaustive','records'] as const);
export type RagIntent=Static<typeof RagIntentSchema>;
export const RagSplitPolicySchema=Type.Object({childTarget:Type.Integer({minimum:64,maximum:384}),childMax:Type.Integer({minimum:64,maximum:384}),childMin:Type.Integer({minimum:0,maximum:383}),parentTarget:Type.Integer({minimum:64,maximum:2000}),parentMax:Type.Integer({minimum:64,maximum:2000}),overlap:Type.Literal(0)},{additionalProperties:false});
export type RagSplitPolicy=Static<typeof RagSplitPolicySchema>;
export const RAG_DEFAULT_SPLIT_POLICY:RagSplitPolicy={childTarget:256,childMax:384,childMin:64,parentTarget:1200,parentMax:2000,overlap:0};
export const RetrievalUnitSchema=Type.Object({
 unitId:id,parseId:id,parentId:id,body:Type.String({minLength:1}),retrievalText:Type.String({minLength:1}),
 ranges:Type.Array(SourceRangeSchema,{minItems:1}),parentRanges:Type.Array(SourceRangeSchema,{minItems:1}),
 spanIds:Type.Array(id),sectionPath:Type.Array(Type.String()),embeddingTokens:Type.Integer({minimum:1}),policyVersion:Type.Literal('parent-child-v1'),
},{additionalProperties:false});
export type RetrievalUnit=Static<typeof RetrievalUnitSchema>;
export const EvidenceReferenceV3Schema=Type.Object({
 version:Type.Literal(3),sourceId:id,workspaceId:id,kind:Type.Enum(['document','wiki','faq'] as const),
 revision:Type.String({pattern:'^[1-9][0-9]*$'}),contentHash:Sha256Schema,
 parseId:Type.Union([id,Type.Null()]),originalSha256:Type.Union([Sha256Schema,Type.Null()]),
 spans:Type.Array(DocumentSpanSchema),quote:Type.String(),precision:LocationPrecisionSchema,
 quoteMatch:Type.Enum(['matched','unmatched','ambiguous'] as const),semanticSupport:Type.Literal('unverified'),historical:Type.Boolean(),
},{additionalProperties:false});
export type EvidenceReferenceV3=Static<typeof EvidenceReferenceV3Schema>;
export const CoverageSchema=Type.Object({
 state:Type.Enum(['complete','partial'] as const),scope:Type.Enum(['relevant_context','section','document','selected_documents'] as const),
 readNodeIds:Type.Array(id),missing:Type.Array(Type.String()),nextCursor:Type.Optional(Type.String()),
},{additionalProperties:false});
export type EvidenceCoverage=Static<typeof CoverageSchema>;
export const EvidenceBundleSchema=Type.Object({
 version:Type.Literal(3),id,source:SourceRefV2Schema,reference:EvidenceReferenceV3Schema,title:Type.String(),
 parentId:id,matchedUnitIds:Type.Array(id),
 segments:Type.Array(Type.Object({role:Type.Enum(['hit','parent','definition','exception','table_header','footnote','formula_variable','caption'] as const),text:Type.String(),ranges:Type.Array(SourceRangeSchema),spanIds:Type.Array(id),required:Type.Boolean()},{additionalProperties:false})),
 text:Type.String(),requiredContext:Type.Array(id),coverage:CoverageSchema,
 tokens:Type.Integer({minimum:0}),countType:Type.Enum(['actual','estimated'] as const),truncated:Type.Boolean(),originRootIds:Type.Array(Type.String()),
 reusedContext:Type.Optional(Type.Array(Type.Object({range:SourceRangeSchema,bundleId:id},{additionalProperties:false}))),
 warnings:Type.Optional(Type.Array(Type.String({maxLength:2000}),{maxItems:20})),
},{additionalProperties:false});
export type EvidenceBundle=Static<typeof EvidenceBundleSchema>;
export interface RagDiagnostics {
 candidateOrders?:{rrf:{sourceId:string;unitId:string}[];ranked:{sourceId:string;unitId:string}[]};
 profileVersion:string;intent:RagIntent;actualRanking:'cross_encoder'|'rrf'|'rrf_fallback';rankingReason?:string;
 bm25Candidates:number;denseCandidates:number;fusedCandidates:number;rerankedCandidates:number;
 scopePartial:boolean;scopeMissingIndex?:boolean;scopeCursor?:string;timings:Record<string,number>;
 rerankWindows?:{unitId:string;start:number;end:number;pairTokens:number;truncated:boolean}[];
}

/** Existing refs retain their original identity; cross-page v3 ranges need distinct page projections. */
export function legacyPageProjections(reference:EvidenceReferenceV3,projections:readonly SourceRefV2[]):SourceRefV2[]{
 const pages=new Set(reference.spans.flatMap(s=>s.pageIndex===null?[]:[s.pageIndex+1]));
 const ids=new Set<string>();
 return projections.filter(ref=>{
  if(ref.sourceId!==reference.sourceId||ref.workspaceId!==reference.workspaceId||ref.revision!==reference.revision||ref.contentHash!==reference.contentHash)return false;
  if(ref.kind==='document'){
   if(ref.locator.page!==null&&!pages.has(ref.locator.page))return false;
   if(pages.size>1&&ref.locator.page===null)return false;
   if(ids.has(ref.locator.chunkId))throw Error('Compatibility projection reuses a chunk identity');ids.add(ref.locator.chunkId);
  }
  return true;
 });
}
