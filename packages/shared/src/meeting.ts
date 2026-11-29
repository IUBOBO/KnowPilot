export interface MeetingGroup {
  id: string;
  name: string;
}
export type MeetingAccessChange =
  | { kind: 'membership'; userId: string; enabled: boolean }
  | { kind: 'mentorship'; mentorId: string; studentId: string; enabled: boolean }
  | { kind: 'manager'; seriesId: string; userId: string; enabled: boolean };
export interface MeetingSubject {
  groupId: string;
  studentId: string;
  relationship: 'owner' | 'mentor';
}
