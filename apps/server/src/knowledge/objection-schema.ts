/** A challenge refers to the exact version that a reader inspected. */
export const SOURCE_OBJECTIONS_SCHEMA = `
CREATE TABLE source_objections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  source_id text NOT NULL,
  revision integer NOT NULL,
  reporter_id text NOT NULL REFERENCES users(id),
  request_key text NOT NULL,
  UNIQUE(workspace_id,reporter_id,request_key),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  response text CHECK (length(trim(response)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK ((response IS NULL) = (resolved_at IS NULL)),
  FOREIGN KEY (workspace_id, source_id) REFERENCES platform_sources(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (source_id,revision) REFERENCES source_versions(source_id,revision) ON DELETE CASCADE
);
CREATE INDEX source_objections_source ON source_objections(source_id,created_at DESC);
CREATE INDEX source_objections_pending ON source_objections(workspace_id,source_id) WHERE resolved_at IS NULL;
ALTER TABLE source_objections ENABLE ROW LEVEL SECURITY;
CREATE POLICY objection_read ON source_objections FOR SELECT USING (
  knowpilot.is_member(workspace_id) AND knowpilot.can_read_source(source_id)
  AND (reporter_id = knowpilot.current_user_id() OR EXISTS (
    SELECT 1 FROM platform_sources s WHERE s.id=source_id AND s.owner_id=knowpilot.current_user_id()))
);
CREATE POLICY objection_raise ON source_objections FOR INSERT WITH CHECK (
  knowpilot.is_member(workspace_id) AND reporter_id=knowpilot.current_user_id() AND resolved_at IS NULL
  AND EXISTS (SELECT 1 FROM platform_sources s WHERE s.id=source_id AND s.current_revision=revision
    AND s.kind='document' AND s.state='published' AND s.owner_id<>reporter_id AND knowpilot.can_read_source(s.id))
);
CREATE POLICY objection_resolve ON source_objections FOR UPDATE USING (
  knowpilot.is_member(workspace_id) AND knowpilot.can_read_source(source_id)
  AND EXISTS (SELECT 1 FROM platform_sources s WHERE s.id=source_id AND s.owner_id=knowpilot.current_user_id())
) WITH CHECK (knowpilot.is_member(workspace_id) AND EXISTS (
  SELECT 1 FROM platform_sources s WHERE s.id=source_id AND s.owner_id=knowpilot.current_user_id()
));
`;
