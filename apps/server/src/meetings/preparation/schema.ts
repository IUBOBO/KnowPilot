export const preparationSql=`CREATE TABLE meeting_preparation_versions(
 occurrence_id TEXT NOT NULL REFERENCES meeting_occurrences(id),owner_id TEXT NOT NULL REFERENCES users(id),revision INTEGER NOT NULL,
 cutoff TEXT NOT NULL,created_at TEXT NOT NULL,starts_at TEXT NOT NULL,digest TEXT NOT NULL,items_json TEXT NOT NULL,discussion TEXT NOT NULL,adopted TEXT NOT NULL DEFAULT '[]',
 PRIMARY KEY(occurrence_id,owner_id,revision)
);
CREATE TABLE meeting_preparation_runs(occ TEXT NOT NULL REFERENCES meeting_occurrences(id),owner TEXT NOT NULL REFERENCES users(id),digest TEXT NOT NULL,attempt TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('running','done','failed')),payload TEXT,started INTEGER NOT NULL, PRIMARY KEY(occ,owner,digest));
CREATE TABLE meeting_preparation_attempts(
 occ TEXT NOT NULL REFERENCES meeting_occurrences(id),owner TEXT NOT NULL REFERENCES users(id),
 digest TEXT NOT NULL,attempt TEXT NOT NULL,PRIMARY KEY(occ,owner,digest,attempt)
);
`;
