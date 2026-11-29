export const RECORD_FIELDS = ['progress','fact','question','mentorCandidate','nextStep','suggestion'] as const;
export type RecordField = typeof RECORD_FIELDS[number];
export const RECORD_LABELS: Record<RecordField,string> = {
  progress:'科研进展',fact:'实验事实',question:'当前问题',mentorCandidate:'导师要求（学生转述，待导师核实）',nextStep:'后续事项',suggestion:'建议候选',
};
export interface RecordAnchor {
  kind:'submission'|'material'|'history'; sourceId:string; title:string; block:number;
  page:number|null; section:string[]; offset:number; excerpt:string;
}
export interface RecordItem { field:RecordField; text:string; anchor:RecordAnchor|null; review:'需核实'|'摘录已匹配' }
export interface MeetingRecordDraft {
  occurrenceId:string; ownerId:string; sourceVersion:string; revision:number;
  origin:'agent'|'manual'; items:RecordItem[]; updatedAt:string;
}
export interface ConfirmedMeetingVersion {
  id:string;revision:number;actorId:string;actorName:string;reason:string;createdAt:string;withdrawn:string|null;
  items:(RecordItem&{unavailable:boolean})[];
}
export interface ConfirmedMeetingView {canEdit:boolean;versions:ConfirmedMeetingVersion[]}
export interface RecordDraftView {
  sourceVersion:string; draft:MeetingRecordDraft|null; sourceCount:number; truncated:boolean; pendingMaterials:boolean;
  canEdit:boolean; model:string|null; destination:string|null;
}
