-- Rollback for 93_i18n_fx_foundation.sql (ZV-ENG-I18N-FX-001).
--
-- The forward migration only CREATES new objects; it does not alter any pre-existing
-- ZoikoVertex table, so rolling back removes only what 93 added.
--
-- SAFETY: conversion records, report normalization facts and FX snapshots are audit
-- evidence. This script refuses to run if any of those tables hold rows, unless the
-- operator explicitly opts in for the session:
--     SET zv.allow_destructive_rollback = 'on';
-- Export the data first. Never run this against production without a signed change.

BEGIN;

DO $$
DECLARE n BIGINT := 0; t TEXT;
BEGIN
  IF coalesce(current_setting('zv.allow_destructive_rollback', true), '') = 'on' THEN
    RETURN;
  END IF;
  FOREACH t IN ARRAY ARRAY['fx_conversion_records','report_normalization_facts','fx_snapshots','translation_variants'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      IF n > 0 THEN
        RAISE EXCEPTION 'rollback refused: public.% has % row(s); export it and SET zv.allow_destructive_rollback = ''on'' to proceed', t, n;
      END IF;
    END IF;
  END LOOP;
END $$;

-- Tables (CASCADE removes their indexes, triggers and policies).
DROP TABLE IF EXISTS public.report_normalization_facts   CASCADE;
DROP TABLE IF EXISTS public.fx_conversion_records        CASCADE;
DROP TABLE IF EXISTS public.fx_policies                  CASCADE;
DROP TABLE IF EXISTS public.fx_snapshots                 CASCADE;
DROP TABLE IF EXISTS public.fx_snapshot_batches          CASCADE;
DROP TABLE IF EXISTS public.currency_reference           CASCADE;
DROP TABLE IF EXISTS public.translation_quota_ledger     CASCADE;
DROP TABLE IF EXISTS public.translation_glossary_entries CASCADE;
DROP TABLE IF EXISTS public.translation_variants         CASCADE;
DROP TABLE IF EXISTS public.translation_jobs             CASCADE;
DROP TABLE IF EXISTS public.translation_pair_capabilities CASCADE;
DROP TABLE IF EXISTS public.translation_model_versions   CASCADE;
DROP TABLE IF EXISTS public.locale_capabilities          CASCADE;
DROP TABLE IF EXISTS public.user_global_preferences      CASCADE;

-- Functions.
DROP FUNCTION IF EXISTS public.fx_insert_snapshot_batch(JSONB);
DROP FUNCTION IF EXISTS public.translation_quota_reserve(UUID, TEXT, CHAR(7), INTEGER, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.fx_conversions_immutable();
DROP FUNCTION IF EXISTS public.fx_snapshots_append_only();
DROP FUNCTION IF EXISTS public.translation_variant_guard();

-- Deactivate (not delete) the registered event types: audit rows that reference them are kept.
DO $$
BEGIN
  IF to_regclass('public.event_type_registry') IS NOT NULL THEN
    UPDATE public.event_type_registry SET is_active = false
     WHERE event_type IN ('preference.updated','translation.requested','translation.completed','translation.failed','translation.canceled',
       'variant.created','variant.submitted_for_review','variant.approval_rejected_self','variant.approval_needs_qualified_reviewer',
       'agent.translation.requested','agent.translation.draft_created','agent.translation.blocked',
       'fx.conversion.completed','fx.snapshot.accepted','fx.snapshot.quarantined','agent.fx.converted','agent.fx.failed');
  END IF;
END $$;

COMMIT;
