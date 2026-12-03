export const growthArchiveSql = `
CREATE TABLE growth_recorders(person_id TEXT NOT NULL REFERENCES people(id), user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(person_id,user_id));
CREATE TABLE growth_archives(person_id TEXT PRIMARY KEY REFERENCES people(id), version INTEGER NOT NULL DEFAULT 0, program_id TEXT REFERENCES growth_programs(id));
CREATE TABLE growth_batches(actor TEXT NOT NULL REFERENCES users(id), digest TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(actor,digest));
CREATE TABLE growth_entries(id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id), meeting_date TEXT NOT NULL);
CREATE INDEX growth_entries_person ON growth_entries(person_id,meeting_date DESC);
CREATE TABLE growth_versions(entry_id TEXT NOT NULL REFERENCES growth_entries(id), revision INTEGER NOT NULL, raw TEXT NOT NULL, quote TEXT NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL REFERENCES users(id), at TEXT NOT NULL, withdrawn INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(entry_id,revision));
CREATE TABLE growth_responses(id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES growth_entries(id), actor TEXT NOT NULL REFERENCES users(id), at TEXT NOT NULL, text TEXT NOT NULL);
CREATE INDEX growth_responses_entry ON growth_responses(entry_id);
CREATE TABLE growth_files(id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id), response_id TEXT REFERENCES growth_responses(id), name TEXT NOT NULL, body BLOB NOT NULL, withdrawn INTEGER NOT NULL DEFAULT 0);
CREATE TABLE growth_programs(id TEXT PRIMARY KEY, institution TEXT NOT NULL, degree TEXT NOT NULL, cohort TEXT NOT NULL, edition TEXT NOT NULL, reference TEXT NOT NULL, rules TEXT NOT NULL, UNIQUE(institution,degree,cohort,edition));
CREATE TABLE growth_work_proofs(person_id TEXT NOT NULL REFERENCES people(id), kind TEXT NOT NULL, work_id TEXT NOT NULL, rank INTEGER, file_id TEXT REFERENCES growth_files(id), PRIMARY KEY(person_id,kind,work_id));
CREATE TABLE growth_directions(person_id TEXT NOT NULL REFERENCES people(id), revision INTEGER NOT NULL, content TEXT NOT NULL, actor TEXT NOT NULL REFERENCES users(id), at TEXT NOT NULL, PRIMARY KEY(person_id,revision));
CREATE TABLE growth_advice(person_id TEXT NOT NULL REFERENCES people(id), version INTEGER NOT NULL, state TEXT NOT NULL, refs TEXT NOT NULL, actor TEXT REFERENCES users(id), grant_digest TEXT, model TEXT, target TEXT, lease TEXT, expires INTEGER, items TEXT, adopted TEXT NOT NULL DEFAULT '[]', shared INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '', PRIMARY KEY(person_id,version));
CREATE INDEX growth_jobs_pending ON growth_advice(state,expires);
`;
