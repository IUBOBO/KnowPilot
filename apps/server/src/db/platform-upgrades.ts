import { DEFAULT_LIBRARY_SCHEMA } from '../workspaces/default-library-schema.ts';
import { WORKSPACE_ADMIN_PERMISSIONS } from '../workspaces/admin-permissions-schema.ts';
import {HISTORY_PREFERENCE_SCHEMA} from '../chat/history-preference.ts';
import {QUESTION_WATCH_SCHEMA} from '../chat/question-watch-schema.ts';
import { SOURCE_OBJECTIONS_SCHEMA } from '../knowledge/objection-schema.ts';
import { PERSONAL_TODOS_POSTGRES } from './legacy-schemas/personal-todos.ts';
import {RULE_PERIOD_SCHEMA} from '../knowledge/rule-period-schema.ts';
import {SUBMISSION_TEMPLATE_SCHEMA} from './legacy-schemas/submission-templates.ts';
import {REVISION_CHECKLIST_SCHEMA} from '../knowledge/revision-checklist-schema.ts';
import {RETIRE_COLLABORATION} from './retire-collaboration.ts';
import {CHAT_HISTORY_SCHEMA, CHAT_BRANCH_SCHEMA} from '../chat/schema.ts';
import {PARSE_JOB_SCHEMA} from '../documents/parse-jobs-schema.ts';
import {DOCUMENT_STRUCTURE_SCHEMA,DOCUMENT_STRUCTURE_RLS_FIX,DOCUMENT_PARSE_VERSION_READ} from '../documents/structure/schema.ts';
import {SHARED_ACTIVE_INDEX_SCHEMA} from '../retrieval/schema.ts';
import {KNOWLEDGE_SCHEDULING_SCHEMA} from '../knowledge/scheduling-schema.ts';
import {CHUNK_PREVIEW_SCHEMA} from '../documents/chunk-preview-schema.ts';
import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';
import { INDEX_PLATFORM_SCHEMA } from '../indexing/schema.ts';
import { INDEX_OPERATIONS_SCHEMA } from '../indexing/operations-schema.ts';
import { GROUP_SOURCE_SCHEMA } from '../indexing/group-schema.ts';
import { SOURCE_HISTORY_SCHEMA } from '../workspaces/source-history-schema.ts';
import { DOCUMENT_DELETION_SCHEMA } from '../documents/deletion-schema.ts';
import { DOCUMENT_PLATFORM_SCHEMA } from '../documents/platform-schema.ts';
import { KNOWLEDGE_WORKFLOW_SCHEMA } from '../knowledge/platform-schema.ts';
import { FAQ_IMPORT_SCHEMA } from '../knowledge/import-schema.ts';
import { LEGACY_IDENTITY_SCHEMA } from './identity-schema.ts';
import { KNOWLEDGE_DIRECTORY_SCHEMA } from '../knowledge/directory-schema.ts';
import { QQ_PLATFORM_SCHEMA, QQ_GATEWAY_SCHEMA, QQ_WEBHOOK_GROUP_SCHEMA } from '../im/qq/schema.ts';
import { SHARING_SCHEMA } from '../workspaces/sharing-schema.ts';
import { DOCUMENT_VISIBILITY_SCHEMA } from '../documents/visibility-schema.ts';

