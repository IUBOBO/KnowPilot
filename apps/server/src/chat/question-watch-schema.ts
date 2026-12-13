/** Release events contain source identities only. Private questions and results stay under owner RLS. */
export const QUESTION_WATCH_SCHEMA = `
CREATE TABLE question_watches (
  id text PRIMARY KEY, turn_id text NOT NULL UNIQUE REFERENCES chat_turns(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES workspaces(id), owner_id text NOT NULL REFERENCES users(id),
  target_year integer NOT NULL, audience text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','answered','cancelled')),
  source_id text, source_revision integer, part_id text, answered_at timestamptz, read_at timestamptz,
  check_after timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status='answered') = (source_id IS NOT NULL AND source_revision IS NOT NULL AND part_id IS NOT NULL))
);
CREATE INDEX question_watch_due ON question_watches(check_after,workspace_id,owner_id) WHERE status<>'cancelled';
CREATE INDEX question_watch_owner ON question_watches(workspace_id,owner_id,created_at DESC);
ALTER TABLE question_watches ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_watches FORCE ROW LEVEL SECURITY;
CREATE POLICY question_watch_private ON question_watches USING (
  workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id)
) WITH CHECK (
  workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id)
  AND EXISTS(SELECT 1 FROM chat_turns t WHERE t.id=turn_id AND t.workspace_id=question_watches.workspace_id AND t.owner_id=question_watches.owner_id)
);

CREATE TABLE question_watch_events (
  workspace_id text NOT NULL, source_id text NOT NULL, revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,source_id,revision)
);
ALTER TABLE question_watch_events ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION knowpilot.on_watch_source_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.kind='document' AND ((NEW.state='published' AND NEW.active_generation IS NOT NULL)
    OR OLD.state='published' AND NEW.state IN ('withdrawn','deleted')) AND
    (OLD.active_generation IS DISTINCT FROM NEW.active_generation OR OLD.current_revision<>NEW.current_revision OR OLD.state<>NEW.state)
  THEN
    INSERT INTO public.question_watch_events(workspace_id,source_id,revision) VALUES(NEW.workspace_id,NEW.id,NEW.current_revision)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER question_watch_source_change AFTER UPDATE OF active_generation,current_revision,state ON platform_sources
FOR EACH ROW EXECUTE FUNCTION knowpilot.on_watch_source_change();

-- Consume and wake in one short transaction. A crashed worker releases the lock and leaves the event retryable.
CREATE FUNCTION knowpilot.dispatch_question_watch_events() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH batch AS (SELECT e.workspace_id,e.source_id,e.revision FROM public.question_watch_events e
    ORDER BY e.created_at LIMIT 100 FOR UPDATE SKIP LOCKED),
  drained AS (DELETE FROM public.question_watch_events e USING batch b
    WHERE (e.workspace_id,e.source_id,e.revision)=(b.workspace_id,b.source_id,b.revision) RETURNING e.workspace_id)
  UPDATE public.question_watches w SET check_after=now()
  WHERE w.status<>'cancelled' AND w.workspace_id IN (SELECT workspace_id FROM drained)
$$;
CREATE FUNCTION knowpilot.due_question_watch_owners() RETURNS TABLE(workspace_id text,owner_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT w.workspace_id,w.owner_id FROM public.question_watches w
 JOIN public.workspace_memberships m ON m.workspace_id=w.workspace_id AND m.user_id=w.owner_id AND m.status='active'
 JOIN public.users u ON u.id=w.owner_id AND u.status='active'
 JOIN public.workspaces lab ON lab.id=w.workspace_id AND lab.status='active'
 WHERE w.status<>'cancelled' AND w.check_after<=now()
 GROUP BY w.workspace_id,w.owner_id ORDER BY min(w.check_after),w.workspace_id,w.owner_id LIMIT 50
$$;
REVOKE ALL ON FUNCTION knowpilot.dispatch_question_watch_events(), knowpilot.due_question_watch_owners(), knowpilot.on_watch_source_change() FROM PUBLIC;
`;
