export const historySql=`
CREATE TABLE research_question_events(
 group_id TEXT NOT NULL REFERENCES meeting_groups(id),owner_id TEXT NOT NULL REFERENCES users(id),
 source_key TEXT NOT NULL,revision INTEGER NOT NULL,track_key TEXT,status TEXT CHECK(status IN ('持续','已解决')),
 created_at TEXT NOT NULL, PRIMARY KEY(group_id,owner_id,source_key,revision)
);
CREATE TABLE research_achievement_labels(
 group_id TEXT NOT NULL REFERENCES meeting_groups(id),owner_id TEXT NOT NULL REFERENCES users(id),
 url TEXT NOT NULL,revision INTEGER NOT NULL,category TEXT NOT NULL CHECK(category IN ('未分类','实验','论文','代码','其他')),
 created_at TEXT NOT NULL,PRIMARY KEY(group_id,owner_id,url,revision)
);
`;
