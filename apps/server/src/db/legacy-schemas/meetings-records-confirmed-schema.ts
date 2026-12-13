export const confirmedRecordsSql = `
CREATE TABLE meeting_record_versions (
  id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
  draft_revision INTEGER NOT NULL,source_version TEXT NOT NULL,items_json TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,created_at TEXT NOT NULL,request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,UNIQUE(occurrence_id,owner_id,revision),UNIQUE(occurrence_id,owner_id,request_id),
  FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_submissions(occurrence_id,owner_id)
);
CREATE TABLE meeting_record_revocations (
  version_id TEXT PRIMARY KEY REFERENCES meeting_record_versions(id),actor_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,created_at TEXT NOT NULL
);
CREATE TRIGGER revoke_submitted_record AFTER UPDATE OF state ON meeting_submissions
WHEN OLD.state='submitted' AND NEW.state='draft' BEGIN
  INSERT OR IGNORE INTO meeting_record_revocations
    SELECT id,NEW.owner_id,'原始提交已撤回',strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM meeting_record_versions
      WHERE occurrence_id=NEW.occurrence_id AND owner_id=NEW.owner_id;
END;
CREATE TABLE meeting_record_agent_originals (
  occurrence_id TEXT NOT NULL,owner_id TEXT NOT NULL,source_version TEXT NOT NULL,revision INTEGER NOT NULL,
  items_json TEXT NOT NULL,created_at TEXT NOT NULL,
  PRIMARY KEY(occurrence_id,owner_id,source_version,revision),
  FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_submissions(occurrence_id,owner_id)
);
INSERT INTO meeting_record_agent_originals SELECT occurrence_id,owner_id,source_version,revision,items_json,updated_at
  FROM meeting_record_drafts WHERE origin='agent';
CREATE TRIGGER archive_created_agent_draft AFTER INSERT ON meeting_record_drafts WHEN NEW.origin='agent' BEGIN
  INSERT INTO meeting_record_agent_originals VALUES (NEW.occurrence_id,NEW.owner_id,NEW.source_version,NEW.revision,NEW.items_json,NEW.updated_at);
END;
CREATE TRIGGER archive_updated_agent_draft AFTER UPDATE ON meeting_record_drafts WHEN NEW.origin='agent' BEGIN
  INSERT INTO meeting_record_agent_originals VALUES (NEW.occurrence_id,NEW.owner_id,NEW.source_version,NEW.revision,NEW.items_json,NEW.updated_at);
END;
`;
