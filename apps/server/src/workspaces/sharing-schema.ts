export const SHARING_SCHEMA=`
CREATE FUNCTION knowpilot.knowledge_reviewers() RETURNS TABLE(user_id text,display_name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.user_id,u.display_name FROM public.workspace_memberships m JOIN public.users u ON u.id=m.user_id
 WHERE knowpilot.is_member(m.workspace_id) AND m.workspace_id=knowpilot.current_workspace_id() AND m.status='active' AND u.status='active' AND m.role IN ('admin','mentor') ORDER BY u.display_name
$$;
CREATE FUNCTION knowpilot.request_document_review(sid text,reviewer text,expected integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE; gid text;
BEGIN
 SELECT * INTO s FROM public.platform_sources WHERE id=sid AND workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() FOR UPDATE;
 IF NOT FOUND OR NOT knowpilot.is_member(s.workspace_id) OR s.kind<>'document' OR s.state<>'published' OR s.visibility<>'private' THEN RAISE EXCEPTION 'review denied' USING ERRCODE='42501'; END IF;
 IF s.current_revision<>expected THEN RAISE EXCEPTION 'source changed' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.workspace_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.workspace_id=s.workspace_id AND m.user_id=reviewer AND m.status='active' AND u.status='active' AND m.role IN ('admin','mentor')) THEN RAISE EXCEPTION 'reviewer unavailable' USING ERRCODE='42501'; END IF;
 SELECT id INTO gid FROM public.resource_grants WHERE source_id=sid AND grantee_workspace_id=s.workspace_id AND grantee_user_id=reviewer AND revoked_at IS NULL LIMIT 1;
 IF gid IS NULL THEN gid:=gen_random_uuid()::text;INSERT INTO public.resource_grants(id,source_workspace_id,source_id,grantee_workspace_id,grantee_user_id) VALUES(gid,s.workspace_id,sid,s.workspace_id,reviewer);END IF;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES(gen_random_uuid()::text,s.workspace_id,knowpilot.current_user_id(),'source.review_request',sid,jsonb_build_object('reviewerId',reviewer,'revision',expected));RETURN gid;
END $$;
CREATE FUNCTION knowpilot.revoke_source_grant(gid text,expected integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.resource_grants%ROWTYPE;s public.platform_sources%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.resource_grants WHERE id=gid FOR UPDATE;SELECT * INTO s FROM public.platform_sources WHERE id=g.source_id;
 IF NOT FOUND OR NOT knowpilot.is_member(g.source_workspace_id) OR NOT(s.owner_id=knowpilot.current_user_id() OR knowpilot.member_role(g.source_workspace_id) IN ('admin','mentor')) THEN RAISE EXCEPTION 'grant revoke denied' USING ERRCODE='42501'; END IF;
 IF g.revision<>expected THEN RAISE EXCEPTION 'grant changed' USING ERRCODE='40001'; END IF;
 UPDATE public.resource_grants SET revoked_at=now(),revision=revision+1 WHERE id=gid;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES(gen_random_uuid()::text,g.source_workspace_id,knowpilot.current_user_id(),'grant.revoke',g.source_id,jsonb_build_object('grantId',gid));
END $$;
ALTER TABLE document_deletion_requests ADD COLUMN actor_id text DEFAULT knowpilot.current_user_id() REFERENCES users(id);
CREATE OR REPLACE FUNCTION knowpilot.document_readable(did text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or((knowpilot.is_member(d.workspace_id) AND (d.uploaded_by=knowpilot.current_user_id() OR (knowpilot.can_edit_source(d.id) AND EXISTS(SELECT 1 FROM public.document_deletion_requests r WHERE r.document_id=d.id)))) OR knowpilot.can_read_source(d.id)),false) FROM public.documents d WHERE d.id=did
$$;
CREATE OR REPLACE FUNCTION knowpilot.original_in_use(original text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.documents WHERE lower(replace(source_path,chr(92),'/'))=lower(replace(original,chr(92),'/')))
$$;
CREATE OR REPLACE FUNCTION knowpilot.pending_worker_contexts(lane text) RETURNS TABLE(workspace_id text,user_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH pending AS (
 SELECT d.workspace_id,d.uploaded_by AS user_id FROM public.document_ingest_jobs j JOIN public.documents d ON d.id=j.document_id WHERE lane='documents' AND j.status IN ('QUEUED','PROCESSING','INDEXING')
 UNION SELECT d.workspace_id,coalesce(d.actor_id,s.owner_id) FROM public.document_deletion_requests d LEFT JOIN public.platform_sources s ON s.id=d.document_id WHERE lane='documents'
 UNION SELECT m.workspace_id,m.owner_id FROM public.meeting_materials m WHERE lane='private-material' AND m.status IN ('queued','processing')
 UNION SELECT m.workspace_id,p.owner_id FROM public.progress_material_links m JOIN public.research_progress_updates p ON p.id=m.update_id WHERE lane='progress-material' AND m.status IN ('queued','processing')
 UNION SELECT g.workspace_id,g.actor FROM public.growth_advice g WHERE lane='growth-advice' AND g.state IN ('queued','running')
 ) SELECT DISTINCT p.workspace_id,p.user_id FROM pending p JOIN public.workspace_memberships m ON m.workspace_id=p.workspace_id AND m.user_id=p.user_id JOIN public.workspaces w ON w.id=m.workspace_id JOIN public.users u ON u.id=m.user_id WHERE m.status='active' AND w.status='active' AND u.status='active'
$$;
CREATE TABLE knowledge_proposal_events(id text PRIMARY KEY,proposal_id text NOT NULL REFERENCES knowledge_proposals(id),workspace_id text NOT NULL REFERENCES workspaces(id),actor_id text NOT NULL REFERENCES users(id),action text NOT NULL,revision integer NOT NULL,at timestamptz NOT NULL DEFAULT now());
ALTER TABLE knowledge_proposal_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY proposal_event_read ON knowledge_proposal_events FOR SELECT USING(knowpilot.is_member(workspace_id) AND EXISTS(SELECT 1 FROM knowledge_proposals p WHERE p.id=proposal_id));
CREATE POLICY proposal_event_insert ON knowledge_proposal_events FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND actor_id=knowpilot.current_user_id() AND EXISTS(SELECT 1 FROM knowledge_proposals p WHERE p.id=proposal_id));
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
