/** New uploads are private until an explicit publication, including legacy API access. */
export const DOCUMENT_PLATFORM_SCHEMA = `
CREATE FUNCTION knowpilot.document_readable(did text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(bool_or((knowpilot.is_member(d.workspace_id) AND d.uploaded_by=knowpilot.current_user_id()) OR knowpilot.can_read_source(d.id)),false)
 FROM public.documents d WHERE d.id=did
$$;
DROP POLICY workspace_isolation ON documents;
CREATE POLICY document_read ON documents FOR SELECT USING(knowpilot.document_readable(id));
CREATE POLICY document_insert ON documents FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND uploaded_by=knowpilot.current_user_id());
CREATE POLICY document_update ON documents FOR UPDATE USING(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(id) AND (uploaded_by=knowpilot.current_user_id() OR knowpilot.member_role(workspace_id) IN ('admin','mentor'))) WITH CHECK(knowpilot.is_member(workspace_id));
CREATE POLICY document_delete ON documents FOR DELETE USING(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(id) AND (uploaded_by=knowpilot.current_user_id() OR knowpilot.member_role(workspace_id) IN ('admin','mentor')));
ALTER POLICY workspace_isolation ON doc_chunks USING(knowpilot.document_readable(doc_id)) WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(doc_id));
ALTER POLICY workspace_isolation ON archived_doc_chunks USING(knowpilot.document_readable(doc_id)) WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(doc_id));
ALTER POLICY workspace_isolation ON chunk_embeddings USING(EXISTS(SELECT 1 FROM public.doc_chunks c WHERE c.id=chunk_id)) WITH CHECK(knowpilot.is_member(workspace_id) AND EXISTS(SELECT 1 FROM public.doc_chunks c WHERE c.id=chunk_id));
ALTER POLICY workspace_isolation ON document_ingest_jobs USING(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(document_id)) WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(document_id));
ALTER POLICY workspace_isolation ON document_ingest_leases USING(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(document_id)) WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.document_readable(document_id));
ALTER POLICY workspace_isolation ON document_ingest_receipts USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id()) WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());
CREATE FUNCTION knowpilot.original_in_use(original text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT EXISTS(SELECT 1 FROM public.documents WHERE source_path=original) $$;
CREATE FUNCTION knowpilot.pending_worker_contexts(lane text) RETURNS TABLE(workspace_id text,user_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH pending AS (
 SELECT d.workspace_id,d.uploaded_by AS user_id FROM public.document_ingest_jobs j JOIN public.documents d ON d.id=j.document_id
 WHERE lane='documents' AND j.status IN ('QUEUED','PROCESSING','INDEXING')
 UNION SELECT d.workspace_id,s.owner_id FROM public.document_deletion_requests d JOIN public.platform_sources s ON s.id=d.document_id WHERE lane='documents'
 UNION SELECT m.workspace_id,m.owner_id FROM public.meeting_materials m WHERE lane='private-material' AND m.status IN ('queued','processing')
 UNION SELECT m.workspace_id,p.owner_id FROM public.progress_material_links m JOIN public.research_progress_updates p ON p.id=m.update_id WHERE lane='progress-material' AND m.status IN ('queued','processing')
 UNION SELECT g.workspace_id,g.actor FROM public.growth_advice g WHERE lane='growth-advice' AND g.state IN ('queued','running')
 ) SELECT DISTINCT p.workspace_id,p.user_id FROM pending p JOIN public.workspace_memberships m ON m.workspace_id=p.workspace_id AND m.user_id=p.user_id
 JOIN public.workspaces w ON w.id=m.workspace_id JOIN public.users u ON u.id=m.user_id WHERE m.status='active' AND w.status='active' AND u.status='active'
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
