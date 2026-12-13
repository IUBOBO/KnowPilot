export const CHAT_HISTORY_SCHEMA=`
CREATE TABLE chat_threads(id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),title text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(id,workspace_id,owner_id));
CREATE TABLE chat_turns(id text PRIMARY KEY,thread_id text NOT NULL,workspace_id text NOT NULL,owner_id text NOT NULL,request_key text NOT NULL,
 question text NOT NULL,source_ids jsonb,conditions jsonb NOT NULL DEFAULT '[]',answer jsonb,status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed')),
 job_id text REFERENCES platform_jobs(id),error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(thread_id,workspace_id,owner_id) REFERENCES chat_threads(id,workspace_id,owner_id),UNIQUE(workspace_id,owner_id,request_key));
CREATE TABLE chat_browser_archives(id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 legacy_run_id text,question text NOT NULL,answer_text text NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workspace_id,owner_id,legacy_run_id));
CREATE INDEX chat_threads_owner ON chat_threads(workspace_id,owner_id,updated_at DESC,id);
CREATE INDEX chat_turns_owner ON chat_turns(workspace_id,owner_id,created_at DESC,id);
CREATE UNIQUE INDEX chat_turn_job ON chat_turns(job_id) WHERE job_id IS NOT NULL;
CREATE INDEX chat_browser_owner ON chat_browser_archives(workspace_id,owner_id,created_at DESC,id);
ALTER TABLE chat_threads ENABLE ROW LEVEL SECURITY;ALTER TABLE chat_threads FORCE ROW LEVEL SECURITY;
ALTER TABLE chat_turns ENABLE ROW LEVEL SECURITY;ALTER TABLE chat_turns FORCE ROW LEVEL SECURITY;
ALTER TABLE chat_browser_archives ENABLE ROW LEVEL SECURITY;ALTER TABLE chat_browser_archives FORCE ROW LEVEL SECURITY;
CREATE POLICY chat_threads_owner ON chat_threads USING(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id)) WITH CHECK(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id));
CREATE POLICY chat_turns_owner ON chat_turns USING(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id)) WITH CHECK(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id));
CREATE POLICY chat_browser_owner ON chat_browser_archives USING(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id)) WITH CHECK(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id));
`;

export const CHAT_BRANCH_SCHEMA = `
ALTER TABLE chat_turns ADD COLUMN parent_turn_id text;
ALTER TABLE chat_turns ADD UNIQUE(id,thread_id,workspace_id,owner_id);
ALTER TABLE chat_turns ADD FOREIGN KEY(parent_turn_id,thread_id,workspace_id,owner_id)
  REFERENCES chat_turns(id,thread_id,workspace_id,owner_id);
ALTER TABLE chat_turns ADD CHECK (parent_turn_id IS DISTINCT FROM id);
`;
