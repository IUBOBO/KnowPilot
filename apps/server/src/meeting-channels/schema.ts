// v44, initially deployed without external tenant authorization.
export const meetingChannelsMigration = {
  version: 44,
  name: 'meeting-channel-candidates',
  sql: `
    CREATE TABLE meeting_channel_candidates (
      id TEXT PRIMARY KEY,
      series_id TEXT NOT NULL REFERENCES meeting_series(id),
      occurrence_id TEXT NOT NULL REFERENCES meeting_occurrences(id),
      occurrence_revision INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      source_ref TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('cancel','reschedule','unclear')),
      date TEXT,
      local_time TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending','withdrawn','confirmed')),
      submitted_by TEXT NOT NULL REFERENCES users(id),
      confirmed_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      UNIQUE(series_id,source_ref)
    );
    CREATE INDEX meeting_channel_by_series ON meeting_channel_candidates(series_id,created_at);
    CREATE INDEX meeting_channel_rate_window ON meeting_channel_candidates(submitted_by,created_at);
    CREATE TABLE meeting_channel_audit (
      id INTEGER PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES meeting_channel_candidates(id),
      kind TEXT NOT NULL, actor TEXT NOT NULL REFERENCES users(id), revision INTEGER NOT NULL,
      details_json TEXT NOT NULL, at TEXT NOT NULL
    );
  `,
};
