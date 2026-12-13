import {Type,type Static} from 'typebox';
import {PlatformIdSchema} from './platform-fields.ts';
import {KnowledgeAnswerSchema} from './knowledge-workflow.ts';

export const ResolveChatSchema=Type.Object({
 requestId:PlatformIdSchema,threadId:Type.Optional(PlatformIdSchema),parentTurnId:Type.Optional(PlatformIdSchema),query:Type.String({minLength:1,maxLength:2000,pattern:'\\S'}),
 sourceIds:Type.Optional(Type.Array(PlatformIdSchema,{minItems:1,maxItems:100,uniqueItems:true})),
 conditions:Type.Optional(Type.Array(Type.String({minLength:1,maxLength:200}),{maxItems:20})),
},{additionalProperties:false});
export type ResolveChat=Static<typeof ResolveChatSchema>;
export const ImportQuickChatSchema=Type.Object({question:Type.String({minLength:1,maxLength:2000}),answer:KnowledgeAnswerSchema},{additionalProperties:false});
export type ChatHistoryKind='quick'|'legacy'|'research'|'generation'|'browser'|'analysis';
export interface ChatHistoryGroup {id:string;title:string;count:number;latestAt:string;latestId:string;kind:ChatHistoryKind}
export interface ChatHistoryItem {id:string;originalId:string;kind:ChatHistoryKind;question:string;preview:string;status:string;createdAt:string;threadId?:string;topicId?:string;runId?:string|null}
export interface ChatHistoryResponse {version:2;items:ChatHistoryItem[];hasMore:boolean}
export interface ChatTurnResult {version:2;turnId:string;threadId:string;answer:Static<typeof KnowledgeAnswerSchema>}
export type QuickChatStreamEvent =
  | {type:'status'; stepId:string; message:string; atMs:number; durationMs?:number}
  | {type:'draft_delta'; delta:string}
  | {type:'verified_final'; result:ChatTurnResult}
  | {type:'failed'; message:string};
