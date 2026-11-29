export const historySql=`
ALTER TABLE progress_material_links ADD COLUMN first_revision INTEGER;
UPDATE progress_material_links SET first_revision=(SELECT revision FROM research_progress_updates WHERE id=update_id);
CREATE TRIGGER history_material_revision AFTER INSERT ON progress_material_links BEGIN
 UPDATE progress_material_links SET first_revision=(SELECT revision FROM research_progress_updates WHERE id=NEW.update_id) WHERE id=NEW.id;
END;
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
