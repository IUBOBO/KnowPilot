import type {ResearchTaskState} from './research-tasks.ts';

export const ACHIEVEMENT_TYPES=['未分类','实验','论文','代码','其他'] as const;
export type AchievementType=typeof ACHIEVEMENT_TYPES[number];
export const HISTORY_TASK_STATES:Record<ResearchTaskState,string>={open:'待开始',in_progress:'进行中',blocked:'阻塞',reported:'学生报告完成',accepted:'导师已验收',cancelled:'已取消'};
export interface HistoryEvent {id:string;kind:'meeting'|'record'|'feedback'|'task'|'progress'|'question';at:string;title:string;detail:string;href:string|null}
export interface HistoryMetric {label:string;unit:string;numerator:string[];denominator:string[]|null;definition:string}
export interface HistoryQuestion {key:string;text:string;source:string;track:string|null;status:'持续'|'已解决'|null;revision:number}
export interface HistoryAchievement {url:string;type:AchievementType;sources:string[];revision:number}
export interface ResearchHistory {
  trend:{month:string;progress:string[];feedback:string[];artifacts:string[];questions:{持续:string[];已解决:string[]};states:Partial<Record<ResearchTaskState,string[]>>}[];
  from:string;to:string;observedAt:string;canEdit:boolean;timeline:string[];sources:HistoryEvent[];
  metrics:HistoryMetric[];questions:HistoryQuestion[];achievements:HistoryAchievement[];
}
