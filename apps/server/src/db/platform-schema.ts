/** Applied by the migration owner; the HTTP/worker role must never own these objects. */
export const PLATFORM_SCHEMA = `
CREATE SCHEMA IF NOT EXISTS knowpilot;
CREATE TABLE IF NOT EXISTS public.users (
 id text PRIMARY KEY, username text NOT NULL UNIQUE, display_name text NOT NULL,
 password_hash text NOT NULL, role text NOT NULL CHECK(role IN ('admin','mentor','member')),
 group_id text, status text NOT NULL DEFAULT 'active', created_at text NOT NULL, updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS public.workspaces (
 id text PRIMARY KEY, name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.workspace_memberships (
 workspace_id text NOT NULL REFERENCES public.workspaces(id), user_id text NOT NULL REFERENCES public.users(id),
 role text NOT NULL CHECK(role IN ('admin','mentor','member')), status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), PRIMARY KEY(workspace_id,user_id)
);
CREATE TABLE IF NOT EXISTS public.legacy_workspace_mapping (
 user_id text PRIMARY KEY REFERENCES public.users(id), workspace_id text NOT NULL REFERENCES public.workspaces(id)
);
CREATE FUNCTION knowpilot.current_user_id() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('knowpilot.user_id',true),'')
$$;
CREATE FUNCTION knowpilot.current_workspace_id() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('knowpilot.workspace_id',true),'')
$$;
CREATE FUNCTION knowpilot.member_role(wid text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
 SELECT m.role FROM public.workspace_memberships m JOIN public.workspaces w ON w.id=m.workspace_id
 JOIN public.users u ON u.id=m.user_id
 WHERE m.workspace_id=wid AND m.user_id=knowpilot.current_user_id()
 AND m.status='active' AND w.status='active' AND u.status='active'
$$;
CREATE FUNCTION knowpilot.is_member(wid text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT wid=knowpilot.current_workspace_id() AND knowpilot.member_role(wid) IS NOT NULL
$$;
CREATE FUNCTION knowpilot.workspace_status(wid text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
 SELECT w.status FROM public.workspaces w WHERE w.id=wid AND EXISTS(
 SELECT 1 FROM public.workspace_memberships m WHERE m.workspace_id=wid AND m.user_id=knowpilot.current_user_id())
$$;
CREATE TABLE IF NOT EXISTS public.platform_sources (
 id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES public.workspaces(id),
 kind text NOT NULL CHECK(kind IN ('document','wiki','faq','record')), owner_id text NOT NULL REFERENCES public.users(id),
 visibility text NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','workspace')),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','published','withdrawn','deleted')),
 title text NOT NULL, current_revision integer NOT NULL DEFAULT 1 CHECK(current_revision>0),
 active_generation text, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id,id)
);
CREATE TABLE IF NOT EXISTS public.resource_grants (
 id text PRIMARY KEY, source_workspace_id text NOT NULL, source_id text NOT NULL,
 grantee_workspace_id text NOT NULL REFERENCES public.workspaces(id), grantee_user_id text REFERENCES public.users(id),
 permission text NOT NULL DEFAULT 'read' CHECK(permission='read'), revoked_at timestamptz,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 FOREIGN KEY(source_workspace_id,source_id) REFERENCES public.platform_sources(workspace_id,id),
 CHECK(source_workspace_id<>grantee_workspace_id OR grantee_user_id IS NOT NULL)
);
CREATE FUNCTION knowpilot.can_read_source(sid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or(
  (knowpilot.is_member(s.workspace_id) AND (s.owner_id=knowpilot.current_user_id() OR
     (s.state='published' AND s.visibility='workspace'))) OR
  (s.state='published' AND knowpilot.is_member(knowpilot.current_workspace_id()) AND EXISTS(
    SELECT 1 FROM public.resource_grants g WHERE g.source_id=s.id AND g.source_workspace_id=s.workspace_id
    AND g.grantee_workspace_id=knowpilot.current_workspace_id() AND g.revoked_at IS NULL
    AND (g.grantee_user_id IS NULL OR g.grantee_user_id=knowpilot.current_user_id())
  ))
 ),false) FROM public.platform_sources s WHERE s.id=sid AND s.state NOT IN ('withdrawn','deleted')
$$;
CREATE FUNCTION knowpilot.can_edit_source(sid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or(knowpilot.is_member(s.workspace_id) AND
  (s.owner_id=knowpilot.current_user_id() OR knowpilot.member_role(s.workspace_id) IN ('admin','mentor'))),false)
 FROM public.platform_sources s WHERE s.id=sid
$$;
CREATE TABLE IF NOT EXISTS public.source_versions (
 source_id text NOT NULL REFERENCES public.platform_sources(id), revision integer NOT NULL CHECK(revision>0),
 content_hash text NOT NULL CHECK(content_hash ~ '^[a-f0-9]{64}$'), body text NOT NULL,
 metadata jsonb NOT NULL DEFAULT '{}', author_id text NOT NULL REFERENCES public.users(id),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(source_id,revision)
);
CREATE TABLE IF NOT EXISTS public.source_parts (
 id text PRIMARY KEY, source_id text NOT NULL, revision integer NOT NULL,
 ordinal integer NOT NULL, body text NOT NULL, locator jsonb NOT NULL, record_kind text NOT NULL,
 FOREIGN KEY(source_id,revision) REFERENCES public.source_versions(source_id,revision),
 UNIQUE(source_id,revision,ordinal)
);
CREATE TABLE IF NOT EXISTS public.source_dependencies (
 source_id text NOT NULL, revision integer NOT NULL, dependency_id text NOT NULL,
 dependency_revision integer NOT NULL, PRIMARY KEY(source_id,revision,dependency_id),
 FOREIGN KEY(source_id,revision) REFERENCES public.source_versions(source_id,revision),
 FOREIGN KEY(dependency_id,dependency_revision) REFERENCES public.source_versions(source_id,revision),
 CHECK(source_id<>dependency_id)
);
CREATE TABLE IF NOT EXISTS public.platform_jobs (
 id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES public.workspaces(id), owner_id text NOT NULL REFERENCES public.users(id),
 kind text NOT NULL, idempotency_key text NOT NULL, input_hash text NOT NULL, input jsonb NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed','cancelled')),
 progress integer NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100), attempt integer NOT NULL DEFAULT 0,
 lease_until timestamptz, lease_token text, cancel_requested boolean NOT NULL DEFAULT false,
 result jsonb, error_code text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,owner_id,kind,idempotency_key)
);
CREATE TABLE IF NOT EXISTS public.index_outbox (
 id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES public.workspaces(id), source_id text NOT NULL REFERENCES public.platform_sources(id),
 revision integer NOT NULL, generation text NOT NULL UNIQUE, action text NOT NULL CHECK(action IN ('upsert','delete')),
 status text NOT NULL DEFAULT 'queued', attempt integer NOT NULL DEFAULT 0, lease_until timestamptz, lease_token text,
 error_code text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(source_id,revision) REFERENCES public.source_versions(source_id,revision)
);
CREATE TABLE IF NOT EXISTS public.model_consents (
 id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES public.workspaces(id), owner_id text NOT NULL REFERENCES public.users(id),
 provider text NOT NULL, model_id text NOT NULL, source_versions jsonb NOT NULL, max_requests integer NOT NULL CHECK(max_requests>0),
 max_tokens integer NOT NULL CHECK(max_tokens>0), requests integer NOT NULL DEFAULT 0, tokens integer NOT NULL DEFAULT 0,
 expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.runtime_partition_registry (
 partition_id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES public.workspaces(id), owner_id text NOT NULL REFERENCES public.users(id),
 topic_id text NOT NULL, legacy_path text NOT NULL UNIQUE, engine_version text NOT NULL,
 execution_node text, fencing_token bigint NOT NULL DEFAULT 0, lease_until timestamptz,
 UNIQUE(workspace_id,owner_id,topic_id)
);
CREATE TABLE IF NOT EXISTS public.platform_audit (
 id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES public.workspaces(id), actor_id text NOT NULL REFERENCES public.users(id),
 action text NOT NULL, object_id text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_sources_workspace ON public.platform_sources(workspace_id,state,kind);
CREATE INDEX resource_grants_recipient ON public.resource_grants(grantee_workspace_id,source_id) WHERE revoked_at IS NULL;
CREATE INDEX index_outbox_pending ON public.index_outbox(status,created_at);
CREATE INDEX platform_jobs_pending ON public.platform_jobs(status,created_at);

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_read ON public.workspaces FOR SELECT USING(knowpilot.is_member(id));
ALTER TABLE public.workspace_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_read ON public.workspace_memberships FOR SELECT USING(
 user_id=knowpilot.current_user_id() OR (knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id) IN ('admin','mentor')));
ALTER TABLE public.legacy_workspace_mapping ENABLE ROW LEVEL SECURITY;
CREATE POLICY mapping_read ON public.legacy_workspace_mapping FOR SELECT USING(user_id=knowpilot.current_user_id());
ALTER TABLE public.platform_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY source_read ON public.platform_sources FOR SELECT USING(knowpilot.can_read_source(id));
CREATE POLICY source_insert ON public.platform_sources FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());
CREATE POLICY source_update ON public.platform_sources FOR UPDATE USING(knowpilot.can_edit_source(id)) WITH CHECK(knowpilot.is_member(workspace_id));
ALTER TABLE public.resource_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY grant_read ON public.resource_grants FOR SELECT USING(knowpilot.can_edit_source(source_id) OR
 (knowpilot.is_member(grantee_workspace_id) AND (grantee_user_id IS NULL OR grantee_user_id=knowpilot.current_user_id())));
CREATE POLICY grant_write ON public.resource_grants FOR ALL USING(knowpilot.is_member(source_workspace_id) AND knowpilot.member_role(source_workspace_id) IN ('admin','mentor'))
 WITH CHECK(knowpilot.is_member(source_workspace_id) AND knowpilot.member_role(source_workspace_id) IN ('admin','mentor'));
ALTER TABLE public.source_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY version_read ON public.source_versions FOR SELECT USING(knowpilot.can_read_source(source_id));
CREATE POLICY version_write ON public.source_versions FOR INSERT WITH CHECK(knowpilot.can_edit_source(source_id) AND author_id=knowpilot.current_user_id());
ALTER TABLE public.source_parts ENABLE ROW LEVEL SECURITY;
CREATE POLICY part_read ON public.source_parts FOR SELECT USING(knowpilot.can_read_source(source_id));
CREATE POLICY part_write ON public.source_parts FOR INSERT WITH CHECK(knowpilot.can_edit_source(source_id));
ALTER TABLE public.source_dependencies ENABLE ROW LEVEL SECURITY;
CREATE POLICY dependency_read ON public.source_dependencies FOR SELECT USING(knowpilot.can_read_source(source_id) AND knowpilot.can_read_source(dependency_id));
CREATE POLICY dependency_write ON public.source_dependencies FOR INSERT WITH CHECK(knowpilot.can_edit_source(source_id) AND knowpilot.can_read_source(dependency_id));
`;

export const OWNED_TABLES = ['platform_jobs','model_consents','runtime_partition_registry'] as const;
export const WORKSPACE_TABLES = ['index_outbox','platform_audit'] as const;

export function remainingPlatformPolicies(): string {
  return [
    ...OWNED_TABLES.map(table => `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY owned ON public.${table} FOR ALL USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id())
      WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());`),
    ...WORKSPACE_TABLES.map(table => `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY workspace ON public.${table} FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));`),
    'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;',
  ].join('\n');
}
