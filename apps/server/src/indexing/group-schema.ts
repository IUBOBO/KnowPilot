export const GROUP_SOURCE_SCHEMA = `
CREATE FUNCTION knowpilot.source_group_readable(sid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH RECURSIVE lineage(id,revision,path) AS (
  SELECT s.id,s.current_revision,ARRAY[s.id] FROM public.platform_sources s WHERE s.id=sid AND knowpilot.source_grounded(s.id,s.current_revision,'{}'::text[])
  UNION ALL SELECT d.dependency_id,d.dependency_revision,l.path||d.dependency_id FROM lineage l
  JOIN public.source_dependencies d ON d.source_id=l.id AND d.revision=l.revision WHERE cardinality(l.path)<17 AND NOT d.dependency_id=ANY(l.path)
 ) SELECT knowpilot.is_member(knowpilot.current_workspace_id()) AND EXISTS(SELECT 1 FROM lineage) AND NOT EXISTS(
 SELECT 1 FROM lineage l JOIN public.platform_sources s ON s.id=l.id WHERE s.state<>'published' OR s.current_revision<>l.revision OR NOT(
  (s.workspace_id=knowpilot.current_workspace_id() AND s.visibility='workspace') OR EXISTS(
   SELECT 1 FROM public.resource_grants g WHERE g.source_id=s.id AND g.source_workspace_id=s.workspace_id AND g.grantee_workspace_id=knowpilot.current_workspace_id()
    AND g.grantee_user_id IS NULL AND g.revoked_at IS NULL)))
$$;
CREATE OR REPLACE FUNCTION knowpilot.index_cleanup_generations(jid text,token text) RETURNS TABLE(generation text,collection_name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT original.generation,original.collection_name FROM public.index_outbox j JOIN public.platform_sources s ON s.id=j.source_id
 JOIN public.index_outbox original ON original.source_id=j.source_id AND original.workspace_id=j.workspace_id
 WHERE j.id=jid AND j.lease_token=token AND j.action='delete' AND j.status='processing' AND j.lease_until>now()
 AND original.action='upsert' AND original.collection_name IS NOT NULL AND original.created_at<=j.created_at
 AND (s.state IN ('deleted','withdrawn') OR original.generation IS DISTINCT FROM s.active_generation)
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
