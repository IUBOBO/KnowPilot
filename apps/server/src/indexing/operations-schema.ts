export const INDEX_OPERATIONS_SCHEMA = `
ALTER TABLE source_parts ADD COLUMN embedding_hash text;
ALTER TABLE index_outbox ADD COLUMN diagnostics jsonb NOT NULL DEFAULT '[]',ADD COLUMN point_count integer NOT NULL DEFAULT 0,ADD COLUMN dense_count integer NOT NULL DEFAULT 0;
CREATE FUNCTION knowpilot.dependencies_are_current(sid text,rev integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT knowpilot.can_edit_source(sid) AND NOT EXISTS(SELECT 1 FROM public.source_dependencies d WHERE d.source_id=sid AND d.revision=rev
 AND NOT knowpilot.source_grounded(d.dependency_id,d.dependency_revision,ARRAY[sid]))
$$;
CREATE FUNCTION knowpilot.withdraw_source(sid text,expected integer,deleted boolean DEFAULT false) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE; jid text:=gen_random_uuid()::text;
BEGIN
 IF NOT knowpilot.can_edit_source(sid) THEN RAISE EXCEPTION 'source change denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.platform_sources WHERE id=sid FOR UPDATE;
 IF s.workspace_id<>knowpilot.current_workspace_id() OR s.current_revision<>expected THEN RAISE EXCEPTION 'source revision changed' USING ERRCODE='40001'; END IF;
 UPDATE public.platform_sources SET state=CASE WHEN deleted THEN 'deleted' ELSE 'withdrawn' END,pending_revision=NULL,pending_generation=NULL,updated_at=now() WHERE id=sid;
 UPDATE public.index_outbox SET status='superseded',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE source_id=sid AND action='upsert' AND status IN ('queued','processing');
 INSERT INTO public.index_outbox(id,workspace_id,source_id,revision,generation,action) VALUES(jid,s.workspace_id,sid,s.current_revision,gen_random_uuid()::text,'delete');
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id) VALUES(gen_random_uuid()::text,s.workspace_id,knowpilot.current_user_id(),'source.withdraw',sid);
 RETURN jid;
END $$;
CREATE FUNCTION knowpilot.index_cleanup_generations(jid text,token text) RETURNS TABLE(generation text,collection_name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT DISTINCT p.generation,p.collection_name FROM public.index_outbox j JOIN public.platform_sources s ON s.id=j.source_id
 JOIN public.index_points p ON p.source_id=j.source_id AND p.workspace_id=j.workspace_id JOIN public.index_outbox original ON original.generation=p.generation
 WHERE j.id=jid AND j.lease_token=token AND j.action='delete' AND j.status='processing' AND j.lease_until>now() AND original.created_at<=j.created_at
 AND (s.state IN ('deleted','withdrawn') OR p.generation IS DISTINCT FROM s.active_generation)
$$;
CREATE FUNCTION knowpilot.complete_index_cleanup(jid text,token text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 UPDATE public.index_outbox SET status='completed',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=jid AND lease_token=token AND action='delete' AND status='processing'
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
