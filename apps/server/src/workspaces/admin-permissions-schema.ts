// Membership and resource visibility are independent of the platform permission template.
export const WORKSPACE_ADMIN_PERMISSIONS = `
CREATE OR REPLACE FUNCTION knowpilot.member_role(wid text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN u.role='admin' THEN 'admin' ELSE m.role END
 FROM public.workspace_memberships m JOIN public.workspaces w ON w.id=m.workspace_id
 JOIN public.users u ON u.id=m.user_id
 WHERE m.workspace_id=wid AND m.user_id=knowpilot.current_user_id()
 AND m.status='active' AND w.status='active' AND u.status='active'
$$;
CREATE OR REPLACE FUNCTION knowpilot.knowledge_reviewers() RETURNS TABLE(user_id text,display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.user_id,u.display_name FROM public.workspace_memberships m JOIN public.users u ON u.id=m.user_id
 WHERE knowpilot.is_member(m.workspace_id) AND m.status='active' AND u.status='active'
 AND (u.role='admin' OR m.role IN ('admin','mentor')) ORDER BY u.display_name
$$;
CREATE OR REPLACE FUNCTION knowpilot.request_document_review(sid text,reviewer text,expected integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE; gid text;
BEGIN
 SELECT * INTO s FROM public.platform_sources
 WHERE id=sid AND workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() FOR UPDATE;
 IF NOT FOUND OR NOT knowpilot.is_member(s.workspace_id) OR s.kind<>'document'
 OR s.state<>'published' OR s.visibility<>'private' THEN
 RAISE EXCEPTION 'review denied' USING ERRCODE='42501'; END IF;
 IF s.current_revision<>expected THEN RAISE EXCEPTION 'source changed' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM knowpilot.knowledge_reviewers() r WHERE r.user_id=reviewer) THEN
 RAISE EXCEPTION 'reviewer unavailable' USING ERRCODE='42501'; END IF;
 SELECT id INTO gid FROM public.resource_grants WHERE source_id=sid AND grantee_workspace_id=s.workspace_id
 AND grantee_user_id=reviewer AND revoked_at IS NULL LIMIT 1;
 IF gid IS NULL THEN
   gid:=gen_random_uuid()::text;
   INSERT INTO public.resource_grants(id,source_workspace_id,source_id,grantee_workspace_id,grantee_user_id)
   VALUES(gid,s.workspace_id,sid,s.workspace_id,reviewer);
 END IF;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id,detail)
 VALUES(gen_random_uuid()::text,s.workspace_id,knowpilot.current_user_id(),'source.review_request',sid,
 jsonb_build_object('reviewerId',reviewer,'revision',expected));
 RETURN gid;
END $$;
`;
