export const meetingSubmissionsSql = `
  CREATE TABLE meeting_submissions (
    occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted')),
    body TEXT NOT NULL DEFAULT '', submitted_at TEXT,
    PRIMARY KEY(occurrence_id,owner_id),
    FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_participants(occurrence_id,user_id)
  );
  CREATE TABLE meeting_materials (
    id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL,
    name TEXT NOT NULL, ext TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('queued','processing','ready','failed','withdrawn')),
    error TEXT, blocks_json TEXT, lease TEXT, expires_at INTEGER,
    FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_submissions(occurrence_id,owner_id)
  );
  CREATE UNIQUE INDEX meeting_material_scoped_hash ON meeting_materials(occurrence_id,owner_id,sha256) WHERE status<>'withdrawn';
  CREATE INDEX meeting_material_queue ON meeting_materials(status, expires_at);
  CREATE TABLE meeting_material_originals(material_id TEXT PRIMARY KEY REFERENCES meeting_materials(id),content BLOB NOT NULL);
  CREATE TABLE meeting_submission_events(
    id INTEGER PRIMARY KEY, occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, revision INTEGER NOT NULL,
    action TEXT NOT NULL, material_id TEXT, created_at TEXT NOT NULL,
    FOREIGN KEY(occurrence_id,owner_id) REFERENCES meeting_submissions(occurrence_id,owner_id)
  );
`;
