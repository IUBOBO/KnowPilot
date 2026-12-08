export const FAQ_IMPORT_SCHEMA=`
CREATE TABLE faq_import_batches (
 id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 content_hash text NOT NULL,rows jsonb NOT NULL,committed_at timestamptz,result jsonb,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workspace_id,owner_id,content_hash)
);
ALTER TABLE faq_import_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_owner ON faq_import_batches FOR ALL USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id()) WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());
`;
