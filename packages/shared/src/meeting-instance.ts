import type { MeetingOccurrence } from './meeting-schedule.ts';
export interface MeetingInstance extends MeetingOccurrence {
  groupId: string; title: string; timeZone: string; managing: boolean; submissionOpen: boolean; canSubmit: boolean;
}
export interface MeetingParticipant { userId: string; name: string; included: boolean; origin: 'migration' | 'generated' | 'invited' }
export interface MeetingPerson { id: string; name: string }
export interface MeetingGroupConfiguration {
  users: (MeetingPerson & {role: string; member: number; creator: number})[];
  series: {id:string;title:string}[]; mentors:{mentor:string;student:string}[]; managers:{series:string;user:string}[];
}
export interface MeetingInstanceDetail {
  meeting: MeetingInstance; participants: MeetingParticipant[]; candidates: MeetingPerson[];
}
