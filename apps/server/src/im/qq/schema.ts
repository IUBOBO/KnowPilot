export const QQ_PLATFORM_SCHEMA=`
CREATE TABLE qq_channels (
 id text PRIMARY KEY,workspace_id text NOT NULL REFERENCES workspaces(id),service_actor_id text NOT NULL REFERENCES users(id),app_id text NOT NULL UNIQUE,
 name text NOT NULL,enabled boolean NOT NULL DEFAULT true,outbound_enabled boolean NOT NULL DEFAULT false,public_url text,urls_approved boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(workspace_id,service_actor_id) REFERENCES workspace_memberships(workspace_id,user_id)
);
CREATE TABLE qq_group_scopes (
 channel_id text NOT NULL REFERENCES qq_channels(id),workspace_id text NOT NULL REFERENCES workspaces(id),group_openid text NOT NULL,
 source_ids text[] NOT NULL DEFAULT '{}',enabled boolean NOT NULL DEFAULT false,revision integer NOT NULL DEFAULT 1,PRIMARY KEY(channel_id,group_openid)
);
CREATE TABLE qq_binding_challenges (
 id text PRIMARY KEY,channel_id text NOT NULL REFERENCES qq_channels(id),workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),
 code_hash text NOT NULL UNIQUE,candidate_id text,expires_at timestamptz NOT NULL,consumed_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE qq_bindings (
 channel_id text NOT NULL REFERENCES qq_channels(id),workspace_id text NOT NULL REFERENCES workspaces(id),platform_id text NOT NULL,owner_id text NOT NULL REFERENCES users(id),
 revision integer NOT NULL DEFAULT 1,active boolean NOT NULL DEFAULT true,PRIMARY KEY(channel_id,platform_id),UNIQUE(channel_id,owner_id)
);
CREATE TABLE qq_inbox (
 id text PRIMARY KEY,channel_id text NOT NULL REFERENCES qq_channels(id),workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text REFERENCES users(id),
 event_key text NOT NULL,message_id text NOT NULL,audience text NOT NULL CHECK(audience IN ('private','group')),sender_id text NOT NULL,target_id text NOT NULL,content text NOT NULL,
 occurred_at timestamptz NOT NULL,status text NOT NULL DEFAULT 'queued',lease_token text,lease_until timestamptz,error_code text,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(channel_id,event_key),UNIQUE(channel_id,audience,message_id)
);
CREATE TABLE qq_deliveries (
 id text PRIMARY KEY,inbox_id text NOT NULL UNIQUE REFERENCES qq_inbox(id),workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text REFERENCES users(id),
 channel_id text NOT NULL REFERENCES qq_channels(id),status text NOT NULL DEFAULT 'prepared',answer jsonb NOT NULL,content text NOT NULL,msg_seq integer NOT NULL DEFAULT 1 CHECK(msg_seq=1),
 policy_revision integer,channel_revision integer NOT NULL,binding_revision integer,platform_message_id text,error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE qq_channels ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_channel_read ON qq_channels FOR SELECT USING(knowpilot.is_member(workspace_id));
CREATE POLICY qq_channel_insert ON qq_channels FOR INSERT WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id)='admin' AND service_actor_id=knowpilot.current_user_id());
CREATE POLICY qq_channel_update ON qq_channels FOR UPDATE USING(knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id)='admin') WITH CHECK(knowpilot.is_member(workspace_id));
ALTER TABLE qq_group_scopes ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_scope_read ON qq_group_scopes FOR SELECT USING(knowpilot.is_member(workspace_id));
CREATE POLICY qq_scope_write ON qq_group_scopes FOR ALL USING(knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id)='admin') WITH CHECK(knowpilot.is_member(workspace_id) AND knowpilot.member_role(workspace_id)='admin' AND EXISTS(SELECT 1 FROM qq_channels c WHERE c.id=channel_id AND c.workspace_id=qq_group_scopes.workspace_id));
ALTER TABLE qq_binding_challenges ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_challenge_owner ON qq_binding_challenges FOR ALL USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id()) WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());
ALTER TABLE qq_bindings ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_binding_owner ON qq_bindings FOR SELECT USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());
CREATE POLICY qq_binding_update ON qq_bindings FOR UPDATE USING(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id()) WITH CHECK(knowpilot.is_member(workspace_id) AND owner_id=knowpilot.current_user_id());
ALTER TABLE qq_inbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_inbox_actor ON qq_inbox FOR ALL USING(knowpilot.is_member(workspace_id) AND (owner_id=knowpilot.current_user_id() OR (owner_id IS NULL AND EXISTS(SELECT 1 FROM qq_channels c WHERE c.id=channel_id AND c.service_actor_id=knowpilot.current_user_id())))) WITH CHECK(knowpilot.is_member(workspace_id));
ALTER TABLE qq_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_delivery_actor ON qq_deliveries FOR ALL USING(knowpilot.is_member(workspace_id) AND (owner_id=knowpilot.current_user_id() OR (owner_id IS NULL AND EXISTS(SELECT 1 FROM qq_channels c WHERE c.id=channel_id AND c.service_actor_id=knowpilot.current_user_id())))) WITH CHECK(knowpilot.is_member(workspace_id));
CREATE FUNCTION knowpilot.qq_ingress_channel(cid text) RETURNS TABLE(id text,app_id text,enabled boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT c.id,c.app_id,c.enabled FROM public.qq_channels c WHERE c.id=cid $$;
CREATE FUNCTION knowpilot.accept_qq_event(cid text,ev text,mid text,aud text,sender text,target text,body text,occurred timestamptz) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.qq_channels%ROWTYPE; jid text:=gen_random_uuid()::text; actor text;
BEGIN
 SELECT * INTO c FROM public.qq_channels WHERE id=cid AND enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'channel unavailable' USING ERRCODE='42501'; END IF;
 SELECT b.owner_id INTO actor FROM public.qq_bindings b WHERE b.channel_id=cid AND b.platform_id=sender AND b.active;
 INSERT INTO public.qq_inbox(id,channel_id,workspace_id,owner_id,event_key,message_id,audience,sender_id,target_id,content,occurred_at)
 VALUES(jid,cid,c.workspace_id,actor,ev,mid,aud,sender,target,body,occurred) ON CONFLICT DO NOTHING;
 RETURN jid;
END $$;
CREATE FUNCTION knowpilot.claim_qq_event() RETURNS TABLE(id text,workspace_id text,actor_id text,token text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.qq_inbox%ROWTYPE; actor text; t text:=gen_random_uuid()::text;
BEGIN
 UPDATE public.qq_deliveries d SET status='unknown',error_code='interrupted_send',updated_at=now() FROM public.qq_inbox i WHERE i.id=d.inbox_id AND i.lease_until<now() AND d.status='sending';
 UPDATE public.qq_inbox SET status='failed',error_code='interrupted_review_before_retry',lease_token=NULL WHERE status='processing' AND lease_until<now();
 SELECT i.* INTO j FROM public.qq_inbox i JOIN public.qq_channels c ON c.id=i.channel_id
 WHERE i.status='queued' AND c.enabled AND c.outbound_enabled ORDER BY i.created_at FOR UPDATE OF i SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT coalesce(j.owner_id,c.service_actor_id) INTO actor FROM public.qq_channels c WHERE c.id=j.channel_id;
 UPDATE public.qq_inbox SET status='processing',lease_token=t,lease_until=now()+interval '2 minutes' WHERE qq_inbox.id=j.id;
 RETURN QUERY SELECT j.id,j.workspace_id,actor,t;
END $$;
CREATE FUNCTION knowpilot.present_qq_binding(cid text,code text,platform text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.qq_binding_challenges SET candidate_id=platform WHERE channel_id=cid AND code_hash=code AND consumed_at IS NULL AND expires_at>now() AND candidate_id IS NULL;
 RETURN FOUND;
END $$;
CREATE FUNCTION knowpilot.confirm_qq_binding(challenge text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.qq_binding_challenges%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.qq_binding_challenges WHERE id=challenge AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id) AND consumed_at IS NULL AND expires_at>now() FOR UPDATE;
 IF NOT FOUND OR c.candidate_id IS NULL THEN RAISE EXCEPTION 'binding challenge unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.qq_bindings b WHERE b.channel_id=c.channel_id AND b.platform_id=c.candidate_id AND b.owner_id<>c.owner_id) THEN RAISE EXCEPTION 'identity already bound' USING ERRCODE='40001'; END IF;
 INSERT INTO public.qq_bindings(channel_id,workspace_id,platform_id,owner_id) VALUES(c.channel_id,c.workspace_id,c.candidate_id,c.owner_id)
 ON CONFLICT(channel_id,owner_id) DO UPDATE SET platform_id=excluded.platform_id,active=true,revision=qq_bindings.revision+1;
 UPDATE public.qq_binding_challenges SET consumed_at=now() WHERE id=c.id;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;

export const QQ_GATEWAY_SCHEMA = `
ALTER TABLE qq_channels ADD COLUMN transport text NOT NULL DEFAULT 'webhook' CHECK (transport IN ('webhook','websocket'));
ALTER TABLE qq_inbox ADD COLUMN transport text NOT NULL DEFAULT 'webhook' CHECK (transport IN ('webhook','websocket'));

