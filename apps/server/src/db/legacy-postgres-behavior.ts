/** Explicit compatibility functions for the existing JSON text fields; no runtime SQL rewriting. */
export const LEGACY_POSTGRES_BEHAVIOR = `
CREATE OR REPLACE FUNCTION public.json_valid(value text) RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN PERFORM value::jsonb; RETURN CASE WHEN value IS NULL THEN 0 ELSE 1 END;
EXCEPTION WHEN invalid_text_representation THEN RETURN 0; END
$$;
CREATE OR REPLACE FUNCTION public.json_extract(value text,path text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE value::jsonb #> string_to_array(substr(path,3),'.')
 WHEN 'true'::jsonb THEN '1' WHEN 'false'::jsonb THEN '0'
 ELSE value::jsonb #>> string_to_array(substr(path,3),'.') END
$$;
CREATE OR REPLACE FUNCTION public.json_type(value text,path text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_typeof(value::jsonb #> string_to_array(substr(path,3),'.'))
$$;
CREATE OR REPLACE FUNCTION public.json_each(value text) RETURNS TABLE(key text,value text) LANGUAGE sql IMMUTABLE AS $$
 SELECT key,value FROM jsonb_each_text(CASE WHEN jsonb_typeof($1::jsonb)='object' THEN $1::jsonb ELSE '{}'::jsonb END)
 UNION ALL SELECT (ordinality-1)::text,value FROM jsonb_array_elements_text(
 CASE WHEN jsonb_typeof($1::jsonb)='array' THEN $1::jsonb ELSE '[]'::jsonb END) WITH ORDINALITY
$$;
CREATE OR REPLACE FUNCTION public.instr(value text,fragment text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT position(fragment IN value) $$;

CREATE OR REPLACE FUNCTION knowpilot.bump_legacy_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.revision=OLD.revision THEN NEW.revision=OLD.revision+1; END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS submissions_revision ON submissions;
CREATE TRIGGER submissions_revision BEFORE UPDATE ON submissions FOR EACH ROW EXECUTE FUNCTION knowpilot.bump_legacy_revision();
DROP TRIGGER IF EXISTS patents_revision ON patents;
CREATE TRIGGER patents_revision BEFORE UPDATE ON patents FOR EACH ROW EXECUTE FUNCTION knowpilot.bump_legacy_revision();
DROP TRIGGER IF EXISTS theses_revision ON theses;
CREATE TRIGGER theses_revision BEFORE UPDATE ON theses FOR EACH ROW EXECUTE FUNCTION knowpilot.bump_legacy_revision();
CREATE OR REPLACE FUNCTION knowpilot.archive_document_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN DELETE FROM archived_doc_chunks WHERE workspace_id=OLD.workspace_id AND doc_id=OLD.id; RETURN OLD; END
$$;
DROP TRIGGER IF EXISTS archived_doc_chunks_document_delete ON documents;
CREATE TRIGGER archived_doc_chunks_document_delete AFTER DELETE ON documents FOR EACH ROW EXECUTE FUNCTION knowpilot.archive_document_delete();
CREATE OR REPLACE FUNCTION knowpilot.prevent_pending_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF EXISTS(SELECT 1 FROM document_deletion_requests WHERE workspace_id=NEW.workspace_id AND document_id=NEW.document_id)
 THEN RAISE EXCEPTION 'document deletion in progress'; END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS prevent_pending_document_publication ON knowledge_entries;
CREATE TRIGGER prevent_pending_document_publication BEFORE UPDATE OF document_id ON knowledge_entries FOR EACH ROW EXECUTE FUNCTION knowpilot.prevent_pending_publication();
CREATE OR REPLACE FUNCTION knowpilot.revoke_legacy_meeting_access() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN IF NEW.status='disabled' OR OLD.role<>NEW.role THEN
 UPDATE public.meeting_memberships SET active=0,can_create_series=0 WHERE user_id=NEW.id;
 DELETE FROM public.meeting_mentor_assignments WHERE mentor_id=NEW.id OR student_id=NEW.id;
 DELETE FROM public.meeting_series_managers WHERE user_id=NEW.id;
 END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS meeting_revoke_user_access ON users;
CREATE TRIGGER meeting_revoke_user_access AFTER UPDATE OF status,role ON users FOR EACH ROW EXECUTE FUNCTION knowpilot.revoke_legacy_meeting_access();
CREATE OR REPLACE FUNCTION knowpilot.meeting_snapshot_on_create() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO meeting_participants(occurrence_id,user_id,display_name,included,origin,workspace_id)
 SELECT NEW.id,u.id,u.display_name,1,'generated',NEW.workspace_id
 FROM meeting_series_scopes s JOIN meeting_memberships m ON m.group_id=s.group_id AND m.active=1
 JOIN users u ON u.id=m.user_id AND u.status='active' WHERE s.id=NEW.series_id AND s.workspace_id=NEW.workspace_id;
 RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS meeting_snapshot_on_create ON meeting_occurrences;
CREATE TRIGGER meeting_snapshot_on_create AFTER INSERT ON meeting_occurrences FOR EACH ROW EXECUTE FUNCTION knowpilot.meeting_snapshot_on_create();
CREATE OR REPLACE FUNCTION knowpilot.meeting_open_after_hold() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.status='held' AND OLD.status<>'held' THEN NEW.submission_open=1; END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS meeting_open_after_hold ON meeting_occurrences;
CREATE TRIGGER meeting_open_after_hold BEFORE UPDATE OF status ON meeting_occurrences FOR EACH ROW EXECUTE FUNCTION knowpilot.meeting_open_after_hold();
CREATE OR REPLACE FUNCTION knowpilot.meeting_sources_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF OLD.revision<>NEW.revision THEN DELETE FROM meeting_record_drafts WHERE workspace_id=NEW.workspace_id AND occurrence_id=NEW.occurrence_id AND owner_id=NEW.owner_id; END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS meeting_record_sources_changed ON meeting_submissions;
CREATE TRIGGER meeting_record_sources_changed AFTER UPDATE OF revision ON meeting_submissions FOR EACH ROW EXECUTE FUNCTION knowpilot.meeting_sources_changed();
CREATE OR REPLACE FUNCTION knowpilot.revoke_submitted_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF OLD.state='submitted' AND NEW.state='draft' THEN
 INSERT INTO meeting_record_revocations(version_id,actor_id,reason,created_at,workspace_id)
 SELECT id,NEW.owner_id,'原始提交已撤回',now(),NEW.workspace_id FROM meeting_record_versions
 WHERE workspace_id=NEW.workspace_id AND occurrence_id=NEW.occurrence_id AND owner_id=NEW.owner_id ON CONFLICT DO NOTHING;
 END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS revoke_submitted_record ON meeting_submissions;
CREATE TRIGGER revoke_submitted_record AFTER UPDATE OF state ON meeting_submissions FOR EACH ROW EXECUTE FUNCTION knowpilot.revoke_submitted_record();
CREATE OR REPLACE FUNCTION knowpilot.archive_agent_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.origin='agent' THEN
 INSERT INTO meeting_record_agent_originals(occurrence_id,owner_id,source_version,revision,items_json,created_at,workspace_id)
 VALUES(NEW.occurrence_id,NEW.owner_id,NEW.source_version,NEW.revision,NEW.items_json,NEW.updated_at,NEW.workspace_id);
 END IF; RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS archive_created_agent_draft ON meeting_record_drafts;
CREATE TRIGGER archive_created_agent_draft AFTER INSERT ON meeting_record_drafts FOR EACH ROW EXECUTE FUNCTION knowpilot.archive_agent_draft();
DROP TRIGGER IF EXISTS archive_updated_agent_draft ON meeting_record_drafts;
CREATE TRIGGER archive_updated_agent_draft AFTER UPDATE ON meeting_record_drafts FOR EACH ROW EXECUTE FUNCTION knowpilot.archive_agent_draft();
CREATE OR REPLACE FUNCTION knowpilot.history_material_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.first_revision=(SELECT revision FROM research_progress_updates WHERE workspace_id=NEW.workspace_id AND id=NEW.update_id); RETURN NEW; END
$$;
DROP TRIGGER IF EXISTS history_material_revision ON progress_material_links;
CREATE TRIGGER history_material_revision BEFORE INSERT ON progress_material_links FOR EACH ROW EXECUTE FUNCTION knowpilot.history_material_revision();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
