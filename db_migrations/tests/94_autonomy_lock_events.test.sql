-- Assertions for 94_autonomy_lock_events.sql (PROPOSAL). Run on a throwaway
-- database after _supabase_stub.sql and the migration. Ends with
-- 'ALL 94 TESTS PASSED'. Never run against a shared or production database.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

INSERT INTO public.workspaces (id, org_id, name) VALUES
  ('00000000-0000-0000-0000-00000000c0a1','00000000-0000-0000-0000-0000000000f1','orgF-ws1'),
  ('00000000-0000-0000-0000-00000000c0a2','00000000-0000-0000-0000-0000000000f1','orgF-ws2'),
  ('00000000-0000-0000-0000-00000000c0b1','00000000-0000-0000-0000-0000000000f2','orgG-ws1')
ON CONFLICT DO NOTHING;

-- L1: nothing in force initially; an agent lock binds only that agent in that workspace.
DO $$
DECLARE l uuid;
BEGIN
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-0000000a9e01')) = 0, 'clean start';
  l := engage_autonomy_lock('L1','AGENT','00000000-0000-0000-0000-00000000c0a1',NULL,'00000000-0000-0000-0000-0000000a9e01','agent misbehaving','00000000-0000-0000-0000-00000000aaaa');
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1','00000000-0000-0000-0000-0000000a9e01')) = 1, 'L1 binds its agent';
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1','00000000-0000-0000-0000-0000000a9e02')) = 0, 'L1 must not bind another agent';
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1', NULL)) = 0, 'L1 must not bind workspace-level checks';
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a2','00000000-0000-0000-0000-0000000a9e01')) = 0, 'L1 must not cross workspaces';
  PERFORM release_autonomy_lock(l, 'fixed', '00000000-0000-0000-0000-00000000aaaa');
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1','00000000-0000-0000-0000-0000000a9e01')) = 0, 'released L1 no longer in force';
END $$;