-- Cascade the channel mode into scopes so a unique index also guards simultaneous approvals.
ALTER TABLE qq_channels ADD UNIQUE(id,transport);
ALTER TABLE qq_group_scopes ADD COLUMN transport text NOT NULL DEFAULT 'webhook';
ALTER TABLE qq_group_scopes ADD FOREIGN KEY(channel_id,transport)
 REFERENCES qq_channels(id,transport) ON UPDATE CASCADE;
CREATE UNIQUE INDEX qq_gateway_one_active_group ON qq_group_scopes(channel_id)
 WHERE enabled AND transport='websocket';

CREATE TABLE qq_group_candidates (
 channel_id text NOT NULL REFERENCES qq_channels(id) ON DELETE CASCADE,
 group_openid text NOT NULL,
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(channel_id,group_openid)
);
ALTER TABLE qq_group_candidates ENABLE ROW LEVEL SECURITY;
CREATE POLICY qq_candidate_admin_read ON qq_group_candidates FOR SELECT USING (
 EXISTS (SELECT 1 FROM qq_channels c WHERE c.id=channel_id
         AND knowpilot.is_member(c.workspace_id) AND knowpilot.member_role(c.workspace_id)='admin')
);

CREATE FUNCTION knowpilot.qq_gateway_channels() RETURNS TABLE(id text,app_id text,revision integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.id,c.app_id,c.revision FROM public.qq_channels c
 JOIN public.workspaces w ON w.id=c.workspace_id AND w.status='active'
 JOIN public.workspace_memberships m ON m.workspace_id=c.workspace_id AND m.user_id=c.service_actor_id AND m.status='active'
 JOIN public.users u ON u.id=c.service_actor_id AND u.status='active'
 WHERE c.enabled AND c.transport='websocket'
$$;

CREATE OR REPLACE FUNCTION knowpilot.qq_ingress_channel(cid text) RETURNS TABLE(id text,app_id text,enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.id,c.app_id,c.enabled FROM public.qq_channels c WHERE c.id=cid AND c.transport='webhook'
$$;

CREATE OR REPLACE FUNCTION knowpilot.accept_qq_event(cid text,ev text,mid text,aud text,sender text,target text,body text,occurred timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.qq_channels%ROWTYPE; jid text; actor text;
BEGIN
 SELECT * INTO c FROM public.qq_channels WHERE id=cid AND enabled AND transport='webhook' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'channel unavailable' USING ERRCODE='42501'; END IF;
 SELECT b.owner_id INTO actor FROM public.qq_bindings b WHERE b.channel_id=cid AND b.platform_id=sender AND b.active;
 INSERT INTO public.qq_inbox(id,channel_id,workspace_id,owner_id,event_key,message_id,audience,sender_id,target_id,content,occurred_at)
 VALUES(gen_random_uuid()::text,cid,c.workspace_id,actor,ev,mid,aud,sender,target,body,occurred)
 ON CONFLICT DO NOTHING RETURNING id INTO jid;
 RETURN jid;
END $$;

CREATE FUNCTION knowpilot.accept_qq_gateway_event(cid text,ev text,mid text,aud text,sender text,target text,body text,occurred timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.qq_channels%ROWTYPE; approved text; jid text;
BEGIN
 IF aud IS DISTINCT FROM 'group' THEN RETURN NULL; END IF;
 SELECT * INTO c FROM public.qq_channels WHERE id=cid AND enabled AND transport='websocket' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT group_openid INTO approved FROM public.qq_group_scopes WHERE channel_id=cid AND enabled;
 IF approved IS NULL THEN
   INSERT INTO public.qq_group_candidates(channel_id,group_openid,last_seen_at) VALUES(cid,target,clock_timestamp())
   ON CONFLICT(channel_id,group_openid) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at;
   DELETE FROM public.qq_group_candidates WHERE channel_id=cid AND group_openid IN (
     SELECT group_openid FROM public.qq_group_candidates WHERE channel_id=cid ORDER BY last_seen_at DESC,group_openid OFFSET 20
   );
   RETURN NULL;
 END IF;
 IF approved<>target OR NOT c.outbound_enabled THEN RETURN NULL; END IF;
 INSERT INTO public.qq_inbox(id,channel_id,workspace_id,event_key,message_id,audience,sender_id,target_id,content,occurred_at,transport)
 VALUES(gen_random_uuid()::text,cid,c.workspace_id,ev,mid,'group',sender,target,body,occurred,'websocket')
 ON CONFLICT DO NOTHING RETURNING id INTO jid;
 RETURN jid;
END $$;

REVOKE ALL ON FUNCTION knowpilot.qq_gateway_channels() FROM PUBLIC;
REVOKE ALL ON FUNCTION knowpilot.accept_qq_gateway_event(text,text,text,text,text,text,text,timestamptz) FROM PUBLIC;
`;

// Webhook group @ events use the group's source grants, independent of the sender's private account.
export const QQ_WEBHOOK_GROUP_SCHEMA = `
ALTER TABLE qq_inbox ADD COLUMN binding_revision integer;
UPDATE qq_inbox i SET binding_revision=b.revision FROM qq_bindings b
 WHERE i.audience='private' AND i.status='queued' AND b.channel_id=i.channel_id AND b.owner_id=i.owner_id AND b.platform_id=i.sender_id AND b.active;
CREATE OR REPLACE FUNCTION knowpilot.accept_qq_event(cid text,ev text,mid text,aud text,sender text,target text,body text,occurred timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.qq_channels%ROWTYPE; jid text; actor text; bind_rev integer;
BEGIN
 SELECT * INTO c FROM public.qq_channels WHERE id=cid AND enabled AND transport='webhook' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'channel unavailable' USING ERRCODE='42501'; END IF;
 IF aud = 'group' THEN
   IF NOT c.outbound_enabled OR NOT EXISTS (SELECT 1 FROM public.qq_group_scopes s
     WHERE s.channel_id=cid AND s.group_openid=target AND s.enabled AND cardinality(s.source_ids)>0)
   THEN RETURN NULL; END IF;
 ELSIF aud = 'private' THEN
   SELECT b.owner_id,b.revision INTO actor,bind_rev FROM public.qq_bindings b WHERE b.channel_id=cid AND b.platform_id=sender AND b.active;
 ELSE
   RETURN NULL;
 END IF;
 INSERT INTO public.qq_inbox(id,channel_id,workspace_id,owner_id,event_key,message_id,audience,sender_id,target_id,content,occurred_at,transport,binding_revision)
 VALUES(gen_random_uuid()::text,cid,c.workspace_id,actor,ev,mid,aud,sender,target,body,occurred,'webhook',bind_rev)
 ON CONFLICT DO NOTHING RETURNING id INTO jid;
 RETURN jid;
END $$;
CREATE INDEX qq_private_recent ON qq_inbox(channel_id,owner_id,sender_id,occurred_at DESC) WHERE audience='private' AND status='completed';
`;
