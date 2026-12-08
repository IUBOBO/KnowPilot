export const KNOWLEDGE_SCHEDULING_SCHEMA=`
CREATE TABLE workspace_model_limits(
 workspace_id text PRIMARY KEY REFERENCES workspaces(id),max_daily_requests integer NOT NULL DEFAULT 100 CHECK(max_daily_requests BETWEEN 1 AND 10000),
 max_daily_tokens integer NOT NULL DEFAULT 1000000 CHECK(max_daily_tokens BETWEEN 24000 AND 100000000),revision integer NOT NULL DEFAULT 1,last_served_at timestamptz
);
CREATE TABLE workspace_model_days(workspace_id text NOT NULL REFERENCES workspaces(id),day date NOT NULL,requests integer NOT NULL DEFAULT 0,tokens bigint NOT NULL DEFAULT 0,PRIMARY KEY(workspace_id,day));
CREATE TABLE model_request_reservations(consent_id text NOT NULL REFERENCES model_consents(id),request_no integer NOT NULL,
 workspace_id text NOT NULL REFERENCES workspaces(id),owner_id text NOT NULL REFERENCES users(id),day date NOT NULL,reserved_tokens integer NOT NULL,actual_tokens integer,settled_at timestamptz,PRIMARY KEY(consent_id,request_no));
ALTER TABLE workspace_model_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_model_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_request_reservations ENABLE ROW LEVEL SECURITY;
CREATE POLICY model_limits_read ON workspace_model_limits FOR SELECT USING(workspace_id=knowpilot.current_workspace_id() AND knowpilot.is_member(workspace_id));
CREATE POLICY model_days_read ON workspace_model_days FOR SELECT USING(workspace_id=knowpilot.current_workspace_id() AND knowpilot.is_member(workspace_id));
CREATE POLICY reservation_read ON model_request_reservations FOR SELECT USING(workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id));
CREATE FUNCTION knowpilot.knowledge_limits() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE wid text:=knowpilot.current_workspace_id(); result jsonb;
BEGIN
 IF NOT knowpilot.is_member(wid) THEN RAISE EXCEPTION 'workspace denied' USING ERRCODE='42501'; END IF;
 INSERT INTO public.workspace_model_limits(workspace_id) VALUES(wid) ON CONFLICT DO NOTHING;
 SELECT jsonb_build_object('revision',l.revision,'maxDailyRequests',l.max_daily_requests,'maxDailyTokens',l.max_daily_tokens,'usedRequests',coalesce(d.requests,0),'reservedOrUsedTokens',coalesce(d.tokens,0),'globalConcurrency',1,'workspaceConcurrency',1,'day',((now() AT TIME ZONE 'UTC')::date)::text) INTO result
 FROM public.workspace_model_limits l LEFT JOIN public.workspace_model_days d ON d.workspace_id=l.workspace_id AND d.day=(now() AT TIME ZONE 'UTC')::date WHERE l.workspace_id=wid;
 RETURN result;
END $$;
CREATE FUNCTION knowpilot.set_knowledge_limits(req integer,tok integer,expected integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE wid text:=knowpilot.current_workspace_id();
BEGIN
 IF NOT knowpilot.is_member(wid) OR knowpilot.member_role(wid)<>'admin' THEN RAISE EXCEPTION 'admin required' USING ERRCODE='42501'; END IF;
 IF req NOT BETWEEN 1 AND 10000 OR tok NOT BETWEEN 24000 AND 100000000 THEN RAISE EXCEPTION 'invalid limit' USING ERRCODE='23514'; END IF;
 UPDATE public.workspace_model_limits SET max_daily_requests=req,max_daily_tokens=tok,revision=revision+1 WHERE workspace_id=wid AND revision=expected;
 IF NOT FOUND THEN RAISE EXCEPTION 'limits changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES(gen_random_uuid()::text,wid,knowpilot.current_user_id(),'knowledge.limits',wid,jsonb_build_object('requests',req,'tokens',tok));
END $$;
CREATE FUNCTION knowpilot.reserve_model_request(cid text,estimated integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.model_consents%ROWTYPE;l public.workspace_model_limits%ROWTYPE;d public.workspace_model_days%ROWTYPE;today date:=(now() AT TIME ZONE 'UTC')::date;seq integer;
BEGIN
 SELECT * INTO c FROM public.model_consents WHERE id=cid AND owner_id=knowpilot.current_user_id() AND workspace_id=knowpilot.current_workspace_id() AND activated AND revoked_at IS NULL AND expires_at>now() FOR UPDATE;
 IF NOT FOUND OR NOT knowpilot.is_member(c.workspace_id) OR estimated<1 OR estimated>24000 OR c.requests>=c.max_requests OR c.tokens+estimated>c.max_tokens THEN RETURN NULL; END IF;
 INSERT INTO public.workspace_model_limits(workspace_id) VALUES(c.workspace_id) ON CONFLICT DO NOTHING;
 SELECT * INTO l FROM public.workspace_model_limits WHERE workspace_id=c.workspace_id FOR UPDATE;
 INSERT INTO public.workspace_model_days(workspace_id,day) VALUES(c.workspace_id,today) ON CONFLICT DO NOTHING;
 SELECT * INTO d FROM public.workspace_model_days WHERE workspace_id=c.workspace_id AND day=today FOR UPDATE;
 IF d.requests+1>l.max_daily_requests OR d.tokens+estimated>l.max_daily_tokens THEN RETURN NULL; END IF;
 seq:=c.requests+1;
 UPDATE public.model_consents SET requests=seq,tokens=tokens+estimated WHERE id=cid;
 UPDATE public.workspace_model_days SET requests=requests+1,tokens=tokens+estimated WHERE workspace_id=c.workspace_id AND day=today;
 INSERT INTO public.model_request_reservations(consent_id,request_no,workspace_id,owner_id,day,reserved_tokens) VALUES(cid,seq,c.workspace_id,c.owner_id,today,estimated);
 RETURN seq;
END $$;
CREATE FUNCTION knowpilot.settle_model_request(cid text,seq integer,actual integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.model_consents%ROWTYPE;r public.model_request_reservations%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.model_consents WHERE id=cid AND workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() FOR UPDATE;
 IF NOT FOUND OR NOT knowpilot.is_member(c.workspace_id) OR actual<0 OR actual>1000000 THEN RAISE EXCEPTION 'accounting denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.model_request_reservations WHERE consent_id=cid AND request_no=seq FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'reservation absent' USING ERRCODE='23503'; END IF;
 IF r.settled_at IS NOT NULL THEN RETURN; END IF;
 UPDATE public.model_consents SET tokens=greatest(0,tokens-r.reserved_tokens+actual) WHERE id=cid;
 UPDATE public.workspace_model_days SET tokens=greatest(0,tokens-r.reserved_tokens+actual) WHERE workspace_id=r.workspace_id AND day=r.day;
 UPDATE public.model_request_reservations SET actual_tokens=actual,settled_at=now() WHERE consent_id=cid AND request_no=seq;
END $$;
CREATE OR REPLACE FUNCTION knowpilot.claim_knowledge_job() RETURNS TABLE(job_id text,workspace_id text,owner_id text,token text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.platform_jobs%ROWTYPE;t text:=gen_random_uuid()::text;wid text;
BEGIN
 IF NOT pg_try_advisory_xact_lock(182774319) THEN RETURN; END IF;
 UPDATE public.platform_jobs SET status='failed',lease_token=NULL,lease_until=NULL,error_code='interrupted_review_before_retry',updated_at=now() WHERE kind IN ('wiki','faq','answer') AND status='running' AND lease_until<now();
 IF EXISTS(SELECT 1 FROM public.platform_jobs WHERE kind IN ('wiki','faq','answer') AND status='running') THEN RETURN; END IF;
 UPDATE public.platform_jobs p SET status='failed',error_code='consent_expired',updated_at=now() WHERE p.kind IN ('wiki','faq','answer') AND p.status='queued'
 AND NOT EXISTS(SELECT 1 FROM public.model_consents c WHERE c.id=p.consent_id AND c.activated AND c.revoked_at IS NULL AND c.expires_at>now());
 INSERT INTO public.workspace_model_limits(workspace_id) SELECT id FROM public.workspaces ON CONFLICT DO NOTHING;
 SELECT l.workspace_id INTO wid FROM public.workspace_model_limits l JOIN public.workspaces w ON w.id=l.workspace_id WHERE w.status='active' AND EXISTS(
 SELECT 1 FROM public.platform_jobs p JOIN public.workspace_memberships m ON m.workspace_id=p.workspace_id AND m.user_id=p.owner_id JOIN public.users u ON u.id=p.owner_id
 WHERE p.workspace_id=l.workspace_id AND p.kind IN ('wiki','faq','answer') AND p.status='queued' AND NOT p.cancel_requested AND m.status='active' AND u.status='active')
 ORDER BY l.last_served_at NULLS FIRST,l.workspace_id FOR UPDATE OF l SKIP LOCKED LIMIT 1;
 IF wid IS NULL THEN RETURN; END IF;
 SELECT p.* INTO j FROM public.platform_jobs p JOIN public.workspace_memberships m ON m.workspace_id=p.workspace_id AND m.user_id=p.owner_id JOIN public.users u ON u.id=p.owner_id
 WHERE p.workspace_id=wid AND p.kind IN ('wiki','faq','answer') AND p.status='queued' AND NOT p.cancel_requested AND m.status='active' AND u.status='active'
 ORDER BY p.created_at,p.id FOR UPDATE OF p SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.workspace_model_limits SET last_served_at=clock_timestamp() WHERE workspace_id=wid;
 UPDATE public.platform_jobs SET status='running',lease_token=t,lease_until=now()+interval '2 minutes',attempt=attempt+1,updated_at=now() WHERE id=j.id;
 RETURN QUERY SELECT j.id,j.workspace_id,j.owner_id,t;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA knowpilot FROM PUBLIC;
`;