-- L2 workspace, L3 org (via workspaces.org_id), L4 global; most severe first.
DO $$
DECLARE w uuid; o uuid; g uuid;
BEGIN
  w := engage_autonomy_lock('L2','WORKSPACE','00000000-0000-0000-0000-00000000c0a1',NULL,NULL,'ws incident','00000000-0000-0000-0000-00000000aaaa');
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1')) = 1, 'L2 binds its workspace';
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a2')) = 0, 'L2 must not bind a sibling workspace';
  o := engage_autonomy_lock('L3','ORG',NULL,'00000000-0000-0000-0000-0000000000f1',NULL,'org incident','00000000-0000-0000-0000-00000000aaaa');
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a2')) = 1, 'L3 binds every workspace of the org';
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0b1')) = 0, 'L3 must not bind another org';
  g := engage_autonomy_lock('L4','GLOBAL',NULL,NULL,NULL,'platform incident','00000000-0000-0000-0000-00000000aaaa');
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0b1')) = 1, 'L4 binds everyone';
  ASSERT (SELECT level FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1') LIMIT 1) = 'L4', 'most severe first';
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1')) = 3, 'L2+L3+L4 all reported';
  PERFORM release_autonomy_lock(g, 'ok', '00000000-0000-0000-0000-00000000aaaa');
  PERFORM release_autonomy_lock(o, 'ok', '00000000-0000-0000-0000-00000000aaaa');
  PERFORM release_autonomy_lock(w, 'ok', '00000000-0000-0000-0000-00000000aaaa');
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1')) = 0, 'all released';
END $$;

-- Target shape is enforced per level.
DO $$ BEGIN
  BEGIN PERFORM engage_autonomy_lock('L4','GLOBAL','00000000-0000-0000-0000-00000000c0a1',NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'L4 with workspace accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM engage_autonomy_lock('L1','AGENT','00000000-0000-0000-0000-00000000c0a1',NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'L1 without agent accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM engage_autonomy_lock('L2','GLOBAL',NULL,NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'level/scope mismatch accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM engage_autonomy_lock('L2','WORKSPACE','00000000-0000-0000-0000-00000000c0a1',NULL,NULL,'   ','00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'blank reason accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM engage_autonomy_lock('L2','WORKSPACE','00000000-0000-0000-0000-00000000c0a1',NULL,NULL,'x',NULL); RAISE EXCEPTION 'missing actor accepted';
  EXCEPTION WHEN not_null_violation THEN NULL; END;
END $$;

-- Release rules: no double release, no release of an unknown lock, no forged target.
DO $$
DECLARE l uuid;
BEGIN
  l := engage_autonomy_lock('L2','WORKSPACE','00000000-0000-0000-0000-00000000c0a2',NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa');
  PERFORM release_autonomy_lock(l, 'ok', '00000000-0000-0000-0000-00000000aaaa');
  BEGIN PERFORM release_autonomy_lock(l, 'again', '00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'double release accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN PERFORM release_autonomy_lock(gen_random_uuid(), 'x', '00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'unknown release accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  l := engage_autonomy_lock('L2','WORKSPACE','00000000-0000-0000-0000-00000000c0a2',NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa');
  BEGIN
    INSERT INTO autonomy_lock_events (lock_id, event, level, scope, workspace_id, reason, actor_id)
    VALUES (l, 'RELEASED', 'L2', 'WORKSPACE', '00000000-0000-0000-0000-00000000c0b1', 'forged', '00000000-0000-0000-0000-00000000aaaa');
    RAISE EXCEPTION 'release with a different target accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO autonomy_lock_events (lock_id, event, level, scope, workspace_id, reason, actor_id)
    VALUES (gen_random_uuid(), 'RELEASED', 'L2', 'WORKSPACE', '00000000-0000-0000-0000-00000000c0b1', 'orphan', '00000000-0000-0000-0000-00000000aaaa');
    RAISE EXCEPTION 'orphan release accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a2')) = 1, 'the unreleased lock stays in force';
  PERFORM release_autonomy_lock(l, 'ok', '00000000-0000-0000-0000-00000000aaaa');
END $$;

-- Immutability: UPDATE, DELETE and TRUNCATE are refused, even for the owner.
DO $$
DECLARE before bigint := (SELECT count(*) FROM autonomy_lock_events);
BEGIN
  ASSERT before >= 12, 'this script wrote 6 engaged + 6 released events';
  BEGIN UPDATE autonomy_lock_events SET reason = 'rewritten'; RAISE EXCEPTION 'update allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM autonomy_lock_events; RAISE EXCEPTION 'delete allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN TRUNCATE autonomy_lock_events; RAISE EXCEPTION 'truncate allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT (SELECT count(*) FROM autonomy_lock_events) = before, 'history intact';
  ASSERT NOT EXISTS (SELECT 1 FROM autonomy_lock_events WHERE reason = 'rewritten'), 'no row rewritten';
END $$;

-- Service role only. Phase A: as migrated, authenticated has no grants.
-- (Another test file may have granted SELECT on all tables; reset that first.)
REVOKE ALL ON public.autonomy_lock_events FROM authenticated;
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM 1 FROM public.autonomy_lock_events; RAISE EXCEPTION 'authenticated can read the log';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.engage_autonomy_lock('L4','GLOBAL',NULL,NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'authenticated can engage';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1'); RAISE EXCEPTION 'authenticated can query locks';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Phase B: Supabase's default privileges grant table and function access to
-- authenticated. Row-level security (no policies) must still hide every row
-- and refuse every write, because the functions run as the caller.
DO $$ DECLARE l uuid; BEGIN
  l := engage_autonomy_lock('L4','GLOBAL',NULL,NULL,NULL,'rls probe','00000000-0000-0000-0000-00000000aaaa');
  PERFORM set_config('zv.probe_lock', l::text, false);
END $$;
GRANT SELECT, INSERT ON public.autonomy_lock_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.engage_autonomy_lock(text, text, uuid, uuid, uuid, text, uuid),
  public.release_autonomy_lock(uuid, text, uuid), public.autonomy_locks_in_force(uuid, uuid) TO authenticated;
SET ROLE authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.autonomy_lock_events) = 0, 'RLS must hide the log';
  ASSERT (SELECT count(*) FROM public.autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0a1')) = 0, 'RLS must hide locks in force';
  BEGIN PERFORM public.engage_autonomy_lock('L4','GLOBAL',NULL,NULL,NULL,'x','00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'authenticated can engage through RLS';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.release_autonomy_lock(current_setting('zv.probe_lock')::uuid, 'x', '00000000-0000-0000-0000-00000000aaaa'); RAISE EXCEPTION 'authenticated can release a lock';
  EXCEPTION WHEN no_data_found OR insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
REVOKE ALL ON public.autonomy_lock_events FROM authenticated;
REVOKE ALL ON FUNCTION public.engage_autonomy_lock(text, text, uuid, uuid, uuid, text, uuid),
  public.release_autonomy_lock(uuid, text, uuid), public.autonomy_locks_in_force(uuid, uuid) FROM authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM autonomy_locks_in_force('00000000-0000-0000-0000-00000000c0b1')) >= 1, 'the probe lock is still in force (release was refused)';
  PERFORM release_autonomy_lock(current_setting('zv.probe_lock')::uuid, 'probe done', '00000000-0000-0000-0000-00000000aaaa');
END $$;

SELECT 'ALL 94 TESTS PASSED' AS result;
