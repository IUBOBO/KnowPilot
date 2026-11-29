export interface PrivateMeetingMaterial {
  id: string;
  name: string;
  bytes: number;
  status: 'queued'|'processing'|'ready'|'failed'|'withdrawn';
  error: string|null;
  available: boolean;
}
export interface PersonalMeetingSubmission {
  occurrenceId: string;
  ownerId: string;
  title: string;
  revision: number;
  state: 'draft'|'submitted';
  text: string;
  canEdit: boolean;
  canWithdraw: boolean;
  submittedAt: string|null;
  materials: PrivateMeetingMaterial[];
}
export const PRIVATE_MATERIAL_MAX_BYTES = 10 * 1024 * 1024;
