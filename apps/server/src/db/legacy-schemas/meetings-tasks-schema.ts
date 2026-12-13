export const researchTasksSql=`
CREATE TABLE research_tasks(
 id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES meeting_groups(id),owner_id TEXT NOT NULL REFERENCES users(id),
 title TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('open','in_progress','blocked','reported','accepted','cancelled')),
 revision INTEGER NOT NULL CHECK(revision>0),due_date TEXT,created_at TEXT NOT NULL
);
CREATE INDEX research_tasks_subject ON research_tasks(group_id,owner_id,created_at);
CREATE TABLE research_task_sources(
 source_key TEXT PRIMARY KEY,task_id TEXT NOT NULL REFERENCES research_tasks(id),source_kind TEXT NOT NULL CHECK(source_kind IN ('feedback','record')),
 occurrence_id TEXT NOT NULL REFERENCES meeting_occurrences(id),record_version_id TEXT NOT NULL REFERENCES meeting_record_versions(id),
 feedback_id TEXT REFERENCES meeting_feedback(id),feedback_version_id TEXT REFERENCES meeting_feedback_versions(id),item_index INTEGER,attached_revision INTEGER NOT NULL
);
CREATE TABLE research_task_events(
 task_id TEXT NOT NULL REFERENCES research_tasks(id),revision INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id),
 action TEXT NOT NULL,state TEXT NOT NULL,note TEXT NOT NULL,due_date TEXT,created_at TEXT NOT NULL,
 PRIMARY KEY(task_id,revision)
);
CREATE TABLE research_task_files(
 task_id TEXT NOT NULL,revision INTEGER NOT NULL,name TEXT NOT NULL,content BLOB NOT NULL,
 PRIMARY KEY(task_id,revision),FOREIGN KEY(task_id,revision) REFERENCES research_task_events(task_id,revision)
);
`;
