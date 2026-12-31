-- 94_autonomy_lock_events.down.sql
-- Rollback for the PROPOSED durable emergency lock log.
-- The log is the audit record of every lock ever engaged, so this refuses to
-- run while it holds rows unless the operator opts in explicitly:
--   PGOPTIONS="-c zv.allow_destructive_rollback=on" psql ...   (same opt-in as migration 93)
BEGIN;

DO $$
DECLARE n bigint;
BEGIN
  IF to_regclass('public.autonomy_lock_events') IS NULL THEN RETURN; END IF;
  SELECT count(*) INTO n FROM public.autonomy_lock_events;
  IF n > 0 AND coalesce(current_setting('zv.allow_destructive_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'autonomy_lock_events has % row(s); export them, then opt in with zv.allow_destructive_rollback=on', n;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.autonomy_locks_in_force(uuid, uuid);
DROP FUNCTION IF EXISTS public.release_autonomy_lock(uuid, text, uuid);
DROP FUNCTION IF EXISTS public.engage_autonomy_lock(text, text, uuid, uuid, uuid, text, uuid);
DROP TABLE IF EXISTS public.autonomy_lock_events;  -- drops its triggers
DROP FUNCTION IF EXISTS public.autonomy_lock_events_check_release();
DROP FUNCTION IF EXISTS public.autonomy_lock_events_immutable();

COMMIT;