const CONTROLS = `
CREATE FUNCTION knowpilot.list_workspaces() RETURNS TABLE(id text,name text,status text,revision integer) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
 SELECT w.id,w.name,w.status,w.revision FROM public.workspaces w
 JOIN public.workspace_memberships m ON m.workspace_id=w.id JOIN public.users u ON u.id=m.user_id
 WHERE m.user_id=knowpilot.current_user_id() AND m.status='active' AND u.status='active' AND w.status='active' ORDER BY w.created_at,w.id
$$;
CREATE FUNCTION knowpilot.create_workspace(wid text,title text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=knowpilot.current_user_id() AND status='active' AND role='admin') THEN
 RAISE EXCEPTION 'workspace creation denied' USING ERRCODE='42501'; END IF;
 INSERT INTO public.workspaces(id,name) VALUES(wid,title);
 INSERT INTO public.workspace_memberships(workspace_id,user_id,role) VALUES(wid,knowpilot.current_user_id(),'admin');
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id) VALUES(gen_random_uuid()::text,wid,knowpilot.current_user_id(),'workspace.create',wid);
END $$;
CREATE FUNCTION knowpilot.update_membership(target text,new_role text,new_status text,expected integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE wid text:=knowpilot.current_workspace_id(); result integer;
BEGIN
 IF knowpilot.member_role(wid)<>'admin' OR NOT knowpilot.is_member(wid) THEN RAISE EXCEPTION 'membership update denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.workspaces WHERE id=wid FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.workspace_memberships WHERE workspace_id=wid AND user_id=target AND role='admin' AND status='active')
 AND (new_role<>'admin' OR new_status<>'active') AND (SELECT count(*) FROM public.workspace_memberships WHERE workspace_id=wid AND role='admin' AND status='active')<2
 THEN RAISE EXCEPTION 'cannot remove the last workspace admin' USING ERRCODE='23514'; END IF;
 UPDATE public.workspace_memberships SET role=new_role,status=new_status,revision=revision+1
 WHERE workspace_id=wid AND user_id=target AND revision=expected RETURNING revision INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'membership revision changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id) VALUES(gen_random_uuid()::text,wid,knowpilot.current_user_id(),'membership.update',target);
 RETURN result;
END $$;
CREATE FUNCTION knowpilot.add_member(target text,new_role text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE wid text:=knowpilot.current_workspace_id();
BEGIN
 IF knowpilot.member_role(wid)<>'admin' OR NOT knowpilot.is_member(wid) THEN RAISE EXCEPTION 'membership add denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=target AND status='active') THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='23503'; END IF;
 INSERT INTO public.workspace_memberships(workspace_id,user_id,role) VALUES(wid,target,new_role);
 INSERT INTO public.legacy_workspace_mapping(user_id,workspace_id) VALUES(target,wid) ON CONFLICT(user_id) DO NOTHING;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id) VALUES(gen_random_uuid()::text,wid,knowpilot.current_user_id(),'membership.add',target);
END $$;
CREATE FUNCTION knowpilot.worker_contexts() RETURNS TABLE(workspace_id text,user_id text) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
 SELECT m.workspace_id,m.user_id FROM public.workspace_memberships m JOIN public.workspaces w ON w.id=m.workspace_id
 JOIN public.users u ON u.id=m.user_id WHERE m.status='active' AND w.status='active' AND u.status='active' ORDER BY m.workspace_id,m.user_id
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;

const PRIVATE_LEGACY_OWNERS:Record<string,string> = {
  research_notes:'owner_id',research_topics:'owner_id',research_runs:'owner_id',research_memories:'owner_id',
  research_memory_events:'owner_id',answer_reviews:'owner_id',answer_review_calls:'owner_id',
  ask_records:'user_id',agent_tasks:'owner_id',ask_run_traces:'user_id',
};
const PRIVATE_POLICIES=Object.entries(PRIVATE_LEGACY_OWNERS).map(([table,owner])=>
  `ALTER POLICY workspace_isolation ON ${table} USING(knowpilot.is_member(workspace_id) AND ${owner}=knowpilot.current_user_id()) WITH CHECK(knowpilot.is_member(workspace_id) AND ${owner}=knowpilot.current_user_id());`
).join('\n');

const KNOWLEDGE_SCHEDULING_FIX=KNOWLEDGE_SCHEDULING_SCHEMA.slice(KNOWLEDGE_SCHEDULING_SCHEMA.indexOf('CREATE OR REPLACE FUNCTION knowpilot.claim_knowledge_job()')).replace('UPDATE public.workspace_model_limits SET last_served_at=clock_timestamp() WHERE workspace_id=wid','UPDATE public.workspace_model_limits l SET last_served_at=clock_timestamp() WHERE l.workspace_id=wid');

// Append new versions; never edit a version after it has been delivered.
export const PLATFORM_UPGRADES = [{version:3,sql:CONTROLS+PRIVATE_POLICIES},{version:4,sql:INDEX_PLATFORM_SCHEMA},{version:5,sql:INDEX_OPERATIONS_SCHEMA},{version:6,sql:GROUP_SOURCE_SCHEMA},{version:7,sql:SOURCE_HISTORY_SCHEMA},{version:8,sql:DOCUMENT_PLATFORM_SCHEMA},{version:9,sql:KNOWLEDGE_WORKFLOW_SCHEMA},{version:10,sql:FAQ_IMPORT_SCHEMA},{version:11,sql:LEGACY_IDENTITY_SCHEMA},{version:12,sql:KNOWLEDGE_DIRECTORY_SCHEMA},{version:13,sql:QQ_PLATFORM_SCHEMA},{version:14,sql:SHARING_SCHEMA},{version:15,sql:DOCUMENT_VISIBILITY_SCHEMA},{version:16,sql:CHUNK_PREVIEW_SCHEMA},{version:17,sql:KNOWLEDGE_SCHEDULING_SCHEMA},{version:18,sql:KNOWLEDGE_SCHEDULING_FIX},{version:19,sql:CHAT_HISTORY_SCHEMA},{version:20,sql:DOCUMENT_STRUCTURE_SCHEMA},{version:21,sql:DOCUMENT_STRUCTURE_RLS_FIX},{version:22,sql:DOCUMENT_PARSE_VERSION_READ},{version:23,sql:SHARED_ACTIVE_INDEX_SCHEMA},{version:24,sql:'ALTER TABLE research_runs ADD COLUMN rag_profile_json text;'},{version:25,sql:PARSE_JOB_SCHEMA},{version:26,sql:QQ_GATEWAY_SCHEMA},{version:27,sql:RETIRE_COLLABORATION+KNOWLEDGE_SCHEDULING_FIX.replaceAll("IN ('wiki','faq','answer')","= 'answer'")},{version:28,sql:QQ_WEBHOOK_GROUP_SCHEMA},{version:29,sql:REVISION_CHECKLIST_SCHEMA},{version:30,sql:SUBMISSION_TEMPLATE_SCHEMA},{version:31,sql:RULE_PERIOD_SCHEMA},{version:32,sql:PERSONAL_TODOS_POSTGRES},{version:33,sql:SOURCE_OBJECTIONS_SCHEMA},{version:34,sql:CHAT_BRANCH_SCHEMA},{version:35,sql:QUESTION_WATCH_SCHEMA},{version:36,sql:HISTORY_PREFERENCE_SCHEMA},{version:37,sql:WORKSPACE_ADMIN_PERMISSIONS},{version:38,sql:DOCUMENT_DELETION_SCHEMA},{version:39,sql:DEFAULT_LIBRARY_SCHEMA}] as const;

export async function applyPlatformUpgrades(client:ClientBase):Promise<void> {
  for(const migration of PLATFORM_UPGRADES){
    const checksum=createHash('sha256').update(migration.sql.replace(/\s+/g,' ').trim()).digest('hex');
    const previous=(await client.query<{checksum:string}>('SELECT checksum FROM platform_schema_migrations WHERE version=$1',[migration.version])).rows[0];
    if(previous){if(previous.checksum!==checksum)throw new Error(`Platform migration ${migration.version} checksum mismatch`);continue;}
    await client.query(migration.sql);
    await client.query('INSERT INTO platform_schema_migrations(version,checksum) VALUES($1,$2)',[migration.version,checksum]);
  }
}
