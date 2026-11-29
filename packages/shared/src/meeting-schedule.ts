export interface MeetingWallClock {
  anchorDate: string;
  localTime: string;
  timeZone: string;
}
export interface MeetingSeries extends MeetingWallClock {
  id: string;
  groupId: string;
  title: string;
  revision: number;
  fromSequence: number;
}
export interface MeetingOccurrence {
  id: string;
  seriesId: string;
  sequence: number;
  revision: number;
  status: 'planned' | 'rescheduled' | 'cancelled' | 'held';
  heldAt: string | null;
  originalAt: string;
  startsAt: string;
}
export interface MeetingSchedule {
  series: MeetingSeries;
  occurrences: MeetingOccurrence[];
}
export type OccurrenceChange =
  | { action: 'reschedule'; expectedRevision: number; date: string; localTime: string; timeZone: string }
  | { action: 'cancel' | 'hold'; expectedRevision: number };
