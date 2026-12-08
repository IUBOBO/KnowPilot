export const KNOWLEDGE_DIRECTORY_SCHEMA=`
CREATE TABLE knowledge_directories (
 id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 parent_id text,name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),visibility text NOT NULL CHECK(visibility IN ('private','workspace')),
 revision integer NOT NULL DEFAULT 1,UNIQUE(workspace_id,id),FOREIGN KEY(workspace_id,parent_id) REFERENCES knowledge_directories(workspace_id,id),CHECK(id IS DISTINCT FROM parent_id)
);
ALTER TABLE knowledge_directories ENABLE ROW LEVEL SECURITY;
CREATE POLICY directory_read ON knowledge_directories FOR SELECT USING(knowpilot.is_member(workspace_id) AND (owner_id=knowpilot.current_user_id() OR visibility='workspace'));
CREATE POLICY directory_insert ON knowledge_directories FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id() AND (visibility='private' OR knowpilot.member_role(workspace_id) IN ('admin','mentor')));
CREATE POLICY directory_update ON knowledge_directories FOR UPDATE USING(knowpilot.is_member(workspace_id) AND (owner_id=knowpilot.current_user_id() OR (visibility='workspace' AND knowpilot.member_role(workspace_id) IN ('admin','mentor')))) WITH CHECK(knowpilot.is_member(workspace_id));
ALTER TABLE platform_sources ADD COLUMN directory_id text;
ALTER TABLE platform_sources ADD COLUMN organization_revision integer NOT NULL DEFAULT 1;
ALTER TABLE platform_sources ADD CONSTRAINT source_directory_scope FOREIGN KEY(workspace_id,directory_id) REFERENCES knowledge_directories(workspace_id,id);
`;
