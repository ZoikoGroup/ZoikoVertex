-- 94_autonomy_lock_events.sql
-- Durable, multi-instance emergency autonomy locks (Autonomy & HITL Control
-- Matrix §16.7 "Emergency Autonomy Lock Center", entity AutonomyLockEvent:
-- "Immutable and auditable").
--
-- STATUS: PROPOSAL. Additive only. Not applied to any shared database.
-- Requires Platform owner + Architecture approval before it is applied
-- anywhere shared. Nothing reads this table unless the backend sets
-- EMERGENCY_LOCK_STORE=durable (default: memory, i.e. today's behaviour).
--
-- Design:
--   * Append-only event log. A lock is "in force" while it has an ENGAGED
--     event and no RELEASED event. Rows can never be updated or deleted
--     (trigger), so the history is the audit record.
--   * Every app instance reads the same rows, so a lock engaged on one
--     instance (or directly in SQL by an operator, if the app is down)
--     halts agent tools on all instances within the reader's cache TTL.
--   * Service role only: RLS on, no policies, no grants to anon/authenticated.
--   * Levels follow the existing Lock Center (L2 workspace, L3 org,
--     L4 global) and add L1 = a single agent, which the in-memory store
--     cannot express.

BEGIN;

CREATE TABLE IF NOT EXISTS public.autonomy_lock_events (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  lock_id       uuid        NOT NULL,
  event         text        NOT NULL CHECK (event IN ('ENGAGED', 'RELEASED')),
  level         text        NOT NULL CHECK (level IN ('L1', 'L2', 'L3', 'L4')),
  scope         text        NOT NULL CHECK (scope IN ('AGENT', 'WORKSPACE', 'ORG', 'GLOBAL')),
  workspace_id  uuid        NULL,
  org_id        uuid        NULL,
  agent_id      uuid        NULL,
  reason        text        NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  actor_id      uuid        NOT NULL,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT autonomy_lock_events_once UNIQUE (lock_id, event),
  CONSTRAINT autonomy_lock_events_target CHECK (
       (level = 'L1' AND scope = 'AGENT'     AND agent_id IS NOT NULL AND workspace_id IS NOT NULL AND org_id IS NULL)
    OR (level = 'L2' AND scope = 'WORKSPACE' AND workspace_id IS NOT NULL AND agent_id IS NULL AND org_id IS NULL)
    OR (level = 'L3' AND scope = 'ORG'       AND org_id IS NOT NULL AND workspace_id IS NULL AND agent_id IS NULL)
    OR (level = 'L4' AND scope = 'GLOBAL'    AND workspace_id IS NULL AND org_id IS NULL AND agent_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS autonomy_lock_events_lock_idx ON public.autonomy_lock_events (lock_id);
CREATE INDEX IF NOT EXISTS autonomy_lock_events_engaged_idx
  ON public.autonomy_lock_events (scope, workspace_id, org_id, agent_id) WHERE event = 'ENGAGED';

-- Immutability: no UPDATE, DELETE or TRUNCATE, for any role.
CREATE OR REPLACE FUNCTION public.autonomy_lock_events_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'autonomy_lock_events is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

DROP TRIGGER IF EXISTS autonomy_lock_events_no_mutation ON public.autonomy_lock_events;
CREATE TRIGGER autonomy_lock_events_no_mutation
  BEFORE UPDATE OR DELETE ON public.autonomy_lock_events
  FOR EACH ROW EXECUTE FUNCTION public.autonomy_lock_events_immutable();

DROP TRIGGER IF EXISTS autonomy_lock_events_no_truncate ON public.autonomy_lock_events;
CREATE TRIGGER autonomy_lock_events_no_truncate
  BEFORE TRUNCATE ON public.autonomy_lock_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.autonomy_lock_events_immutable();

-- A RELEASED event needs a matching ENGAGED event with the same target.
CREATE OR REPLACE FUNCTION public.autonomy_lock_events_check_release() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE e public.autonomy_lock_events%ROWTYPE;
BEGIN
  IF NEW.event = 'RELEASED' THEN
    SELECT * INTO e FROM public.autonomy_lock_events WHERE lock_id = NEW.lock_id AND event = 'ENGAGED';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'lock % was never engaged', NEW.lock_id USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF (e.level, e.scope) IS DISTINCT FROM (NEW.level, NEW.scope)
       OR e.workspace_id IS DISTINCT FROM NEW.workspace_id
       OR e.org_id IS DISTINCT FROM NEW.org_id
       OR e.agent_id IS DISTINCT FROM NEW.agent_id THEN
      RAISE EXCEPTION 'release of lock % does not match its target', NEW.lock_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS autonomy_lock_events_release_guard ON public.autonomy_lock_events;
CREATE TRIGGER autonomy_lock_events_release_guard
  BEFORE INSERT ON public.autonomy_lock_events
  FOR EACH ROW EXECUTE FUNCTION public.autonomy_lock_events_check_release();

-- Engage: returns the new lock id.
CREATE OR REPLACE FUNCTION public.engage_autonomy_lock(
  p_level text, p_scope text, p_workspace_id uuid, p_org_id uuid, p_agent_id uuid,
  p_reason text, p_actor_id uuid
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_lock uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.autonomy_lock_events (lock_id, event, level, scope, workspace_id, org_id, agent_id, reason, actor_id)
  VALUES (v_lock, 'ENGAGED', p_level, p_scope, p_workspace_id, p_org_id, p_agent_id, p_reason, p_actor_id);
  RETURN v_lock;
END $$;

-- Release: copies the target from the ENGAGED event; refuses a double release.
CREATE OR REPLACE FUNCTION public.release_autonomy_lock(p_lock_id uuid, p_reason text, p_actor_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE e public.autonomy_lock_events%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.autonomy_lock_events WHERE lock_id = p_lock_id AND event = 'ENGAGED';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lock % was never engaged', p_lock_id USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.autonomy_lock_events (lock_id, event, level, scope, workspace_id, org_id, agent_id, reason, actor_id)
  VALUES (p_lock_id, 'RELEASED', e.level, e.scope, e.workspace_id, e.org_id, e.agent_id, p_reason, p_actor_id);
END $$;

-- Locks in force that bind a workspace (and optionally one agent in it),
-- most severe first. An ORG lock binds every workspace whose org_id matches.
CREATE OR REPLACE FUNCTION public.autonomy_locks_in_force(p_workspace_id uuid, p_agent_id uuid DEFAULT NULL)
RETURNS TABLE (lock_id uuid, level text, scope text, workspace_id uuid, org_id uuid, agent_id uuid, reason text, actor_id uuid, engaged_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT e.lock_id, e.level, e.scope, e.workspace_id, e.org_id, e.agent_id, e.reason, e.actor_id, e.occurred_at
  FROM public.autonomy_lock_events e
  WHERE e.event = 'ENGAGED'
    AND NOT EXISTS (SELECT 1 FROM public.autonomy_lock_events r WHERE r.lock_id = e.lock_id AND r.event = 'RELEASED')
    AND (
         e.scope = 'GLOBAL'
      OR (e.scope = 'ORG' AND e.org_id = (SELECT w.org_id FROM public.workspaces w WHERE w.id = p_workspace_id))
      OR (e.scope = 'WORKSPACE' AND e.workspace_id = p_workspace_id)
      OR (e.scope = 'AGENT' AND e.workspace_id = p_workspace_id AND p_agent_id IS NOT NULL AND e.agent_id = p_agent_id)
    )
  ORDER BY e.level DESC, e.occurred_at ASC
$$;

-- Service role only.
ALTER TABLE public.autonomy_lock_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autonomy_lock_events FROM PUBLIC;
REVOKE ALL ON FUNCTION public.engage_autonomy_lock(text, text, uuid, uuid, uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_autonomy_lock(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.autonomy_locks_in_force(uuid, uuid) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.autonomy_lock_events FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.engage_autonomy_lock(text, text, uuid, uuid, uuid, text, uuid) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.release_autonomy_lock(uuid, text, uuid) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.autonomy_locks_in_force(uuid, uuid) FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMENT ON TABLE public.autonomy_lock_events IS
  'Append-only emergency autonomy lock log (Control Matrix §16.7). Proposal: needs Platform owner + Architecture approval.';

COMMIT;
