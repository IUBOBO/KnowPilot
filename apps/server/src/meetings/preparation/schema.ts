export const preparationSql=`CREATE TABLE meeting_preparation_versions(
 occurrence_id TEXT NOT NULL REFERENCES meeting_occurrences(id),owner_id TEXT NOT NULL REFERENCES users(id),revision INTEGER NOT NULL,
 cutoff TEXT NOT NULL,created_at TEXT NOT NULL,starts_at TEXT NOT NULL,digest TEXT NOT NULL,items_json TEXT NOT NULL,discussion TEXT NOT NULL,
 PRIMARY KEY(occurrence_id,owner_id,revision)
);`;
