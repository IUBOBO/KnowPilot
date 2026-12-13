// Parse requests belong to a document. Removing that document also removes its ingest jobs.
export const DOCUMENT_DELETION_SCHEMA = `
ALTER TABLE document_parse_requests DROP CONSTRAINT document_parse_requests_document_id_fkey,
  ADD CONSTRAINT document_parse_requests_document_id_fkey FOREIGN KEY(document_id)
    REFERENCES documents(id) ON DELETE CASCADE;

UPDATE document_deletion_requests r SET actor_id=coalesce(
  (SELECT uploaded_by FROM documents d WHERE d.id=r.document_id),
  (SELECT owner_id FROM platform_sources s WHERE s.id=r.document_id),
  (SELECT m.user_id FROM workspace_memberships m JOIN users u ON u.id=m.user_id
    WHERE m.workspace_id=r.workspace_id AND m.status='active' AND u.status='active'
      AND (m.role='admin' OR u.role='admin') ORDER BY m.user_id LIMIT 1)
) WHERE actor_id IS NULL;

CREATE OR REPLACE FUNCTION knowpilot.pending_worker_contexts(lane text)
RETURNS TABLE(workspace_id text,user_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH pending AS (
   SELECT d.workspace_id,coalesce(r.owner_id,d.uploaded_by) AS user_id
   FROM public.document_ingest_jobs j JOIN public.documents d ON d.id=j.document_id
   LEFT JOIN public.document_parse_requests r ON r.id=j.rag_request_id
   WHERE lane='documents' AND j.status IN ('QUEUED','PROCESSING','INDEXING')
   UNION
   SELECT d.workspace_id,d.actor_id FROM public.document_deletion_requests d WHERE lane='documents'
 )
 SELECT DISTINCT p.workspace_id,p.user_id FROM pending p
 JOIN public.workspace_memberships m USING(workspace_id,user_id)
 JOIN public.workspaces w ON w.id=m.workspace_id JOIN public.users u ON u.id=m.user_id
 WHERE m.status='active' AND w.status='active' AND u.status='active'
$$;
`;
