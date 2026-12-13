export const SUBMISSION_TEMPLATE_SCHEMA = `
CREATE TABLE submission_templates (
 id text PRIMARY KEY,
 workspace_id text NOT NULL REFERENCES workspaces(id),
 owner_id text NOT NULL REFERENCES users(id),
 title text NOT NULL,
 shared boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX submission_template_workspace ON submission_templates(workspace_id,updated_at DESC);
CREATE TABLE submission_template_versions (
 template_id text NOT NULL REFERENCES submission_templates(id),
 revision integer NOT NULL,
 filename text NOT NULL,
 original bytea NOT NULL,
 PRIMARY KEY(template_id,revision)
);
ALTER TABLE submission_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY submission_template_read ON submission_templates FOR SELECT USING(
 workspace_id=knowpilot.current_workspace_id() AND knowpilot.is_member(workspace_id) AND (shared OR owner_id=knowpilot.current_user_id()));
CREATE POLICY submission_template_write ON submission_templates FOR ALL USING(
 workspace_id=knowpilot.current_workspace_id() AND knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id())
 WITH CHECK(workspace_id=knowpilot.current_workspace_id() AND knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id()
 AND (NOT shared OR knowpilot.member_role(workspace_id) IN ('admin','mentor')));
ALTER TABLE submission_template_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY template_version_read ON submission_template_versions FOR SELECT USING(EXISTS(
 SELECT 1 FROM submission_templates t WHERE t.id=template_id));
CREATE POLICY template_version_add ON submission_template_versions FOR INSERT WITH CHECK(EXISTS(
 SELECT 1 FROM submission_templates t WHERE t.id=template_id AND t.owner_id=knowpilot.current_user_id() AND t.revision=submission_template_versions.revision));
`;
