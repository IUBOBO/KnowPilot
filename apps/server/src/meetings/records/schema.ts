export const meetingRecordsSql = `
CREATE TABLE meeting_record_drafts (
  occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, source_version TEXT NOT NULL,
  revision INTEGER NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('agent','manual')),
  items_json TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY(occurrence_id,owner_id),
  FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_submissions(occurrence_id,owner_id)
);
CREATE TABLE meeting_record_runs (
  id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, source_version TEXT NOT NULL,
  outcome TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
  tools INTEGER NOT NULL DEFAULT 0, rounds INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_submissions(occurrence_id,owner_id)
);
CREATE UNIQUE INDEX meeting_record_active_run ON meeting_record_runs(occurrence_id,owner_id) WHERE outcome='running';
CREATE TRIGGER meeting_record_sources_changed AFTER UPDATE OF revision ON meeting_submissions
WHEN OLD.revision <> NEW.revision BEGIN
  DELETE FROM meeting_record_drafts WHERE occurrence_id=NEW.occurrence_id AND owner_id=NEW.owner_id;
END;
`;
