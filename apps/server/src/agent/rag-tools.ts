import type {AgentTool} from '@earendil-works/pi-agent-core';
import {Value} from 'typebox/value';
import {Type,type Static} from './tool-schema.ts';
import {AppError} from '@knowpilot/shared';
import {createRetrieveTool,type RetrieveToolDeps,type RetrieveDetails} from './tools.ts';
import {readRagKnowledge} from './rag-knowledge.ts';

export const RETRIEVE_EVIDENCE_TOOL='retrieve_evidence';
export const READ_SECTION_TOOL='read_section';
export const READ_DOCUMENT_TOOL='read_document';
const evidenceId=Type.String({pattern:'^E[1-9][0-9]*$',maxLength:30});
const retrieveSchema=Type.Object({query:Type.String({minLength:1,maxLength:2000}),within_evidence_id:Type.Optional(evidenceId),limit:Type.Optional(Type.Integer({minimum:1,maximum:12})),mode:Type.Optional(Type.Union([Type.Literal('keyword'),Type.Literal('semantic'),Type.Literal('hybrid')]))},{additionalProperties:false});
const sectionSchema=Type.Object({evidence_id:evidenceId,section_id:Type.Optional(Type.String({minLength:1,maxLength:200})),section_title:Type.Optional(Type.String({minLength:1,maxLength:500})),cursor:Type.Optional(Type.String({maxLength:4096}))},{additionalProperties:false});
const documentSchema=Type.Object({evidence_id:evidenceId,cursor:Type.Optional(Type.String({maxLength:4096}))},{additionalProperties:false});

export function createRetrieveEvidenceTool(deps:RetrieveToolDeps):AgentTool<typeof retrieveSchema,RetrieveDetails>{
 const legacy=createRetrieveTool(deps);
 return {name:RETRIEVE_EVIDENCE_TOOL,label:'查找并分析知识',description:'联合检索FAQ、Wiki及原始文档；自动补齐父段、条件和例外，返回实际覆盖和可引用原文。检索片段不能代表全文。',parameters:retrieveSchema,execute:async(id,params,signal)=>{if(!Value.Check(retrieveSchema,params))throw new AppError('invalid_argument','查找参数无效。');return legacy.execute(id,params,signal);}};
}
export function createReadSectionTool(deps:RetrieveToolDeps):AgentTool<typeof sectionSchema,RetrieveDetails>{
 return {name:READ_SECTION_TOOL,label:'阅读资料章节',description:'读取已定位资料的真实章节或当前父段及必要条件。使用宿主返回的section_id/完整章节名，cursor继续同一范围；不重新搜索整库。返回partial时继续读或明确局限。',parameters:sectionSchema,execute:async(_id,params,signal)=>{if(!Value.Check(sectionSchema,params))throw new AppError('invalid_argument','章节读取参数无效。');return readRagKnowledge(deps,{evidenceId:params.evidence_id,mode:'section',...(params.section_id?{sectionId:params.section_id}:{}),...(params.section_title?{sectionTitle:params.section_title}:{}),...(params.cursor?{cursor:params.cursor}:{}),...(signal?{signal}:{})});}};
}
export function createReadDocumentTool(deps:RetrieveToolDeps):AgentTool<typeof documentSchema,RetrieveDetails>{
 return {name:READ_DOCUMENT_TOOL,label:'继续阅读资料',description:'只在宿主已记录整文阅读授权时使用。每批读取不超过4000估算token，按返回cursor连续读取；实际未读范围由宿主计算，不能自报全文完成。',parameters:documentSchema,execute:async(_id,params,signal)=>{if(!Value.Check(documentSchema,params))throw new AppError('invalid_argument','连续读取参数无效。');return readRagKnowledge(deps,{evidenceId:params.evidence_id,mode:'document',...(params.cursor?{cursor:params.cursor}:{}),...(signal?{signal}:{})});}};
}
export function createRagKnowledgeTools(deps:RetrieveToolDeps){return [createRetrieveEvidenceTool(deps),createReadSectionTool(deps),createReadDocumentTool(deps)] as const;}
