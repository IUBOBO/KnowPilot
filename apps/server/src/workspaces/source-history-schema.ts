export const SOURCE_HISTORY_SCHEMA = `
CREATE FUNCTION knowpilot.source_version_readable(sid text,rev integer,seen text[]) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE;v public.source_versions%ROWTYPE;d record;key text:=sid||':'||rev;
BEGIN
 IF key=ANY(seen) OR cardinality(seen)>16 THEN RETURN false; END IF;
 SELECT * INTO s FROM public.platform_sources WHERE id=sid;
 IF NOT FOUND OR NOT knowpilot.can_read_source(sid) THEN RETURN false; END IF;
 SELECT * INTO v FROM public.source_versions WHERE source_id=sid AND revision=rev;
 IF NOT FOUND THEN RETURN false; END IF;
 IF knowpilot.is_member(s.workspace_id) AND (s.owner_id=knowpilot.current_user_id() OR v.author_id=knowpilot.current_user_id()) THEN RETURN true; END IF;
 IF NOT((s.state='published' AND s.current_revision=rev) OR (v.metadata->>'visibility'='workspace' AND EXISTS(
  SELECT 1 FROM public.index_outbox o WHERE o.source_id=sid AND o.revision=rev AND o.action='upsert' AND o.status='completed'))) THEN RETURN false; END IF;
 FOR d IN SELECT dependency_id,dependency_revision FROM public.source_dependencies WHERE source_id=sid AND revision=rev LOOP
 IF NOT knowpilot.source_version_readable(d.dependency_id,d.dependency_revision,seen||key) THEN RETURN false; END IF;
 END LOOP;RETURN true;
END $$;
ALTER POLICY version_read ON source_versions USING(knowpilot.source_version_readable(source_id,revision,'{}'::text[]));
ALTER POLICY part_read ON source_parts USING(knowpilot.source_version_readable(source_id,revision,'{}'::text[]));
ALTER POLICY dependency_read ON source_dependencies USING(knowpilot.source_version_readable(source_id,revision,'{}'::text[])
 AND knowpilot.source_version_readable(dependency_id,dependency_revision,'{}'::text[]));
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
