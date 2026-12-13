export const meetingNotificationsSql = `
CREATE TABLE meeting_notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  record INTEGER NOT NULL CHECK(record IN (0,1)),
  record_hours INTEGER NOT NULL CHECK(record_hours BETWEEN 1 AND 168),
  progress INTEGER NOT NULL CHECK(progress IN (0,1)),
  progress_days INTEGER NOT NULL CHECK(progress_days BETWEEN 1 AND 13),
  preparation INTEGER NOT NULL CHECK(preparation IN (0,1)),
  preparation_hours INTEGER NOT NULL CHECK(preparation_hours BETWEEN 1 AND 168)
);
CREATE TABLE meeting_notification_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('scan','record','progress','preparation')),
  recipient TEXT REFERENCES users(id),
  series_id TEXT REFERENCES meeting_series(id),
  sequence_no INTEGER CHECK(sequence_no>=0),
  occurrence_id TEXT REFERENCES meeting_occurrences(id),
  due_at INTEGER NOT NULL,
  ready_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','finished','cancelled','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  lease_token TEXT,
  lease_until INTEGER,
  CHECK((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL)),
  CHECK((kind='scan' AND recipient IS NULL AND series_id IS NULL AND sequence_no IS NULL AND occurrence_id IS NULL) OR
    (kind<>'scan' AND recipient IS NOT NULL AND series_id IS NOT NULL AND sequence_no IS NOT NULL AND ((kind='progress')=(occurrence_id IS NULL))))
);
CREATE INDEX meeting_notification_job_ready ON meeting_notification_jobs(state,ready_at,lease_until);
CREATE INDEX meeting_notification_job_recipient ON meeting_notification_jobs(recipient,series_id);
CREATE TABLE meeting_notification_outbox (
  job_id TEXT PRIMARY KEY REFERENCES meeting_notification_jobs(id),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','cancelled','failed')),
  ready_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  retry_until INTEGER,
  delivered_at INTEGER,
  read_at INTEGER,
  CHECK((state='delivered')=(delivered_at IS NOT NULL)),
  CHECK(read_at IS NULL OR delivered_at IS NOT NULL)
);
CREATE INDEX meeting_notification_outbox_ready ON meeting_notification_outbox(state,ready_at);
CREATE TABLE meeting_notification_audit (
  id INTEGER PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES meeting_notification_jobs(id),
  action TEXT NOT NULL,
  at INTEGER NOT NULL
);
`;
