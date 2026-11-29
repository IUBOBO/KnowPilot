export const adviceSql=`CREATE TABLE research_advice (
 id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES meeting_groups(id),owner_id TEXT NOT NULL REFERENCES users(id),
 digest TEXT NOT NULL,input_json TEXT NOT NULL,sources_json TEXT NOT NULL,items_json TEXT NOT NULL,
 shared INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT '待核对',created_at TEXT NOT NULL,
 UNIQUE(group_id,owner_id,digest)
);`;
