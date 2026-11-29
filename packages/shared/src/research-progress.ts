import type {ResearchTaskState} from './research-tasks.ts';
export interface ProgressTaskChoice {id:string;title:string;state:ResearchTaskState}
export interface ResearchProgressCycle { seriesId:string; sequence:number; title:string; startsAt:string; endsAt:string }
export interface ResearchProgressOption {id:string; title:string; ownerId:string; ownerName:string; relationship:'owner'|'mentor'; history:number[]; cycle:ResearchProgressCycle|null}
export interface ResearchProgressMaterial {id:string;name:string;bytes:number;status:'queued'|'processing'|'ready'|'failed';error:string|null}
export interface ProgressAnalysisItem {kind:'summary'|'possible-conflict'|'related';source:string;excerpt:string}
export interface ResearchProgressEntry {
  id:string;revision:number;state:'visible'|'withdrawn';createdAt:string;updatedAt:string;text:string;
  links:string[];taskIds:string[];linkedTasks:ProgressTaskChoice[];versions:{revision:number;createdAt:string}[];materials:ResearchProgressMaterial[];
  analysis:{summary:string;createdAt:string}|null
}
export interface ResearchProgressView {
  canWrite:boolean;canWithdraw:boolean;cycle:ResearchProgressCycle|null;updates:ResearchProgressEntry[];taskOptions:ProgressTaskChoice[]
}
