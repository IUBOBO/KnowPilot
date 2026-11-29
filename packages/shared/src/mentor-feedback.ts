export interface FeedbackSource {
  key:string; kind:'material'|'transcript'; title:string; speaker:string; text:string;
  materialId:string|null; block:number; page:number|null; section:string[]; offset:number;
}
export interface FeedbackRevision {
  id:string; revision:number; text:string; reason:string; createdAt:string; confirmedBy:string;
}
export interface MentorFeedback {
  id:string; authorId:string; authorName:string; sourceType:'manual'|'material'|'transcript';
  status:'pending'|'rejected'|'confirmed'; source:FeedbackSource|null; candidate:string|null; candidateOffset:number|null;
  rejection:string|null; versions:FeedbackRevision[];
}
export interface FeedbackView {
  canWrite:boolean; speaker:string; model:string|null; destination:string|null;
  sources:FeedbackSource[]; entries:MentorFeedback[];
}
