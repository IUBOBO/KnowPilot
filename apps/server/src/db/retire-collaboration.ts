import { RETIRED_COLLABORATION_TABLES } from './retired-tables.ts';

// Source IDs, version hashes, grants and dependency edges are also used by saved answers.
export const RETIRE_COLLABORATION = `
CREATE OR REPLACE FUNCTION knowpilot.pending_worker_contexts(lane text)
RETURNS TABLE(workspace_id text,user_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH pending AS (
   SELECT d.workspace_id,coalesce(r.owner_id,d.uploaded_by) AS user_id
   FROM public.document_ingest_jobs j JOIN public.documents d ON d.id=j.document_id
   LEFT JOIN public.document_parse_requests r ON r.id=j.rag_request_id
   WHERE lane='documents' AND j.status IN ('QUEUED','PROCESSING','INDEXING')
   UNION
   SELECT d.workspace_id,s.owner_id FROM public.document_deletion_requests d
   JOIN public.platform_sources s ON s.id=d.document_id WHERE lane='documents'
 )
 SELECT DISTINCT p.workspace_id,p.user_id FROM pending p
 JOIN public.workspace_memberships m USING(workspace_id,user_id)
 JOIN public.workspaces w ON w.id=m.workspace_id JOIN public.users u ON u.id=m.user_id
 WHERE m.status='active' AND w.status='active' AND u.status='active'
$$;
DROP TRIGGER IF EXISTS meeting_revoke_user_access ON users;
DROP VIEW meeting_subject_access;
DROP TABLE ${RETIRED_COLLABORATION_TABLES.join(', ')};
DROP FUNCTION IF EXISTS knowpilot.revoke_legacy_meeting_access(),knowpilot.meeting_snapshot_on_create(),
 knowpilot.meeting_open_after_hold(),knowpilot.meeting_sources_changed(),knowpilot.revoke_submitted_record(),
 knowpilot.archive_agent_draft(),knowpilot.history_material_revision();

CREATE OR REPLACE FUNCTION knowpilot.source_readable(sid text,seen text[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE; dep record;
BEGIN
 IF sid=ANY(seen) OR cardinality(seen)>16 THEN RETURN false; END IF;
 SELECT * INTO s FROM public.platform_sources WHERE id=sid;
 IF NOT FOUND OR s.state='deleted' THEN RETURN false; END IF;
 IF knowpilot.is_member(s.workspace_id) AND s.owner_id=knowpilot.current_user_id() THEN RETURN true; END IF;
 IF s.state<>'published' THEN RETURN false; END IF;
 IF NOT coalesce((knowpilot.is_member(s.workspace_id) AND s.visibility='workspace') OR
   (knowpilot.is_member(knowpilot.current_workspace_id()) AND EXISTS(SELECT 1 FROM public.resource_grants g
    WHERE g.source_id=s.id AND g.source_workspace_id=s.workspace_id AND g.grantee_workspace_id=knowpilot.current_workspace_id()
    AND g.revoked_at IS NULL AND (g.grantee_user_id IS NULL OR g.grantee_user_id=knowpilot.current_user_id()))), false)
 THEN RETURN false; END IF;
 FOR dep IN SELECT d.dependency_id,d.dependency_revision,p.current_revision,p.state FROM public.source_dependencies d
 JOIN public.platform_sources p ON p.id=d.dependency_id WHERE d.source_id=s.id AND d.revision=s.current_revision LOOP
   IF dep.state<>'published' OR dep.current_revision<>dep.dependency_revision OR
      NOT knowpilot.source_readable(dep.dependency_id,seen||sid) THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;

INSERT INTO documents(id,workspace_id,material,title,uploaded_by,status,created_at,content_hash,file_name,byte_size)
 SELECT s.id,s.workspace_id,'knowledge',s.title,s.owner_id,'ready',v.created_at,v.content_hash,s.title||'.md',octet_length(v.body)
 FROM platform_sources s JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision
 WHERE s.kind IN ('wiki','faq') AND s.state<>'deleted';
UPDATE source_versions v SET metadata=v.metadata||jsonb_build_object('origin','converted-knowledge','material','knowledge','originalHash',v.content_hash,'fileName',s.title||'.md')
 FROM platform_sources s WHERE s.id=v.source_id AND s.kind IN ('wiki','faq');
UPDATE source_parts p SET locator=p.locator||jsonb_build_object('chunkId',p.id,'legacyRecordKind',p.record_kind),
 record_kind='document_chunk' FROM platform_sources s WHERE s.id=p.source_id AND s.kind IN ('wiki','faq');
UPDATE platform_sources SET kind='document' WHERE kind IN ('wiki','faq');
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
ALTER TABLE platform_sources DROP CONSTRAINT platform_sources_kind_check,
 ADD CONSTRAINT platform_sources_kind_check CHECK(kind IN ('document','record'));
UPDATE chat_turns SET job_id=NULL WHERE job_id IN (SELECT id FROM platform_jobs WHERE kind IN ('wiki','faq'));
DELETE FROM platform_jobs WHERE kind IN ('wiki','faq');
UPDATE model_consents SET revoked_at=coalesce(revoked_at,now()),preview='{}'
 WHERE preview->>'kind' IN ('wiki','faq');
DROP TABLE knowledge_proposal_events, knowledge_proposals, faq_import_batches;
ALTER TABLE platform_jobs ADD CONSTRAINT retired_job_kinds CHECK(kind NOT IN ('wiki','faq'));
`;
