export type ResearchTaskState='open'|'in_progress'|'blocked'|'reported'|'accepted'|'cancelled';
export const RESEARCH_TASK_ACTIONS={start:'开始或恢复',block:'标记阻塞',report:'学生报告完成',accept:'导师验收',revise:'要求继续修改',defer:'调整截止日期',cancel:'取消任务',reopen:'重新打开',note:'添加备注'} as const;
export type ResearchTaskAction=keyof typeof RESEARCH_TASK_ACTIONS;
export type TaskSourceRef={kind:'feedback'|'record';occ:string;version:string;feedbackId?:string;feedbackVersion?:string;index?:number};
export interface ResearchTaskCandidate {source:TaskSourceRef;label:string;text:string;linkedTask:string|null}
export interface ResearchTaskEvent {revision:number;action:string;actor:string;at:string;note:string;due:string|null;state:ResearchTaskState;file:string|null}
export interface ResearchTaskRow {id:string;title:string;state:ResearchTaskState;revision:number;due:string|null;created:string;events:ResearchTaskEvent[];sources:{label:string;text:string|null;occ:string|null;version:string|null}[];actions:ResearchTaskAction[]}
export interface TaskSubject {groupId:string;groupName:string;owner:string;name:string;active:boolean}
export interface TasksView {canWrite:boolean;tasks:ResearchTaskRow[];candidates:ResearchTaskCandidate[]}
