export const CHUNK_PREVIEW_SCHEMA=`
CREATE TABLE document_chunk_previews(
 id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 source_id text NOT NULL REFERENCES platform_sources(id),expected_revision integer NOT NULL,original_hash text NOT NULL,
 config jsonb NOT NULL,chunks jsonb NOT NULL,warnings jsonb NOT NULL,state text NOT NULL DEFAULT 'preview' CHECK(state IN ('preview','confirmed','cancelled')),
 result jsonb,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes'
);
CREATE INDEX document_chunk_previews_owner ON document_chunk_previews(workspace_id,owner_id,created_at);
ALTER TABLE document_chunk_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunk_previews FORCE ROW LEVEL SECURITY;
CREATE POLICY chunk_preview_owner ON document_chunk_previews USING(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id))
 WITH CHECK(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id));
`;
