/** ACL changes are immediate and independent of embedding availability. */
export const DOCUMENT_VISIBILITY_SCHEMA=`
CREATE FUNCTION knowpilot.set_document_visibility(sid text,expected integer,expected_organization integer,new_visibility text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.platform_sources%ROWTYPE;
BEGIN
 SELECT * INTO s FROM public.platform_sources WHERE id=sid FOR UPDATE;
 IF NOT FOUND OR NOT knowpilot.can_edit_source(sid) OR NOT knowpilot.can_read_source(sid) OR s.kind<>'document' OR s.state<>'published' OR s.workspace_id<>knowpilot.current_workspace_id() THEN RAISE EXCEPTION 'visibility denied' USING ERRCODE='42501'; END IF;
 IF s.current_revision<>expected OR s.organization_revision<>expected_organization THEN RAISE EXCEPTION 'source changed' USING ERRCODE='40001'; END IF;
 IF new_visibility NOT IN ('private','workspace') OR (new_visibility='workspace' AND knowpilot.member_role(s.workspace_id) NOT IN ('admin','mentor')) THEN RAISE EXCEPTION 'visibility denied' USING ERRCODE='42501'; END IF;
 UPDATE public.index_outbox SET status='superseded',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE source_id=sid AND generation=s.pending_generation AND status IN ('queued','processing','failed');
 UPDATE public.platform_sources SET visibility=new_visibility,pending_revision=NULL,pending_generation=NULL,organization_revision=organization_revision+1,updated_at=now() WHERE id=sid;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES(gen_random_uuid()::text,s.workspace_id,knowpilot.current_user_id(),'source.visibility',sid,jsonb_build_object('visibility',new_visibility,'revision',expected));
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
