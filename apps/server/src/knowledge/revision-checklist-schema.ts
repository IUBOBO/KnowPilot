export const REVISION_CHECKLIST_SCHEMA = `
CREATE TABLE submission_round_materials (
  workspace_id text NOT NULL REFERENCES workspaces(id),
  round_id text NOT NULL, source_id text NOT NULL, source_revision integer NOT NULL,
  role text NOT NULL CHECK(role IN ('review','submitted','rule','template')),
  registered_by text NOT NULL REFERENCES users(id), registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,round_id,source_id,role),
  FOREIGN KEY (workspace_id,round_id) REFERENCES submission_rounds(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,source_id) REFERENCES platform_sources(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (source_id,source_revision) REFERENCES source_versions(source_id,revision) ON DELETE CASCADE
);
ALTER TABLE submission_round_materials ENABLE ROW LEVEL SECURITY;
CREATE POLICY round_material_access ON submission_round_materials USING (
  knowpilot.is_member(workspace_id) AND knowpilot.can_read_source(source_id)
) WITH CHECK (
  knowpilot.is_member(workspace_id) AND knowpilot.can_read_source(source_id)
  AND registered_by=knowpilot.current_user_id()
);`;

export const REVISION_CHECKLIST_SQLITE = `
CREATE TABLE submission_round_materials (
  round_id TEXT NOT NULL REFERENCES submission_rounds(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source_revision INTEGER NOT NULL CHECK(source_revision>0),
  role TEXT NOT NULL CHECK(role IN ('review','submitted','rule','template')),
  registered_by TEXT NOT NULL REFERENCES users(id), registered_at TEXT NOT NULL,
  PRIMARY KEY(round_id,source_id,role)
);`;
