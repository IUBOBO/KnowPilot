/** Append-only business projections; Durable remains the execution source of truth. */
export const researchSql = `
CREATE TABLE research_topics (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
 engine_version TEXT NOT NULL DEFAULT 'pi-durable-1', revision INTEGER NOT NULL DEFAULT 1,
 state_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX research_topics_owner ON research_topics(owner_id,updated_at DESC,id);
CREATE TABLE research_runs (
 id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES research_topics(id), owner_id TEXT NOT NULL REFERENCES users(id),
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL, question TEXT NOT NULL, scope_json TEXT,
 submission_id TEXT, model_id TEXT, status TEXT NOT NULL CHECK(status IN ('admitted','running','paused','completed','cancelled','failed')),
 revision INTEGER NOT NULL DEFAULT 1, response_json TEXT, error TEXT, evidence_json TEXT NOT NULL DEFAULT '[]',
 projection_json TEXT, projected INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(topic_id,request_id)
);
CREATE INDEX research_runs_owner ON research_runs(owner_id,topic_id,started_at,id);
CREATE UNIQUE INDEX research_runs_one_active ON research_runs(topic_id) WHERE status IN ('admitted','running','paused','failed');
CREATE TABLE research_budgets (
 run_id TEXT PRIMARY KEY REFERENCES research_runs(id), max_tokens INTEGER NOT NULL, max_requests INTEGER NOT NULL,
 max_tools INTEGER NOT NULL, max_queries INTEGER NOT NULL DEFAULT 12, queries INTEGER NOT NULL DEFAULT 0, max_wall_ms INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL DEFAULT 0, tools INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE research_requests (
 id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES research_runs(id), purpose TEXT NOT NULL,
 reserved_tokens INTEGER NOT NULL, actual_tokens INTEGER, cost_usd REAL, status TEXT NOT NULL,
 started_at TEXT NOT NULL, settled_at TEXT, usage_revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE research_memories (
 id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES research_topics(id), owner_id TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL, body_json TEXT NOT NULL, dependencies_json TEXT NOT NULL DEFAULT '[]',
 level TEXT NOT NULL DEFAULT 'candidate', revision INTEGER NOT NULL DEFAULT 1, disabled INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX research_memories_owner ON research_memories(owner_id,topic_id,disabled);
CREATE VIRTUAL TABLE research_memory_fts USING fts5(id UNINDEXED,topic_id UNINDEXED,owner_id UNINDEXED,text,tokenize='trigram');
CREATE TABLE research_memory_events (
 id TEXT PRIMARY KEY, memory_id TEXT NOT NULL REFERENCES research_memories(id), owner_id TEXT NOT NULL,
 revision INTEGER NOT NULL, operation TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE answer_reviews (
 id TEXT PRIMARY KEY, parent_run_id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id),
 request_id TEXT NOT NULL, answer_hash TEXT NOT NULL, source_versions_json TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL, result_json TEXT, reason TEXT, reserved_tokens INTEGER NOT NULL DEFAULT 0, actual_tokens INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(owner_id,parent_run_id,request_id)
);
CREATE TABLE answer_review_calls (
 id TEXT PRIMARY KEY, review_id TEXT NOT NULL REFERENCES answer_reviews(id), parent_run_id TEXT NOT NULL,
 owner_id TEXT NOT NULL REFERENCES users(id), reserved_tokens INTEGER NOT NULL, actual_tokens INTEGER, cost_usd REAL
);
ALTER TABLE usage_events ADD COLUMN parent_run_id TEXT;
ALTER TABLE usage_events ADD COLUMN review_id TEXT;
ALTER TABLE usage_events ADD COLUMN request_id TEXT;
`;
