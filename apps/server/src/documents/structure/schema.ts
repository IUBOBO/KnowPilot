/** Append-only migration 20. Canonical artifacts and historical identities are never rewritten. */
export const DOCUMENT_STRUCTURE_SCHEMA=`
CREATE TABLE source_parse_artifacts (
 parse_id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id), owner_id text NOT NULL REFERENCES users(id),
 source_id text NOT NULL, document_id text REFERENCES documents(id) ON DELETE SET NULL,
 revision_binding integer, original_hash text NOT NULL CHECK(original_hash ~ '^[a-f0-9]{64}$'),
 artifact_uri text NOT NULL, artifact_hash text NOT NULL CHECK(artifact_hash ~ '^[a-f0-9]{64}$'),
 parser jsonb NOT NULL, ir_header jsonb NOT NULL, quality jsonb NOT NULL,
 status text NOT NULL CHECK(status IN ('candidate','needs_review','indexing','active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(source_id,revision_binding) REFERENCES source_versions(source_id,revision),
 UNIQUE(source_id,parse_id)
);
CREATE INDEX source_parse_by_source ON source_parse_artifacts(source_id,revision_binding);
CREATE TABLE source_nodes (
 parse_id text NOT NULL REFERENCES source_parse_artifacts(parse_id), node_id text NOT NULL,
 parent_node_id text, ordinal integer NOT NULL CHECK(ordinal>=0), kind text NOT NULL, canonical_text text NOT NULL, node_json jsonb NOT NULL,
 PRIMARY KEY(parse_id,node_id), FOREIGN KEY(parse_id,parent_node_id) REFERENCES source_nodes(parse_id,node_id) DEFERRABLE INITIALLY DEFERRED,
 UNIQUE(parse_id,ordinal)
);
CREATE TABLE source_spans (
 parse_id text NOT NULL, span_id text NOT NULL, node_id text NOT NULL, start_offset integer NOT NULL CHECK(start_offset>=0), end_offset integer NOT NULL CHECK(end_offset>=start_offset),
 page_index integer CHECK(page_index>=0), locator jsonb NOT NULL, PRIMARY KEY(parse_id,span_id), FOREIGN KEY(parse_id,node_id) REFERENCES source_nodes(parse_id,node_id)
);
CREATE INDEX source_spans_by_node ON source_spans(parse_id,node_id,start_offset);
CREATE FUNCTION knowpilot.can_edit_parse(pid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or(knowpilot.is_member(a.workspace_id) AND a.document_id IS NOT NULL AND knowpilot.document_readable(a.document_id)
 AND (a.owner_id=knowpilot.current_user_id() OR knowpilot.can_edit_source(a.source_id))),false)
 FROM public.source_parse_artifacts a WHERE a.parse_id=pid
$$;
CREATE FUNCTION knowpilot.can_read_parse(pid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or(knowpilot.can_edit_parse(a.parse_id) OR
 (a.status IN ('active','archived') AND a.revision_binding IS NOT NULL AND knowpilot.can_read_source(a.source_id)
 AND EXISTS(SELECT 1 FROM public.source_versions v WHERE v.source_id=a.source_id AND v.revision=a.revision_binding AND v.metadata->>'parseId'=a.parse_id))),false)
 FROM public.source_parse_artifacts a WHERE a.parse_id=pid
$$;
ALTER TABLE source_parse_artifacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY parse_read ON source_parse_artifacts FOR SELECT USING(knowpilot.can_read_parse(parse_id));
CREATE POLICY parse_insert ON source_parse_artifacts FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id() AND revision_binding IS NULL
 AND status IN ('candidate','needs_review') AND document_id=source_id AND EXISTS(SELECT 1 FROM documents d WHERE d.id=document_id AND (d.uploaded_by=knowpilot.current_user_id() OR knowpilot.can_edit_source(d.id))));
CREATE POLICY parse_update ON source_parse_artifacts FOR UPDATE USING(knowpilot.can_edit_parse(parse_id)) WITH CHECK(knowpilot.is_member(workspace_id));
ALTER TABLE source_nodes ENABLE ROW LEVEL SECURITY;
CREATE POLICY nodes_read ON source_nodes FOR SELECT USING(knowpilot.can_read_parse(parse_id));
CREATE POLICY nodes_insert ON source_nodes FOR INSERT WITH CHECK(knowpilot.can_edit_parse(parse_id) AND EXISTS(SELECT 1 FROM source_parse_artifacts a WHERE a.parse_id=source_nodes.parse_id AND a.status IN ('candidate','needs_review')));
ALTER TABLE source_spans ENABLE ROW LEVEL SECURITY;
CREATE POLICY spans_read ON source_spans FOR SELECT USING(knowpilot.can_read_parse(parse_id));
CREATE POLICY spans_insert ON source_spans FOR INSERT WITH CHECK(knowpilot.can_edit_parse(parse_id) AND EXISTS(SELECT 1 FROM source_parse_artifacts a WHERE a.parse_id=source_spans.parse_id AND a.status IN ('candidate','needs_review')));
CREATE FUNCTION knowpilot.immutable_document_projection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Immutable document projection' USING ERRCODE='23514'; END $$;
CREATE TRIGGER nodes_immutable BEFORE UPDATE OR DELETE ON source_nodes FOR EACH ROW EXECUTE FUNCTION knowpilot.immutable_document_projection();
CREATE TRIGGER spans_immutable BEFORE UPDATE OR DELETE ON source_spans FOR EACH ROW EXECUTE FUNCTION knowpilot.immutable_document_projection();
CREATE FUNCTION knowpilot.immutable_parse_artifact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['status','revision_binding','document_id'])<>(to_jsonb(OLD)-ARRAY['status','revision_binding','document_id']) THEN
  RAISE EXCEPTION 'Immutable document artifact' USING ERRCODE='23514'; END IF;
 IF OLD.revision_binding IS NOT NULL AND NEW.revision_binding IS DISTINCT FROM OLD.revision_binding THEN
  RAISE EXCEPTION 'Parse binding cannot be reassigned' USING ERRCODE='23514'; END IF;
 IF NEW.document_id IS DISTINCT FROM OLD.document_id AND NEW.document_id IS NOT NULL THEN
  RAISE EXCEPTION 'Document identity cannot be reassigned' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER artifact_immutable BEFORE UPDATE ON source_parse_artifacts FOR EACH ROW EXECUTE FUNCTION knowpilot.immutable_parse_artifact();
ALTER TABLE platform_sources ADD COLUMN active_parse_id text REFERENCES source_parse_artifacts(parse_id);
ALTER TABLE source_versions ADD COLUMN parse_id text REFERENCES source_parse_artifacts(parse_id);
ALTER TABLE source_parts ADD COLUMN parse_id text REFERENCES source_parse_artifacts(parse_id);
ALTER TABLE source_parts ADD COLUMN parent_id text;
ALTER TABLE source_parts ADD COLUMN source_ranges jsonb;
ALTER TABLE source_parts ADD COLUMN parent_ranges jsonb;
ALTER TABLE source_parts ADD COLUMN embedding_tokens integer;
ALTER TABLE source_parts ADD COLUMN retrieval_text text;
CREATE INDEX source_parts_by_parent ON source_parts(source_id,revision,parent_id) WHERE parent_id IS NOT NULL;
ALTER TABLE index_outbox ADD COLUMN parse_id text REFERENCES source_parse_artifacts(parse_id);
ALTER TABLE index_outbox ADD COLUMN retrieval_profile text;
CREATE TABLE workspace_rag_profiles (
 workspace_id text PRIMARY KEY REFERENCES workspaces(id), profile text NOT NULL CHECK(profile IN ('legacy','rag-v2')),
 revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workspace_rag_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profile_read ON workspace_rag_profiles FOR SELECT USING(knowpilot.is_member(workspace_id));
CREATE POLICY profile_write ON workspace_rag_profiles FOR ALL USING(knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id) IN ('admin','mentor'))
 WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id) IN ('admin','mentor'));
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;

// INSERT RETURNING evaluates SELECT policy before a table lookup can see its new row.
export const DOCUMENT_STRUCTURE_RLS_FIX=`
ALTER POLICY parse_read ON source_parse_artifacts USING(
 (owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id) AND document_id IS NOT NULL AND knowpilot.document_readable(document_id))
 OR knowpilot.can_read_parse(parse_id));
`;

// One immutable parse may be reused by a later chunk-policy version. Never rebind it.
export const DOCUMENT_PARSE_VERSION_READ=`
CREATE OR REPLACE FUNCTION knowpilot.can_read_parse(pid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or(knowpilot.can_edit_parse(a.parse_id) OR
 (a.status IN ('active','archived') AND a.revision_binding IS NOT NULL AND knowpilot.can_read_source(a.source_id)
 AND EXISTS(SELECT 1 FROM public.source_versions v WHERE v.source_id=a.source_id AND v.parse_id=a.parse_id
 AND knowpilot.source_version_readable(v.source_id,v.revision,'{}'::text[])))),false)
 FROM public.source_parse_artifacts a WHERE a.parse_id=pid
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
