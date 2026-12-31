-- Assertions for 93_i18n_fx_foundation.sql. Run on a throwaway database after
-- _supabase_stub.sql and the migration (see db_migrations/tests/README.md).
-- Every block raises on failure; the script ends with 'ALL 93 TESTS PASSED'.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- Fixtures: two workspaces, two users.
INSERT INTO public.workspaces (id, name) VALUES
  ('00000000-0000-0000-0000-0000000000a1','A'), ('00000000-0000-0000-0000-0000000000b1','B') ON CONFLICT DO NOTHING;
INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000aaaa','CREATOR'),
  ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-00000000bbbb','CREATOR') ON CONFLICT DO NOTHING;

-- T1: currency reference seeded with correct exponents.
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM currency_reference WHERE catalog_version='iso4217-r1-2026-12-23') = 32, 'expected 32 currencies';
  ASSERT (SELECT exponent FROM currency_reference WHERE code='JPY') = 0, 'JPY exponent';
  ASSERT (SELECT exponent FROM currency_reference WHERE code='KWD') = 3, 'KWD exponent';
END $$;

-- T2: atomic batch insert; a bad quote rolls back the WHOLE batch.
SELECT fx_insert_snapshot_batch('{"batch_id":"11111111-1111-1111-1111-111111111111","provider":"TEST","dataset":"T","rate_type":"DAILY_REFERENCE","base":"EUR","effective_date":"2026-12-22","retrieved_at":"2026-12-22T17:00:00Z","checksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","catalog_version":"c","missing_currencies":["KES"],"quotes":[{"snapshot_id":"22222222-2222-2222-2222-222222222222","quote":"USD","rate":"1.069800000000000001","status":"ACCEPTED","provider_observation_id":"x"}]}'::jsonb);
DO $$ BEGIN
  ASSERT (SELECT rate_decimal FROM fx_snapshots WHERE quote_currency='USD')::text = '1.069800000000000001', 'rate must keep 18 dp exactly';
END $$;
DO $$ BEGIN
  BEGIN
    PERFORM fx_insert_snapshot_batch('{"batch_id":"33333333-3333-3333-3333-333333333333","provider":"TEST","dataset":"T","rate_type":"DAILY_REFERENCE","base":"EUR","effective_date":"2026-12-23","retrieved_at":"2026-12-23T17:00:00Z","checksum":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","catalog_version":"c","quotes":[{"snapshot_id":"44444444-4444-4444-4444-444444444444","quote":"USD","rate":"1.1","status":"ACCEPTED","provider_observation_id":"x"},{"snapshot_id":"55555555-5555-5555-5555-555555555555","quote":"GBP","rate":"-1","status":"ACCEPTED","provider_observation_id":"y"}]}'::jsonb);
    RAISE EXCEPTION 'negative rate accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM fx_snapshot_batches WHERE batch_id='33333333-3333-3333-3333-333333333333'), 'partial batch persisted';
END $$;

-- T3: append-only — snapshot UPDATE/DELETE rejected; batch only supersedable.
DO $$ BEGIN
  BEGIN UPDATE fx_snapshots SET rate_decimal = 2 WHERE quote_currency='USD'; RAISE EXCEPTION 'update allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'update allowed' THEN RAISE; END IF; END;
  BEGIN DELETE FROM fx_snapshots; RAISE EXCEPTION 'delete allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'delete allowed' THEN RAISE; END IF; END;
  BEGIN UPDATE fx_snapshot_batches SET checksum = repeat('c',64); RAISE EXCEPTION 'batch edit allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'batch edit allowed' THEN RAISE; END IF; END;
END $$;
-- Correction for the same date is atomic: old batch superseded + new batch inserted together.
SELECT fx_insert_snapshot_batch('{"batch_id":"99999999-9999-9999-9999-999999999999","supersedes_id":"11111111-1111-1111-1111-111111111111","provider":"TEST","dataset":"T","rate_type":"DAILY_REFERENCE","base":"EUR","effective_date":"2026-12-22","retrieved_at":"2026-12-22T18:00:00Z","checksum":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","catalog_version":"c","quotes":[{"snapshot_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","quote":"USD","rate":"1.07","status":"ACCEPTED","provider_observation_id":"x2"}]}'::jsonb);
DO $$ BEGIN
  ASSERT (SELECT status||':'||superseded_by FROM fx_snapshot_batches WHERE batch_id='11111111-1111-1111-1111-111111111111')='SUPERSEDED:99999999-9999-9999-9999-999999999999', 'old batch not superseded';
  ASSERT (SELECT count(*) FROM fx_snapshot_batches WHERE effective_date='2026-12-22' AND status<>'SUPERSEDED') = 1, 'exactly one current batch';
  ASSERT (SELECT rate_decimal FROM fx_snapshots WHERE batch_id='11111111-1111-1111-1111-111111111111')::text = '1.069800000000000001', 'old values untouched';
