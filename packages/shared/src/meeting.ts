export interface MeetingGroup {
  id: string;
  name: string;
}
export interface MeetingGroupAccess extends MeetingGroup {
  canCreateSeries: boolean;
}
export type MeetingAccessChange =
  | { kind: 'series-creator'; userId: string; enabled: boolean }
  | { kind: 'membership'; userId: string; enabled: boolean }
  | { kind: 'mentorship'; mentorId: string; studentId: string; enabled: boolean }
  | { kind: 'manager'; seriesId: string; userId: string; enabled: boolean };
export interface MeetingSubject {
  groupId: string;
  studentId: string;
  relationship: 'owner' | 'mentor';
}
