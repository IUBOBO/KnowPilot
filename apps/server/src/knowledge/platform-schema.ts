export const KNOWLEDGE_WORKFLOW_SCHEMA=`
CREATE TABLE knowledge_proposals (
 id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('wiki','faq')),payload jsonb NOT NULL,revision integer NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','published','rejected')),published_source_id text REFERENCES platform_sources(id),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workspace_id,owner_id,id)
);
ALTER TABLE knowledge_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY proposal_read ON knowledge_proposals FOR SELECT USING(knowpilot.is_member(workspace_id) AND (owner_id=knowpilot.current_user_id() OR (state<>'draft' AND knowpilot.member_role(workspace_id) IN ('admin','mentor'))));
CREATE POLICY proposal_insert ON knowledge_proposals FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id() AND state='draft');
CREATE POLICY proposal_update ON knowledge_proposals FOR UPDATE USING(knowpilot.is_member(workspace_id) AND (owner_id=knowpilot.current_user_id() OR (state<>'draft' AND knowpilot.member_role(workspace_id) IN ('admin','mentor')))) WITH CHECK(knowpilot.is_member(workspace_id));
ALTER TABLE model_consents ADD COLUMN preview jsonb NOT NULL DEFAULT '{}';
ALTER TABLE model_consents ADD COLUMN activated boolean NOT NULL DEFAULT false;
ALTER TABLE platform_jobs ADD COLUMN consent_id text REFERENCES model_consents(id);
CREATE INDEX proposals_review_queue ON knowledge_proposals(workspace_id,state,updated_at);
CREATE FUNCTION knowpilot.claim_knowledge_job() RETURNS TABLE(job_id text,workspace_id text,owner_id text,token text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.platform_jobs%ROWTYPE; t text:=gen_random_uuid()::text;
BEGIN
 UPDATE public.platform_jobs SET status='failed',lease_token=NULL,lease_until=NULL,error_code='interrupted_review_before_retry',updated_at=now() WHERE kind IN ('wiki','faq','answer') AND status='running' AND lease_until<now();
 SELECT p.* INTO j FROM public.platform_jobs p JOIN public.workspace_memberships m ON m.workspace_id=p.workspace_id AND m.user_id=p.owner_id
 JOIN public.users u ON u.id=m.user_id JOIN public.workspaces w ON w.id=m.workspace_id
 WHERE p.kind IN ('wiki','faq','answer') AND p.status='queued' AND NOT p.cancel_requested AND m.status='active' AND u.status='active' AND w.status='active'
 ORDER BY p.created_at,p.id FOR UPDATE OF p SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.platform_jobs SET status='running',lease_token=t,lease_until=now()+interval '2 minutes',attempt=attempt+1,updated_at=now() WHERE id=j.id;
 RETURN QUERY SELECT j.id,j.workspace_id,j.owner_id,t;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