END $$;
-- A second correction pointing at the already-superseded batch is refused (no forks).
DO $$ BEGIN
  BEGIN
    PERFORM fx_insert_snapshot_batch('{"batch_id":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","supersedes_id":"11111111-1111-1111-1111-111111111111","provider":"TEST","dataset":"T","rate_type":"DAILY_REFERENCE","base":"EUR","effective_date":"2026-12-22","retrieved_at":"2026-12-22T19:00:00Z","checksum":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","catalog_version":"c","quotes":[]}'::jsonb);
    RAISE EXCEPTION 'forked correction accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'forked correction accepted' THEN RAISE; END IF; END;
END $$;
DO $$ BEGIN
  BEGIN UPDATE fx_snapshot_batches SET status='ACCEPTED' WHERE batch_id='11111111-1111-1111-1111-111111111111'; RAISE EXCEPTION 'un-supersede allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'un-supersede allowed' THEN RAISE; END IF; END;
END $$;

-- T4: governance constraints.
DO $$ BEGIN
  BEGIN
    INSERT INTO translation_glossary_entries (entry_id, workspace_id, source_lang, target_lang, source_term, do_not_translate, version, status, proposed_by, approved_by)
    VALUES (gen_random_uuid(),'00000000-0000-0000-0000-0000000000a1','*','*','Zoiko',true,1,'APPROVED','00000000-0000-0000-0000-00000000aaaa','00000000-0000-0000-0000-00000000aaaa');
    RAISE EXCEPTION 'self-approved glossary accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO fx_policies (policy_id, workspace_id, version, status, rate_source_order, rounding, allowed_purposes, proposed_by)
    VALUES (gen_random_uuid(),'00000000-0000-0000-0000-0000000000a1',1,'ACTIVE','[]','HALF_EVEN','{indicative}','00000000-0000-0000-0000-00000000aaaa');
    RAISE EXCEPTION 'unapproved ACTIVE policy accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO locale_capabilities (locale_tag, direction, catalog_status, enabled) VALUES ('ar-SA','rtl','MACHINE_DRAFT_UNREVIEWED',true);
    RAISE EXCEPTION 'unreviewed locale enabled';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- T5: variant edit must bump revision and clears approval.
INSERT INTO translation_jobs (job_id, workspace_id, actor_id, purpose, content_class, risk_class, source_hash, source_code_points, source_locale, source_locale_mode, target_locale, status, routing_policy_version, protection_version, glossary_version)
VALUES ('66666666-6666-6666-6666-666666666666','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000aaaa','draft_assist','marketing','MODERATE',repeat('a',64),5,'en','manual','ar','COMPLETED','r','p','none');
INSERT INTO translation_variants (variant_id, workspace_id, created_by, translation_job_id, source_hash, source_locale, target_locale, content_class, risk_class, body, content_hash, status, approval_id)
VALUES ('77777777-7777-7777-7777-777777777777','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000aaaa','66666666-6666-6666-6666-666666666666',repeat('a',64),'en','ar','marketing','MODERATE','مرحبا',repeat('b',64),'APPROVED','88888888-8888-8888-8888-888888888888');
DO $$ BEGIN
  BEGIN UPDATE translation_variants SET body='x' WHERE variant_id='77777777-7777-7777-7777-777777777777'; RAISE EXCEPTION 'edit without revision bump';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'edit without revision bump' THEN RAISE; END IF; END;
END $$;
UPDATE translation_variants SET body='نص', revision=2 WHERE variant_id='77777777-7777-7777-7777-777777777777';
DO $$ BEGIN
  ASSERT (SELECT approval_id IS NULL AND status='HUMAN_EDITED' FROM translation_variants WHERE variant_id='77777777-7777-7777-7777-777777777777'), 'approval not cleared on edit';
END $$;

-- T6: RLS tenant isolation (as role authenticated with a JWT subject).
INSERT INTO fx_conversion_records (conversion_id, workspace_id, actor_id, purpose, amount, from_currency, to_currency, rate_decimal, raw_result, result, method, freshness, policy_version, rounding)
VALUES (gen_random_uuid(),'00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000aaaa','indicative',1,'USD','USD',1,'1',1,'SAME_CURRENCY','FRESH','v','HALF_EVEN'),
       (gen_random_uuid(),'00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-00000000bbbb','indicative',1,'USD','USD',1,'1',1,'SAME_CURRENCY','FRESH','v','HALF_EVEN'),
       -- a colleague in workspace A (must stay invisible to user A)
       (gen_random_uuid(),'00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000cccc','indicative',2,'USD','USD',1,'2',2,'SAME_CURRENCY','FRESH','v','HALF_EVEN');
INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000cccc','CREATOR'),
  ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000dddd','VIEWER') ON CONFLICT DO NOTHING;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000aaaa', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM fx_conversion_records) = 1, 'user A must see only workspace A conversions';
  ASSERT (SELECT count(*) FROM translation_variants) = 1, 'user A sees own workspace variant';
  ASSERT (SELECT count(*) FROM translation_quota_ledger) = 0, 'quota ledger hidden';
  ASSERT (SELECT count(*) FROM currency_reference) = 32, 'shared reference readable';
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000bbbb', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM translation_variants) = 0, 'user B must not see workspace A variants';
END $$;
-- A VIEWER in workspace A sees neither drafts nor anyone else's conversions.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000dddd', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM translation_variants) = 0, 'a VIEWER must not read drafts';
  ASSERT (SELECT count(*) FROM fx_conversion_records) = 0, 'a VIEWER must not read colleagues conversions';
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000cccc', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM fx_conversion_records) = 1, 'colleague sees only their own conversion';
  ASSERT (SELECT count(*) FROM translation_variants) = 1, 'a CREATOR reads workspace drafts';
END $$;
ROLLBACK;

-- T7: conversion records are immutable.
DO $$ BEGIN
  BEGIN UPDATE fx_conversion_records SET result = 2; RAISE EXCEPTION 'conversion edit allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'conversion edit allowed' THEN RAISE; END IF; END;
  BEGIN DELETE FROM fx_conversion_records; RAISE EXCEPTION 'conversion delete allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'conversion delete allowed' THEN RAISE; END IF; END;
END $$;

-- T8: quota reservation is atomic, idempotent, limit-bound; stale reservations stop counting.
DO $$
DECLARE r JSONB; w UUID := '00000000-0000-0000-0000-0000000000a1';
BEGIN
  r := translation_quota_reserve(w, 'k1', '2026-12', 60, 100);  ASSERT (r->>'ok')::boolean, 'first reserve';
  r := translation_quota_reserve(w, 'k1', '2026-12', 60, 100);  ASSERT (r->>'idempotent')::boolean AND (r->>'ok')::boolean, 'same key is idempotent';
  r := translation_quota_reserve(w, 'k2', '2026-12', 50, 100);  ASSERT NOT (r->>'ok')::boolean, 'limit enforced';
  UPDATE translation_quota_ledger SET state='COMMITTED', actual_chars=30 WHERE request_key='k1';
  r := translation_quota_reserve(w, 'k2', '2026-12', 50, 100);  ASSERT (r->>'ok')::boolean, 'commit counts actual chars';
  r := translation_quota_reserve(w, 'k3', '2026-11', 100, 100); ASSERT (r->>'ok')::boolean, 'periods are separate';
  UPDATE translation_quota_ledger SET updated_at = now() - interval '2 hours' WHERE request_key='k2';
  r := translation_quota_reserve(w, 'k4', '2026-12', 70, 100);  ASSERT (r->>'ok')::boolean, 'stale reservation no longer counts';
  UPDATE translation_quota_ledger SET state='RELEASED' WHERE request_key='k4';
  r := translation_quota_reserve(w, 'k4', '2026-12', 70, 100);  ASSERT NOT (r->>'ok')::boolean, 'released key cannot be reused';
  ASSERT NOT has_function_privilege('authenticated', 'translation_quota_reserve(uuid,text,character,integer,integer,integer)', 'EXECUTE'), 'end users cannot call reserve';
  ASSERT (SELECT count(*) FROM information_schema.columns WHERE table_name='translation_variants' AND column_name IN ('review_item_id','submitted_by','created_by_agent')) = 3, 'variant review columns';
END $$;

-- T9: official-rate conversions are storable with provenance; unknown methods are not.
DO $$ BEGIN
  INSERT INTO fx_conversion_records (conversion_id, workspace_id, actor_id, purpose, amount, from_currency, to_currency, rate_decimal, raw_result, result, method, freshness, policy_version, rounding, official_rate_ref)
  VALUES (gen_random_uuid(),'00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000aaaa','indicative',1,'USD','AED',3.6725,'3.6725',3.67,'OFFICIAL','FRESH','v','HALF_EVEN','{"id":"t"}');
  BEGIN
    INSERT INTO fx_conversion_records (conversion_id, workspace_id, actor_id, purpose, amount, from_currency, to_currency, rate_decimal, raw_result, result, method, freshness, policy_version, rounding)
    VALUES (gen_random_uuid(),'00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000aaaa','indicative',1,'USD','AED',1,'1',1,'GUESSED','FRESH','v','HALF_EVEN');
    RAISE EXCEPTION 'unknown method accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

SELECT 'ALL 93 TESTS PASSED' AS result;
