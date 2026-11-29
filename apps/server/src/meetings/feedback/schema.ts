export const feedbackSql = `
CREATE TABLE meeting_feedback (
  id TEXT PRIMARY KEY,record_version_id TEXT NOT NULL REFERENCES meeting_record_versions(id),
  author_id TEXT NOT NULL REFERENCES users(id),source_type TEXT NOT NULL CHECK(source_type IN ('manual','material','transcript')),
  source_key TEXT NOT NULL,source_json TEXT,candidate TEXT,status TEXT NOT NULL CHECK(status IN ('extracting','pending','failed','confirmed','rejected')),
  request_hash TEXT NOT NULL,lease TEXT,started_at INTEGER NOT NULL,rejection TEXT,decided_at TEXT,
  UNIQUE(record_version_id,author_id,source_key)
);
CREATE TABLE meeting_feedback_versions (
  id TEXT PRIMARY KEY,feedback_id TEXT NOT NULL REFERENCES meeting_feedback(id),revision INTEGER NOT NULL CHECK(revision>0),
  text TEXT NOT NULL,reason TEXT NOT NULL,confirmed_by TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,
  UNIQUE(feedback_id,revision)
);
`;
