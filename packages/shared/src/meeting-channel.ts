/** A forwarded notice is a lead. Only a series manager can change the schedule. */
export interface ScheduleCandidate {
  id: string;
  occurrenceId: string;
  occurrenceRevision: number;
  revision: number;
  action: 'cancel' | 'reschedule' | 'unclear';
  date: string | null;
  localTime: string | null;
  status: 'pending' | 'withdrawn' | 'confirmed';
  sourceRef: string;
  submittedBy: string;
  confirmedBy: string | null;
  createdAt: string;
}
