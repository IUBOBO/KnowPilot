export const meetingReminderKinds = ['record', 'progress', 'preparation'] as const;
export type MeetingReminderKind = (typeof meetingReminderKinds)[number];

export interface MeetingReminderPreferences {
  record: boolean;
  recordAfterHours: number;
  progress: boolean;
  progressAfterDays: number;
  preparation: boolean;
  preparationBeforeHours: number;
}

export const meetingReminderDefaults: Readonly<MeetingReminderPreferences> = {
  record: true,
  recordAfterHours: 24,
  progress: true,
  progressAfterDays: 7,
  preparation: true,
  preparationBeforeHours: 24,
};

export const meetingReminderRanges = {
  recordAfterHours: [1, 168],
  progressAfterDays: [1, 13],
  preparationBeforeHours: [1, 168],
} as const;

export interface MeetingNotification {
  id: string;
  kind: MeetingReminderKind;
  seriesId: string;
  sequence: number;
  occurrenceId: string | null;
  receivedAt: string;
  readAt: string | null;
}

export interface MeetingNotificationInbox {
  items: MeetingNotification[];
  unread: number;
  next: string | null;
}
