import type { TaskSubject } from './research-tasks.ts';

export interface MentorMeeting {
  id: string;
  title: string;
  startsAt: string;
}

export interface MentorSubmission extends MentorMeeting {
  submittedAt: string | null;
  record: { id: string; revision: number } | null;
}

export interface MentorProgressSummary {
  id: string;
  sequence: number;
  revision: number;
  updatedAt: string;
  excerpt: string;
}

export interface MentorCycleSummary {
  series: string;
  title: string;
  sequence: number | null;
  startsAt: string | null;
  endsAt: string | null;
  latest: MentorProgressSummary | null;
}

export interface MentorMemberSummary {
  subject: TaskSubject;
  recent: MentorSubmission | null;
  upcoming: (MentorMeeting & {questions:import('./meeting-preparation.ts').PrepItem[];preparation:{revision:number;createdAt:string}|null}) | null;
  cycles: MentorCycleSummary[];
  awaitingReview: { id: string; title: string; revision: number }[];
}

export interface MentorWorkspace {
  members: MentorMemberSummary[];
}

export interface MentorMemberProfile extends MentorMemberSummary {
  pendingFeedback: (MentorMeeting & { version: string; revision: number; count: number })[];
}
