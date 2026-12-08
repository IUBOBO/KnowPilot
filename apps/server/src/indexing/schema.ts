export const INDEX_PLATFORM_SCHEMA = `
ALTER TABLE platform_sources ADD COLUMN pending_revision integer, ADD COLUMN pending_generation text;
ALTER TABLE platform_sources ADD CONSTRAINT source_current_version FOREIGN KEY(id,current_revision) REFERENCES source_versions(source_id,revision) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE platform_sources ADD CONSTRAINT source_pending_version FOREIGN KEY(id,pending_revision) REFERENCES source_versions(source_id,revision) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE source_parts DROP CONSTRAINT source_parts_pkey;
ALTER TABLE source_parts ADD PRIMARY KEY(source_id,revision,id);
ALTER TABLE source_parts ADD COLUMN embedding bytea, ADD COLUMN embedding_model text, ADD COLUMN embedding_dim integer;
CREATE POLICY part_embedding_update ON source_parts FOR UPDATE USING(knowpilot.can_edit_source(source_id)) WITH CHECK(knowpilot.can_edit_source(source_id));
ALTER TABLE index_outbox ADD COLUMN model_key text NOT NULL DEFAULT '', ADD COLUMN collection_name text,
 ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE index_points (
 point_id uuid PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id),source_id text NOT NULL,revision integer NOT NULL,
 part_id text NOT NULL,generation text NOT NULL REFERENCES index_outbox(generation),model_key text NOT NULL,collection_name text NOT NULL,
 FOREIGN KEY(source_id,revision,part_id) REFERENCES source_parts(source_id,revision,id),UNIQUE(generation,source_id,part_id)
);
ALTER TABLE index_points ENABLE ROW LEVEL SECURITY;
CREATE POLICY point_read ON index_points FOR SELECT USING(knowpilot.can_read_source(source_id));
CREATE POLICY point_write ON index_points FOR ALL USING(knowpilot.can_edit_source(source_id)) WITH CHECK(knowpilot.can_edit_source(source_id) AND knowpilot.is_member(workspace_id));
CREATE TABLE platform_worker_fairness(workspace_id text PRIMARY KEY REFERENCES workspaces(id),last_served_at timestamptz NOT NULL DEFAULT '1970-01-01Z');
ALTER TABLE platform_worker_fairness ENABLE ROW LEVEL SECURITY;
ALTER TABLE research_topics ADD CONSTRAINT research_topic_partition_owner UNIQUE(workspace_id,id,owner_id);
ALTER TABLE runtime_partition_registry ADD CONSTRAINT runtime_topic_owner FOREIGN KEY(workspace_id,topic_id,owner_id)
 REFERENCES research_topics(workspace_id,id,owner_id) DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION knowpilot.source_readable(sid text,seen text[]) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE; d record; allowed boolean;
BEGIN
 IF sid=ANY(seen) OR cardinality(seen)>16 THEN RETURN false; END IF;
 SELECT * INTO s FROM public.platform_sources WHERE id=sid;
 IF NOT FOUND OR s.state='deleted' THEN RETURN false; END IF;
 IF knowpilot.is_member(s.workspace_id) AND s.owner_id=knowpilot.current_user_id() THEN RETURN true; END IF;
 IF s.state<>'published' THEN RETURN false; END IF;
 allowed:=(knowpilot.is_member(s.workspace_id) AND s.visibility='workspace') OR
 (knowpilot.is_member(knowpilot.current_workspace_id()) AND EXISTS(SELECT 1 FROM public.resource_grants g
 WHERE g.source_id=s.id AND g.source_workspace_id=s.workspace_id AND g.grantee_workspace_id=knowpilot.current_workspace_id()
 AND g.revoked_at IS NULL AND (g.grantee_user_id IS NULL OR g.grantee_user_id=knowpilot.current_user_id())));
 IF NOT coalesce(allowed,false) THEN RETURN false; END IF;
 IF s.kind IN ('wiki','faq') THEN
 FOR d IN SELECT dep.dependency_id,dep.dependency_revision,p.current_revision,p.state FROM public.source_dependencies dep
 JOIN public.platform_sources p ON p.id=dep.dependency_id WHERE dep.source_id=s.id AND dep.revision=s.current_revision LOOP
 IF d.state<>'published' OR d.current_revision<>d.dependency_revision OR NOT knowpilot.source_readable(d.dependency_id,seen||sid) THEN RETURN false; END IF;
 END LOOP; END IF;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION knowpilot.can_read_source(sid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT knowpilot.source_readable(sid,'{}'::text[])
$$;
CREATE FUNCTION knowpilot.source_grounded(sid text,rev integer,seen text[]) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE; d record;
BEGIN
 IF sid=ANY(seen) OR cardinality(seen)>16 THEN RETURN false; END IF;
 SELECT * INTO s FROM public.platform_sources WHERE id=sid;
 IF NOT FOUND OR s.state<>'published' OR s.current_revision<>rev OR NOT knowpilot.source_readable(sid,'{}'::text[]) THEN RETURN false; END IF;
 FOR d IN SELECT dependency_id,dependency_revision FROM public.source_dependencies WHERE source_id=sid AND revision=rev LOOP
 IF NOT knowpilot.source_grounded(d.dependency_id,d.dependency_revision,seen||sid) THEN RETURN false; END IF;
 END LOOP; RETURN true;
END $$;
CREATE FUNCTION knowpilot.source_is_grounded(sid text,rev integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT knowpilot.source_grounded(sid,rev,'{}'::text[])
$$;
CREATE FUNCTION knowpilot.claim_index_job() RETURNS TABLE(job_id text,workspace_id text,actor_id text,source_id text,revision integer,generation text,
 action text,model_key text,collection_name text,lease_token text,attempt integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE wid text; j public.index_outbox%ROWTYPE; actor text;
BEGIN
 UPDATE public.index_outbox o SET status='failed',error_code='actor_revoked',updated_at=now()
 WHERE o.status IN ('queued','processing') AND (o.status='queued' OR o.lease_until<now()) AND o.action='upsert'
 AND NOT EXISTS(SELECT 1 FROM public.source_versions v JOIN public.workspace_memberships m ON m.workspace_id=o.workspace_id AND m.user_id=v.author_id
 JOIN public.users u ON u.id=m.user_id WHERE v.source_id=o.source_id AND v.revision=o.revision AND m.status='active' AND u.status='active');
 UPDATE public.index_outbox o SET status='failed',error_code='retry_exhausted',updated_at=now() WHERE o.status='processing' AND o.lease_until<now() AND o.attempt>=5;
 INSERT INTO public.platform_worker_fairness(workspace_id) SELECT w.id FROM public.workspaces w ON CONFLICT DO NOTHING;
 SELECT f.workspace_id INTO wid FROM public.platform_worker_fairness f JOIN public.workspaces w ON w.id=f.workspace_id
 WHERE w.status='active' AND EXISTS(SELECT 1 FROM public.index_outbox o WHERE o.workspace_id=f.workspace_id AND o.attempt<5
 AND ((o.status='queued' AND o.next_attempt_at<=now()) OR (o.status='processing' AND o.lease_until<now())))
 ORDER BY f.last_served_at,f.workspace_id FOR UPDATE OF f SKIP LOCKED LIMIT 1;
 IF wid IS NULL THEN RETURN; END IF;
 SELECT * INTO j FROM public.index_outbox o WHERE o.workspace_id=wid AND o.attempt<5
 AND ((o.status='queued' AND o.next_attempt_at<=now()) OR (o.status='processing' AND o.lease_until<now()))
 ORDER BY o.created_at,o.id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF j.id IS NULL THEN RETURN; END IF;
 UPDATE public.platform_worker_fairness f SET last_served_at=clock_timestamp() WHERE f.workspace_id=wid;
 UPDATE public.index_outbox o SET status='processing',lease_token=gen_random_uuid()::text,lease_until=now()+interval '2 minutes',attempt=o.attempt+1,updated_at=now()
 WHERE o.id=j.id RETURNING o.* INTO j;
 SELECT v.author_id INTO actor FROM public.source_versions v WHERE v.source_id=j.source_id AND v.revision=j.revision;
 RETURN QUERY SELECT j.id,j.workspace_id,actor,j.source_id,j.revision,j.generation,j.action,j.model_key,j.collection_name,j.lease_token,j.attempt;
END $$;
CREATE FUNCTION knowpilot.fail_index_job(jid text,token text,reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.index_outbox o SET status=CASE WHEN o.attempt>=5 OR reason IN ('actor_revoked','model_unavailable') THEN 'failed' ELSE 'queued' END,
 error_code=left(reason,80),lease_until=NULL,lease_token=NULL,next_attempt_at=now()+interval '5 seconds'*power(2,least(o.attempt,6)),updated_at=now()
 WHERE o.id=jid AND o.lease_token=token AND o.status='processing';
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
