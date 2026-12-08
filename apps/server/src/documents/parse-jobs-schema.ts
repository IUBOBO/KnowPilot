/** Request receipts sit on the existing document_ingest_jobs/leases, not a second queue. */
export const PARSE_JOB_SCHEMA=`
CREATE TABLE document_parse_requests (
 id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 document_id text NOT NULL REFERENCES documents(id),request_key text NOT NULL,request_hash text NOT NULL,
 options jsonb NOT NULL,progress jsonb NOT NULL DEFAULT '{"state":"queued"}',cancel_requested boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,owner_id,request_key)
);
ALTER TABLE document_parse_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY parse_request_private ON document_parse_requests USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id() AND knowpilot.document_readable(document_id)) WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id() AND knowpilot.document_readable(document_id));
ALTER TABLE document_ingest_jobs ADD COLUMN rag_request_id text REFERENCES document_parse_requests(id);
ALTER TABLE document_ingest_jobs ADD COLUMN rag_retry_at bigint NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION knowpilot.pending_worker_contexts(lane text) RETURNS TABLE(workspace_id text,user_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH pending AS (
 SELECT d.workspace_id,coalesce(r.owner_id,d.uploaded_by) AS user_id FROM public.document_ingest_jobs j JOIN public.documents d ON d.id=j.document_id LEFT JOIN public.document_parse_requests r ON r.id=j.rag_request_id WHERE lane='documents' AND j.status IN ('QUEUED','PROCESSING','INDEXING')
 UNION SELECT d.workspace_id,s.owner_id FROM public.document_deletion_requests d JOIN public.platform_sources s ON s.id=d.document_id WHERE lane='documents'
 UNION SELECT m.workspace_id,m.owner_id FROM public.meeting_materials m WHERE lane='private-material' AND m.status IN ('queued','processing')
 UNION SELECT m.workspace_id,p.owner_id FROM public.progress_material_links m JOIN public.research_progress_updates p ON p.id=m.update_id WHERE lane='progress-material' AND m.status IN ('queued','processing')
 UNION SELECT g.workspace_id,g.actor FROM public.growth_advice g WHERE lane='growth-advice' AND g.state IN ('queued','running')
 ) SELECT DISTINCT p.workspace_id,p.user_id FROM pending p JOIN public.workspace_memberships m ON m.workspace_id=p.workspace_id AND m.user_id=p.user_id JOIN public.workspaces w ON w.id=m.workspace_id JOIN public.users u ON u.id=m.user_id WHERE m.status='active' AND w.status='active' AND u.status='active'
$$;
`;
