// Pin the installation's original active library once. Existing source IDs, owners,
// files and explicitly granted reads remain valid without moving any material.
export const DEFAULT_LIBRARY_SCHEMA = `
ALTER TABLE public.workspaces ADD COLUMN is_default boolean NOT NULL DEFAULT false;
INSERT INTO public.workspaces(id,name)
 SELECT gen_random_uuid()::text,'默认资料库' WHERE NOT EXISTS(SELECT 1 FROM public.workspaces WHERE status='active');
UPDATE public.workspaces SET is_default=true WHERE id=(
  SELECT id FROM public.workspaces WHERE status='active' ORDER BY created_at,id LIMIT 1
);
CREATE UNIQUE INDEX one_default_library ON public.workspaces(is_default) WHERE is_default;
CREATE FUNCTION knowpilot.session_library() RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE uid text:=knowpilot.current_user_id(); wid text;
BEGIN
 SELECT id INTO STRICT wid FROM public.workspaces WHERE is_default AND status='active';
 IF NOT EXISTS(SELECT 1 FROM public.workspace_memberships WHERE workspace_id=wid AND user_id=uid) THEN
   INSERT INTO public.workspace_memberships(workspace_id,user_id,role)
     SELECT wid,id,role FROM public.users WHERE id=uid AND status='active'
     ON CONFLICT DO NOTHING;
 END IF;
 RETURN wid;
END $$;
REVOKE ALL ON FUNCTION knowpilot.session_library() FROM PUBLIC;
CREATE OR REPLACE FUNCTION knowpilot.member_role(wid text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN w.is_default OR u.role='admin' THEN u.role ELSE m.role END
 FROM public.workspace_memberships m JOIN public.workspaces w ON w.id=m.workspace_id JOIN public.users u ON u.id=m.user_id
 WHERE m.workspace_id=wid AND m.user_id=knowpilot.current_user_id()
 AND m.status='active' AND w.status='active' AND u.status='active'
$$;
CREATE OR REPLACE FUNCTION knowpilot.knowledge_reviewers() RETURNS TABLE(user_id text,display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.user_id,u.display_name FROM public.workspace_memberships m JOIN public.users u ON u.id=m.user_id
 JOIN public.workspaces w ON w.id=m.workspace_id
 WHERE knowpilot.is_member(m.workspace_id) AND m.status='active' AND u.status='active'
 AND (CASE WHEN w.is_default OR u.role='admin' THEN u.role ELSE m.role END) IN ('admin','mentor')
 ORDER BY u.display_name
$$;
`;
