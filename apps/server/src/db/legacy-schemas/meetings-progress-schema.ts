export const progressSql = `
CREATE TABLE research_progress_updates(
  id TEXT PRIMARY KEY,series_id TEXT NOT NULL REFERENCES meeting_series(id),sequence_no INTEGER NOT NULL CHECK(sequence_no>=0),
  owner_id TEXT NOT NULL REFERENCES users(id),revision INTEGER NOT NULL CHECK(revision>=1),
  state TEXT NOT NULL CHECK(state IN ('visible','withdrawn')),created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE INDEX research_progress_cycle ON research_progress_updates(series_id,sequence_no,owner_id);
CREATE TABLE research_progress_versions(
  update_id TEXT NOT NULL REFERENCES research_progress_updates(id),revision INTEGER NOT NULL,
  body TEXT NOT NULL,links_json TEXT NOT NULL,task_ids_json TEXT NOT NULL,created_at TEXT NOT NULL,
  PRIMARY KEY(update_id,revision)
);
CREATE TABLE progress_material_links(
  id TEXT PRIMARY KEY,update_id TEXT NOT NULL REFERENCES research_progress_updates(id),name TEXT NOT NULL,
  ext TEXT NOT NULL,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('queued','processing','ready','failed','withdrawn')),
  content BLOB, blocks_json TEXT,error TEXT,lease TEXT,expires_at INTEGER,UNIQUE(update_id,sha256)
);
CREATE TABLE research_progress_analysis(
  update_id TEXT NOT NULL REFERENCES research_progress_updates(id),revision INTEGER NOT NULL,source_version TEXT NOT NULL,
  summary TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(update_id,revision)
);
`;
