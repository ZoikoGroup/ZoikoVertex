-- ============================================================================
-- 93_i18n_fx_foundation.sql
-- ZV-ENG-I18N-FX-001 v1.0 — localization, translation and FX domain records.
--
-- ADDITIVE ONLY: new tables, functions, triggers and policies. No existing
-- table, column, constraint or row is altered. Safe to re-run (idempotent).
--
-- Conventions followed (see db_migrations/78_enable_rls_all_tables.sql):
--   * tenant key: workspace_id UUID → workspaces(id)
--   * RLS via public._current_user_workspace_ids() / public._is_superadmin()
--   * the backend uses the service-role key (bypasses RLS); RLS protects
--     direct client access.
--
-- Money: amounts NUMERIC(38,12), rates NUMERIC(38,18) — never float.
-- Shared FX reference data (currency_reference, fx_snapshot_batches,
-- fx_snapshots) carries NO tenant information.
--
-- Apply only to a non-production database until release gates G1–G6 are
-- signed. Rollback = disable feature flags; do not drop evidence tables.
-- Run in Supabase SQL Editor (no migration runner exists in this repo).
-- ============================================================================

BEGIN;

-- ─── 1. User global preferences (spec §13 UserGlobalPreference) ─────────────
CREATE TABLE IF NOT EXISTS public.user_global_preferences (
  user_id          UUID        NOT NULL,
  workspace_id     UUID        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  ui_locale        TEXT        NULL CHECK (ui_locale IS NULL OR ui_locale ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$'),
  format_locale    TEXT        NULL CHECK (format_locale IS NULL OR format_locale ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$'),
  target_locale    TEXT        NULL CHECK (target_locale IS NULL OR target_locale ~ '^[a-z]{2,3}$'),
  display_currency CHAR(3)     NULL CHECK (display_currency IS NULL OR display_currency ~ '^[A-Z]{3}$'),
  timezone         TEXT        NULL CHECK (timezone IS NULL OR length(timezone) <= 64),
  version          INTEGER     NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, workspace_id)
);
COMMENT ON TABLE public.user_global_preferences IS 'Per-user, per-workspace UI language / formatting / display currency / timezone. Display currency is non-authoritative.';

-- ─── 2. Locale capability catalog (spec §05, §13 LocaleCapability) ──────────
CREATE TABLE IF NOT EXISTS public.locale_capabilities (
  locale_tag        TEXT        PRIMARY KEY,
  direction         TEXT        NOT NULL CHECK (direction IN ('ltr','rtl')),
  catalog_status    TEXT        NOT NULL CHECK (catalog_status IN ('NOT_STARTED','MACHINE_DRAFT_UNREVIEWED','REVIEWED')),
  bundle_version    TEXT        NULL,
  enabled           BOOLEAN     NOT NULL DEFAULT false,
  effective_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT locale_enabled_requires_review CHECK (NOT enabled OR catalog_status = 'REVIEWED')
);

-- ─── 3. Translation model registry (pinned artifacts) ───────────────────────
CREATE TABLE IF NOT EXISTS public.translation_model_versions (
  model_id          TEXT        NOT NULL,
  revision          TEXT        NOT NULL,          -- pinned upstream commit
  family            TEXT        NOT NULL,
  license           TEXT        NOT NULL,
  artifact_sha256   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  status            TEXT        NOT NULL CHECK (status IN ('CANDIDATE','APPROVED','RETIRED','REJECTED')),
  approved_by       UUID        NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (model_id, revision)
);

CREATE TABLE IF NOT EXISTS public.translation_pair_capabilities (
  source_lang        TEXT        NOT NULL,
  target_lang        TEXT        NOT NULL,
  model_id           TEXT        NOT NULL,
  revision           TEXT        NOT NULL,
  content_class      TEXT        NOT NULL,
  validation_status  TEXT        NOT NULL CHECK (validation_status IN ('PENDING_HUMAN_REVIEW','VALIDATED','REJECTED')),
  preference_rank    INTEGER     NOT NULL DEFAULT 100,
  evaluation_ref     TEXT        NULL,             -- benchmark report id
  enabled            BOOLEAN     NOT NULL DEFAULT false,
  effective_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source_lang, target_lang, model_id, revision, content_class),
  FOREIGN KEY (model_id, revision) REFERENCES public.translation_model_versions(model_id, revision),
  CONSTRAINT pair_enabled_requires_validation CHECK (NOT enabled OR validation_status = 'VALIDATED')
);

-- ─── 4. Translation jobs — metadata only, never source/target text ──────────
CREATE TABLE IF NOT EXISTS public.translation_jobs (
  job_id                 UUID        PRIMARY KEY,
  workspace_id           UUID        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_id               UUID        NOT NULL,
  purpose                TEXT        NOT NULL CHECK (purpose IN ('personal_reading','draft_assist')),
  content_class          TEXT        NOT NULL,
  risk_class             TEXT        NOT NULL CHECK (risk_class IN ('LOW','MODERATE','HIGH')),
  source_ref_type        TEXT        NULL,
  source_ref_id          TEXT        NULL,
  source_revision        TEXT        NULL,
  source_hash            CHAR(64)    NOT NULL,
  source_code_points     INTEGER     NOT NULL CHECK (source_code_points BETWEEN 1 AND 100000),
  source_locale          TEXT        NOT NULL,
  source_locale_mode     TEXT        NOT NULL CHECK (source_locale_mode IN ('manual','detected')),
  target_locale          TEXT        NOT NULL,
  status                 TEXT        NOT NULL CHECK (status IN ('PROCESSING','COMPLETED','FAILED','BLOCKED','CANCELED')),
  model_id               TEXT        NULL,
  model_revision         TEXT        NULL,
  routing_policy_version TEXT        NOT NULL,
  protection_version     TEXT        NOT NULL,
  protection_mode        TEXT        NULL,
  glossary_version       TEXT        NOT NULL,
  output_hash            CHAR(64)    NULL,
  request_key            TEXT        NULL,
  error_code             TEXT        NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at           TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS translation_jobs_ws_status_idx ON public.translation_jobs (workspace_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS translation_jobs_request_key_uidx ON public.translation_jobs (workspace_id, request_key) WHERE request_key IS NOT NULL;

-- ─── 5. Translation variants (persisted drafts; never published from here) ──
CREATE TABLE IF NOT EXISTS public.translation_variants (
  variant_id                  UUID        PRIMARY KEY,
  workspace_id                UUID        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by                  UUID        NOT NULL,
  translation_job_id          UUID        NOT NULL REFERENCES public.translation_jobs(job_id),
  source_ref_type             TEXT        NULL,
  source_ref_id               TEXT        NULL,
  source_revision             TEXT        NULL,
  source_hash                 CHAR(64)    NOT NULL,
  source_locale               TEXT        NOT NULL,
  target_locale               TEXT        NOT NULL,
  content_class               TEXT        NOT NULL,
  risk_class                  TEXT        NOT NULL,
  body                        TEXT        NOT NULL,
  content_hash                CHAR(64)    NOT NULL,
  revision                    INTEGER     NOT NULL DEFAULT 1 CHECK (revision >= 1),
  status                      TEXT        NOT NULL CHECK (status IN ('MACHINE_DRAFT','HUMAN_EDITED','REVIEW_PENDING','APPROVED','REJECTED','STALE')),
  review_required             BOOLEAN     NOT NULL DEFAULT true CHECK (review_required),
  qualified_reviewer_required BOOLEAN     NOT NULL DEFAULT false,
  machine_generated           BOOLEAN     NOT NULL DEFAULT true,
  model_id                    TEXT        NULL,
  model_revision              TEXT        NULL,
  approval_id                 UUID        NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS translation_variants_ws_idx ON public.translation_variants (workspace_id, status, updated_at DESC);

-- Review linkage and attribution (added 2026-12-24; ADD COLUMN IF NOT EXISTS keeps
-- the migration idempotent for databases that ran the earlier version).
ALTER TABLE public.translation_variants ADD COLUMN IF NOT EXISTS review_item_id   UUID NULL;
ALTER TABLE public.translation_variants ADD COLUMN IF NOT EXISTS submitted_by     UUID NULL;
ALTER TABLE public.translation_variants ADD COLUMN IF NOT EXISTS created_by_agent UUID NULL;

-- Editing variant text must bump the revision and clear any approval.
CREATE OR REPLACE FUNCTION public.translation_variant_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body THEN
    IF NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'translation_variants: text change requires revision = % (got %)', OLD.revision + 1, NEW.revision;
    END IF;
    NEW.approval_id := NULL;
    IF NEW.status = 'APPROVED' THEN NEW.status := 'HUMAN_EDITED'; END IF;
  END IF;
  IF NEW.source_hash IS DISTINCT FROM OLD.source_hash OR NEW.translation_job_id IS DISTINCT FROM OLD.translation_job_id
     OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'translation_variants: source binding and workspace are immutable';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS translation_variant_guard_trg ON public.translation_variants;
CREATE TRIGGER translation_variant_guard_trg BEFORE UPDATE ON public.translation_variants
  FOR EACH ROW EXECUTE FUNCTION public.translation_variant_guard();

-- ─── 6. Glossary (versioned; proposer ≠ approver) ───────────────────────────
CREATE TABLE IF NOT EXISTS public.translation_glossary_entries (
  entry_id          UUID        PRIMARY KEY,
  workspace_id      UUID        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  source_lang       TEXT        NOT NULL CHECK (source_lang ~ '^(\*|[a-z]{2})$'),
  target_lang       TEXT        NOT NULL CHECK (target_lang ~ '^(\*|[a-z]{2})$'),
  source_term       TEXT        NOT NULL CHECK (length(source_term) BETWEEN 1 AND 120),
  target_term       TEXT        NULL CHECK (target_term IS NULL OR length(target_term) BETWEEN 1 AND 120),
  do_not_translate  BOOLEAN     NOT NULL DEFAULT false,
  context           TEXT        NULL,
  version           INTEGER     NOT NULL CHECK (version >= 1),
  status            TEXT        NOT NULL CHECK (status IN ('PROPOSED','APPROVED','REJECTED','SUPERSEDED')),
  proposed_by       UUID        NOT NULL,
  approved_by       UUID        NULL,
  supersedes_id     UUID        NULL REFERENCES public.translation_glossary_entries(entry_id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT glossary_term_or_dnt CHECK (do_not_translate OR target_term IS NOT NULL),
  CONSTRAINT glossary_no_self_approval CHECK (approved_by IS NULL OR approved_by <> proposed_by)
);
CREATE INDEX IF NOT EXISTS translation_glossary_ws_idx ON public.translation_glossary_entries (workspace_id, status);

-- ─── 7. Translation quota ledger (reserve / commit / release by key) ────────
CREATE TABLE IF NOT EXISTS public.translation_quota_ledger (
  workspace_id   UUID        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  request_key    TEXT        NOT NULL,
  period         CHAR(7)     NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  reserved_chars INTEGER     NOT NULL CHECK (reserved_chars >= 0),
  actual_chars   INTEGER     NULL CHECK (actual_chars IS NULL OR actual_chars >= 0),
  state          TEXT        NOT NULL CHECK (state IN ('RESERVED','COMMITTED','RELEASED')),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, request_key)
);

-- Atomic reservation, safe across backend instances: a per-workspace/period
-- advisory lock serialises the check-and-insert. Idempotent per request_key.
-- RESERVED rows older than p_stale_minutes (a crashed request) stop counting.
CREATE OR REPLACE FUNCTION public.translation_quota_reserve(
  p_workspace UUID, p_key TEXT, p_period CHAR(7), p_chars INTEGER, p_limit INTEGER, p_stale_minutes INTEGER DEFAULT 60
) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
  v_existing public.translation_quota_ledger;
  v_used BIGINT;
BEGIN
  IF p_chars < 0 OR p_limit <= 0 THEN RAISE EXCEPTION 'translation_quota_reserve: invalid arguments'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_workspace::text || ':' || p_period, 0));
  SELECT * INTO v_existing FROM public.translation_quota_ledger WHERE workspace_id = p_workspace AND request_key = p_key;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', v_existing.state <> 'RELEASED', 'state', v_existing.state, 'idempotent', true);
  END IF;
  SELECT COALESCE(SUM(CASE WHEN state = 'COMMITTED' THEN COALESCE(actual_chars, reserved_chars) ELSE reserved_chars END), 0)
    INTO v_used
    FROM public.translation_quota_ledger
   WHERE workspace_id = p_workspace AND period = p_period
     AND (state = 'COMMITTED' OR (state = 'RESERVED' AND updated_at > now() - make_interval(mins => p_stale_minutes)));
  IF v_used + p_chars > p_limit THEN
    RETURN jsonb_build_object('ok', false, 'used', v_used, 'limit', p_limit);
  END IF;
  INSERT INTO public.translation_quota_ledger (workspace_id, request_key, period, reserved_chars, state)
  VALUES (p_workspace, p_key, p_period, p_chars, 'RESERVED');
  RETURN jsonb_build_object('ok', true, 'used', v_used + p_chars, 'limit', p_limit);
END $$;
REVOKE ALL ON FUNCTION public.translation_quota_reserve(UUID, TEXT, CHAR(7), INTEGER, INTEGER, INTEGER) FROM PUBLIC;

-- ─── 8. Currency reference (ISO 4217, shared, versioned) ────────────────────
CREATE TABLE IF NOT EXISTS public.currency_reference (
  code             CHAR(3)     NOT NULL CHECK (code ~ '^[A-Z]{3}$'),
  numeric_code     CHAR(3)     NOT NULL CHECK (numeric_code ~ '^\d{3}$'),
  exponent         SMALLINT    NOT NULL CHECK (exponent BETWEEN 0 AND 4),
  name             TEXT        NOT NULL,
  enabled          BOOLEAN     NOT NULL DEFAULT false,
  catalog_version  TEXT        NOT NULL,
  valid_from       DATE        NOT NULL DEFAULT DATE '1970-01-01',
  valid_to         DATE        NULL,
  PRIMARY KEY (code, catalog_version)
);

INSERT INTO public.currency_reference (code, numeric_code, exponent, name, enabled, catalog_version) VALUES
  ('USD','840',2,'US Dollar',true,'iso4217-r1-2026-12-23'), ('EUR','978',2,'Euro',true,'iso4217-r1-2026-12-23'),
  ('GBP','826',2,'Pound Sterling',true,'iso4217-r1-2026-12-23'), ('CAD','124',2,'Canadian Dollar',true,'iso4217-r1-2026-12-23'),
  ('AUD','036',2,'Australian Dollar',true,'iso4217-r1-2026-12-23'), ('NZD','554',2,'New Zealand Dollar',true,'iso4217-r1-2026-12-23'),
  ('JPY','392',0,'Yen',true,'iso4217-r1-2026-12-23'), ('CHF','756',2,'Swiss Franc',true,'iso4217-r1-2026-12-23'),
  ('CNY','156',2,'Yuan Renminbi',true,'iso4217-r1-2026-12-23'), ('HKD','344',2,'Hong Kong Dollar',true,'iso4217-r1-2026-12-23'),
  ('SGD','702',2,'Singapore Dollar',true,'iso4217-r1-2026-12-23'), ('INR','356',2,'Indian Rupee',true,'iso4217-r1-2026-12-23'),
  ('AED','784',2,'UAE Dirham',true,'iso4217-r1-2026-12-23'), ('SAR','682',2,'Saudi Riyal',true,'iso4217-r1-2026-12-23'),
  ('ZAR','710',2,'Rand',true,'iso4217-r1-2026-12-23'), ('KES','404',2,'Kenyan Shilling',true,'iso4217-r1-2026-12-23'),
  ('NGN','566',2,'Naira',true,'iso4217-r1-2026-12-23'), ('MAD','504',2,'Moroccan Dirham',true,'iso4217-r1-2026-12-23'),
  ('GHS','936',2,'Ghana Cedi',true,'iso4217-r1-2026-12-23'), ('EGP','818',2,'Egyptian Pound',true,'iso4217-r1-2026-12-23'),
  ('XAF','950',0,'CFA Franc BEAC',true,'iso4217-r1-2026-12-23'), ('BRL','986',2,'Brazilian Real',true,'iso4217-r1-2026-12-23'),
  ('MXN','484',2,'Mexican Peso',true,'iso4217-r1-2026-12-23'), ('KRW','410',0,'Won',true,'iso4217-r1-2026-12-23'),
  ('SEK','752',2,'Swedish Krona',true,'iso4217-r1-2026-12-23'), ('NOK','578',2,'Norwegian Krone',true,'iso4217-r1-2026-12-23'),
  ('DKK','208',2,'Danish Krone',true,'iso4217-r1-2026-12-23'), ('PLN','985',2,'Zloty',true,'iso4217-r1-2026-12-23'),
  ('KWD','414',3,'Kuwaiti Dinar',true,'iso4217-r1-2026-12-23'), ('BHD','048',3,'Bahraini Dinar',true,'iso4217-r1-2026-12-23'),
  ('OMR','512',3,'Rial Omani',true,'iso4217-r1-2026-12-23'), ('JMD','388',2,'Jamaican Dollar',true,'iso4217-r1-2026-12-23')
ON CONFLICT (code, catalog_version) DO NOTHING;

-- ─── 9. FX snapshots (append-only; corrections supersede) ───────────────────
CREATE TABLE IF NOT EXISTS public.fx_snapshot_batches (
  batch_id            UUID        PRIMARY KEY,
  provider            TEXT        NOT NULL,
  dataset             TEXT        NOT NULL,
  rate_type           TEXT        NOT NULL CHECK (rate_type IN ('DAILY_REFERENCE_BLENDED','DAILY_REFERENCE','INTRADAY_MID')),
  base_currency       CHAR(3)     NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$'),
  effective_date      DATE        NOT NULL,
  retrieved_at        TIMESTAMPTZ NOT NULL,
  status              TEXT        NOT NULL CHECK (status IN ('ACCEPTED','QUARANTINED','SUPERSEDED')),
  supersedes_id       UUID        NULL REFERENCES public.fx_snapshot_batches(batch_id),
  superseded_by       UUID        NULL REFERENCES public.fx_snapshot_batches(batch_id) DEFERRABLE INITIALLY DEFERRED,
  checksum            CHAR(64)    NOT NULL,
  catalog_version     TEXT        NOT NULL,
  missing_currencies  TEXT[]      NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS fx_batches_lookup_idx ON public.fx_snapshot_batches (provider, dataset, base_currency, status, effective_date DESC, retrieved_at DESC);
-- At most one current (non-superseded) batch per source/base/date.
CREATE UNIQUE INDEX IF NOT EXISTS fx_batches_one_current_uidx ON public.fx_snapshot_batches (provider, dataset, base_currency, effective_date) WHERE status <> 'SUPERSEDED';

CREATE TABLE IF NOT EXISTS public.fx_snapshots (
  snapshot_id              UUID          PRIMARY KEY,
  batch_id                 UUID          NOT NULL REFERENCES public.fx_snapshot_batches(batch_id),
  quote_currency           CHAR(3)       NOT NULL CHECK (quote_currency ~ '^[A-Z]{3}$'),
  rate_decimal             NUMERIC(38,18) NOT NULL CHECK (rate_decimal > 0),
  status                   TEXT          NOT NULL CHECK (status IN ('ACCEPTED','QUARANTINED')),
  quarantine_reason        TEXT          NULL,
  provider_observation_id  TEXT          NOT NULL,
  contributing_providers   JSONB         NULL,
  UNIQUE (batch_id, quote_currency)
);

-- Append-only guard: snapshot values never change; batches may only move to
-- SUPERSEDED (with superseded_by) — nothing is ever deleted.
CREATE OR REPLACE FUNCTION public.fx_snapshots_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% is append-only: DELETE is not allowed', TG_TABLE_NAME;
  END IF;
  IF TG_TABLE_NAME = 'fx_snapshots' THEN
    RAISE EXCEPTION 'fx_snapshots is append-only: UPDATE is not allowed (insert a correction batch)';
  END IF;
  -- fx_snapshot_batches: only status → SUPERSEDED and superseded_by may change.
  IF NEW.status <> 'SUPERSEDED' OR OLD.status = 'SUPERSEDED'
     OR NEW.batch_id <> OLD.batch_id OR NEW.provider <> OLD.provider OR NEW.dataset <> OLD.dataset
     OR NEW.rate_type <> OLD.rate_type OR NEW.base_currency <> OLD.base_currency
     OR NEW.effective_date <> OLD.effective_date OR NEW.retrieved_at <> OLD.retrieved_at
     OR NEW.checksum <> OLD.checksum OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id THEN
    RAISE EXCEPTION 'fx_snapshot_batches is append-only: only supersession is allowed';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fx_snapshots_append_only_trg ON public.fx_snapshots;
CREATE TRIGGER fx_snapshots_append_only_trg BEFORE UPDATE OR DELETE ON public.fx_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.fx_snapshots_append_only();
DROP TRIGGER IF EXISTS fx_batches_append_only_trg ON public.fx_snapshot_batches;
CREATE TRIGGER fx_batches_append_only_trg BEFORE UPDATE OR DELETE ON public.fx_snapshot_batches
  FOR EACH ROW EXECUTE FUNCTION public.fx_snapshots_append_only();

-- Atomic batch insert used by the backend (SupabaseFxStore.insertBatch).
CREATE OR REPLACE FUNCTION public.fx_insert_snapshot_batch(p_batch JSONB) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID := (p_batch->>'batch_id')::uuid;
  q JSONB;
BEGIN
  -- Correction: supersede the current batch for the same source/base/date in
  -- the SAME transaction, so there is never a moment with zero or two current
  -- batches. superseded_by's FK is deferred until commit.
  IF NULLIF(p_batch->>'supersedes_id','') IS NOT NULL THEN
    UPDATE public.fx_snapshot_batches SET status = 'SUPERSEDED', superseded_by = v_id
     WHERE batch_id = (p_batch->>'supersedes_id')::uuid AND status <> 'SUPERSEDED';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fx_insert_snapshot_batch: batch % is not current', p_batch->>'supersedes_id';
    END IF;
  END IF;
  INSERT INTO public.fx_snapshot_batches (batch_id, provider, dataset, rate_type, base_currency, effective_date,
    retrieved_at, status, supersedes_id, superseded_by, checksum, catalog_version, missing_currencies)
  VALUES (v_id, p_batch->>'provider', p_batch->>'dataset', p_batch->>'rate_type', p_batch->>'base',
    (p_batch->>'effective_date')::date, (p_batch->>'retrieved_at')::timestamptz, 'ACCEPTED',
    NULLIF(p_batch->>'supersedes_id','')::uuid, NULL, p_batch->>'checksum', p_batch->>'catalog_version',
    COALESCE(ARRAY(SELECT jsonb_array_elements_text(p_batch->'missing_currencies')), '{}'));
  FOR q IN SELECT * FROM jsonb_array_elements(p_batch->'quotes') LOOP
    INSERT INTO public.fx_snapshots (snapshot_id, batch_id, quote_currency, rate_decimal, status,
      quarantine_reason, provider_observation_id, contributing_providers)
    VALUES ((q->>'snapshot_id')::uuid, v_id, q->>'quote', (q->>'rate')::numeric, q->>'status',
      q->>'quarantine_reason', q->>'provider_observation_id', q->'contributing_providers');
  END LOOP;
  RETURN v_id;   -- any failure above aborts the whole batch, including the supersession
END $$;
REVOKE ALL ON FUNCTION public.fx_insert_snapshot_batch(JSONB) FROM PUBLIC;

-- ─── 10. FX policy (workspace, versioned, independent approval) ─────────────
CREATE TABLE IF NOT EXISTS public.fx_policies (
  policy_id          UUID        PRIMARY KEY,
  workspace_id       UUID        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  version            INTEGER     NOT NULL CHECK (version >= 1),
  status             TEXT        NOT NULL CHECK (status IN ('PROPOSED','ACTIVE','SUPERSEDED','REJECTED')),
  reporting_currency CHAR(3)     NULL CHECK (reporting_currency IS NULL OR reporting_currency ~ '^[A-Z]{3}$'),
  rate_source_order  JSONB       NOT NULL,
  rounding           TEXT        NOT NULL CHECK (rounding IN ('HALF_EVEN','HALF_UP')),
  allowed_purposes   TEXT[]      NOT NULL,
  max_rate_age_hours INTEGER     NULL,
  proposed_by        UUID        NOT NULL,
  approved_by        UUID        NULL,
  effective_from     TIMESTAMPTZ NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, version),
  CONSTRAINT fx_policy_no_self_approval CHECK (approved_by IS NULL OR approved_by <> proposed_by),
  CONSTRAINT fx_policy_active_needs_approver CHECK (status <> 'ACTIVE' OR approved_by IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS fx_policies_one_active_uidx ON public.fx_policies (workspace_id) WHERE status = 'ACTIVE';

-- ─── 11. Conversion records (tenant-scoped, immutable) ──────────────────────
CREATE TABLE IF NOT EXISTS public.fx_conversion_records (
  conversion_id   UUID           PRIMARY KEY,
  workspace_id    UUID           NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_id        UUID           NOT NULL,
  purpose         TEXT           NOT NULL CHECK (purpose IN ('indicative','reporting','billing_estimate','budget_planning')),
  amount          NUMERIC(38,12) NOT NULL,
  from_currency   CHAR(3)        NOT NULL,
  to_currency     CHAR(3)        NOT NULL,
  rate_decimal    NUMERIC(38,18) NOT NULL CHECK (rate_decimal > 0),
  raw_result      TEXT           NOT NULL,      -- exact product as decimal string
  result          NUMERIC(38,12) NOT NULL,
  method          TEXT           NOT NULL CHECK (method IN ('SAME_CURRENCY','DIRECT','INVERSE','CROSS','OFFICIAL','OFFICIAL_INVERSE')),
  snapshot_ids    UUID[]         NOT NULL DEFAULT '{}',
  batch_id        UUID           NULL REFERENCES public.fx_snapshot_batches(batch_id),
  freshness       TEXT           NOT NULL,
  policy_version  TEXT           NOT NULL,
  rounding        TEXT           NOT NULL,
  created_at      TIMESTAMPTZ    NOT NULL DEFAULT now()
);
-- Finance-approved official rates (2026-12-24): provenance of the applied entry,
-- and the widened method check for databases that ran the earlier version.
ALTER TABLE public.fx_conversion_records ADD COLUMN IF NOT EXISTS official_rate_ref JSONB NULL;
ALTER TABLE public.fx_conversion_records DROP CONSTRAINT IF EXISTS fx_conversion_records_method_check;
ALTER TABLE public.fx_conversion_records ADD CONSTRAINT fx_conversion_records_method_check
  CHECK (method IN ('SAME_CURRENCY','DIRECT','INVERSE','CROSS','OFFICIAL','OFFICIAL_INVERSE'));
CREATE INDEX IF NOT EXISTS fx_conversions_actor_idx ON public.fx_conversion_records (workspace_id, actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS fx_conversions_ws_idx ON public.fx_conversion_records (workspace_id, created_at DESC);
DROP TRIGGER IF EXISTS fx_conversions_append_only_trg ON public.fx_conversion_records;
CREATE OR REPLACE FUNCTION public.fx_conversions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'fx_conversion_records is immutable'; END $$;
-- UPDATE and DELETE are both refused (spec §11 audit record). Retention purges,
-- once Legal sets a period, need a dedicated privileged path (report §24).
CREATE TRIGGER fx_conversions_append_only_trg BEFORE UPDATE OR DELETE ON public.fx_conversion_records
  FOR EACH ROW EXECUTE FUNCTION public.fx_conversions_immutable();

-- ─── 12. Report normalisation facts (spec §13 ReportNormalizationFact) ──────
-- Native facts are NOT stored here; this references them. A native per-day
-- metric fact table does not exist yet (see assessment §17 B8).
CREATE TABLE IF NOT EXISTS public.report_normalization_facts (
  fact_id             UUID           PRIMARY KEY,
  workspace_id        UUID           NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  source_table        TEXT           NOT NULL,
  source_fact_id      TEXT           NOT NULL,
  source_fact_version TEXT           NOT NULL,
  native_amount       NUMERIC(38,12) NOT NULL,
  native_currency     CHAR(3)        NOT NULL,
  snapshot_ids        UUID[]         NOT NULL,
  normalized_amount   NUMERIC(38,12) NOT NULL,
  reporting_currency  CHAR(3)        NOT NULL,
  method              TEXT           NOT NULL,
  rate_effective_date DATE           NOT NULL,
  policy_id           UUID           NOT NULL REFERENCES public.fx_policies(policy_id),
  coverage            TEXT           NOT NULL CHECK (coverage IN ('CONVERTED','EXCLUDED_MISSING_RATE','EXCLUDED_MISSING_CURRENCY','QUARANTINED')),
  report_revision     INTEGER        NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ    NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_fact_id, source_fact_version, policy_id, reporting_currency)
);

-- ─── 13. Row-level security ─────────────────────────────────────────────────
ALTER TABLE public.user_global_preferences      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_jobs             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_variants         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_glossary_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_quota_ledger     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_policies                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_conversion_records        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_normalization_facts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locale_capabilities          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_model_versions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_pair_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.currency_reference           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_snapshot_batches          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_snapshots                 ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Own preferences only.
  DROP POLICY IF EXISTS ugp_self ON public.user_global_preferences;
  CREATE POLICY ugp_self ON public.user_global_preferences FOR ALL TO authenticated
    USING (user_id = auth.uid() AND workspace_id IN (SELECT public._current_user_workspace_ids()))
    WITH CHECK (user_id = auth.uid() AND workspace_id IN (SELECT public._current_user_workspace_ids()));

  -- Tenant-scoped read for workspace members; writes are service-role only.
  DROP POLICY IF EXISTS tj_ws_read ON public.translation_jobs;
  CREATE POLICY tj_ws_read ON public.translation_jobs FOR SELECT TO authenticated
    USING (actor_id = auth.uid() AND workspace_id IN (SELECT public._current_user_workspace_ids()));

  -- Saved drafts hold workspace content: content creators and reviewers only
  -- (mirrors translation.variant.view in backend/src/shared/i18nfx/permissions.ts).
  DROP POLICY IF EXISTS tv_ws_read ON public.translation_variants;
  CREATE POLICY tv_ws_read ON public.translation_variants FOR SELECT TO authenticated
    USING (public._is_superadmin() OR workspace_id IN (
      SELECT wm.workspace_id FROM public.workspace_members wm
      WHERE wm.user_id = auth.uid()
        AND upper(wm.role::text) IN ('WORKSPACE_OWNER','ADMIN','MANAGER','CAMPAIGN_MANAGER','CREATOR','PUBLISHER','BRAND_REVIEWER',
                               'REVIEWER','VALIDATOR','APPROVER','COMPLIANCE_REVIEWER')));

  DROP POLICY IF EXISTS tg_ws_read ON public.translation_glossary_entries;
  CREATE POLICY tg_ws_read ON public.translation_glossary_entries FOR SELECT TO authenticated
    USING (workspace_id IN (SELECT public._current_user_workspace_ids()) OR public._is_superadmin());

  DROP POLICY IF EXISTS fxp_ws_read ON public.fx_policies;
  CREATE POLICY fxp_ws_read ON public.fx_policies FOR SELECT TO authenticated
    USING (workspace_id IN (SELECT public._current_user_workspace_ids()) OR public._is_superadmin());

  -- A conversion is visible to the person who made it (as the API does). Who
  -- else may see a workspace's conversions is a Finance decision (report §24).
  DROP POLICY IF EXISTS fxc_ws_read ON public.fx_conversion_records;
  CREATE POLICY fxc_ws_read ON public.fx_conversion_records FOR SELECT TO authenticated
    USING ((actor_id = auth.uid() AND workspace_id IN (SELECT public._current_user_workspace_ids())) OR public._is_superadmin());

  DROP POLICY IF EXISTS rnf_ws_read ON public.report_normalization_facts;
  CREATE POLICY rnf_ws_read ON public.report_normalization_facts FOR SELECT TO authenticated
    USING (workspace_id IN (SELECT public._current_user_workspace_ids()) OR public._is_superadmin());

  -- Shared, non-tenant reference data: readable by any signed-in user.
  DROP POLICY IF EXISTS lc_read ON public.locale_capabilities;
  CREATE POLICY lc_read ON public.locale_capabilities FOR SELECT TO authenticated USING (true);
  DROP POLICY IF EXISTS tmv_read ON public.translation_model_versions;
  CREATE POLICY tmv_read ON public.translation_model_versions FOR SELECT TO authenticated USING (true);
  DROP POLICY IF EXISTS tpc_read ON public.translation_pair_capabilities;
  CREATE POLICY tpc_read ON public.translation_pair_capabilities FOR SELECT TO authenticated USING (true);
  DROP POLICY IF EXISTS cr_read ON public.currency_reference;
  CREATE POLICY cr_read ON public.currency_reference FOR SELECT TO authenticated USING (true);
  DROP POLICY IF EXISTS fxb_read ON public.fx_snapshot_batches;
  CREATE POLICY fxb_read ON public.fx_snapshot_batches FOR SELECT TO authenticated USING (true);
  DROP POLICY IF EXISTS fxs_read ON public.fx_snapshots;
  CREATE POLICY fxs_read ON public.fx_snapshots FOR SELECT TO authenticated USING (true);
  -- translation_quota_ledger: no client policies (service role only).
END $$;

-- Register the audit event types this feature emits (shared/i18nfx/evidence.ts). Without them the
-- audit trigger (trg_validate_audit_event_type) rejects every write, so e.g. saving a language
-- preference failed with "Invalid or inactive event_type". Category matches evidence.ts.
-- Skipped where the platform registry does not exist (isolated migration tests).
DO $$
BEGIN
  IF to_regclass('public.event_type_registry') IS NOT NULL THEN
    INSERT INTO public.event_type_registry (event_type, category, display_title, description, default_risk_level, default_retention_class)
    VALUES
      ('preference.updated', 'content_lifecycle', 'Language & Currency Preference Updated', 'User changed interface language, regional format, display currency or time zone.', 'low', 'STANDARD'),
      ('translation.requested', 'content_lifecycle', 'Translation Requested', 'Machine translation requested by a user (text is not stored in the event).', 'low', 'STANDARD'),
      ('translation.completed', 'content_lifecycle', 'Translation Completed', 'Machine translation job completed.', 'low', 'STANDARD'),
      ('translation.failed', 'content_lifecycle', 'Translation Failed', 'Machine translation job failed.', 'low', 'STANDARD'),
      ('translation.canceled', 'content_lifecycle', 'Translation Canceled', 'Machine translation job canceled.', 'low', 'STANDARD'),
      ('variant.created', 'content_lifecycle', 'Translated Variant Created', 'Machine-drafted translated variant saved as a draft.', 'low', 'EXTENDED'),
      ('variant.submitted_for_review', 'content_lifecycle', 'Translated Variant Submitted', 'Translated variant sent to the review queue.', 'medium', 'EXTENDED'),
      ('variant.approval_rejected_self', 'content_lifecycle', 'Self-Approval Refused', 'A user tried to approve their own translated variant.', 'medium', 'EXTENDED'),
      ('variant.approval_needs_qualified_reviewer', 'content_lifecycle', 'Qualified Reviewer Required', 'Variant approval refused: reviewer not qualified for the language/class.', 'medium', 'EXTENDED'),
      ('agent.translation.requested', 'content_lifecycle', 'Agent Translation Requested', 'An agent requested a machine translation through the governed tool.', 'medium', 'EXTENDED'),
      ('agent.translation.draft_created', 'content_lifecycle', 'Agent Translation Draft Created', 'An agent created a translated draft (never auto-approved).', 'medium', 'EXTENDED'),
      ('agent.translation.blocked', 'content_lifecycle', 'Agent Translation Blocked', 'An agent translation request was blocked by policy.', 'medium', 'EXTENDED'),
      ('fx.conversion.completed', 'policy_governance', 'Indicative Currency Conversion', 'Indicative display conversion recorded (not an accounting conversion).', 'low', 'EXTENDED'),
      ('fx.snapshot.accepted', 'policy_governance', 'FX Reference Rates Accepted', 'Daily reference-rate snapshot accepted.', 'low', 'EXTENDED'),
      ('fx.snapshot.quarantined', 'policy_governance', 'FX Reference Rates Quarantined', 'Daily reference-rate snapshot quarantined by validation.', 'medium', 'EXTENDED'),
      ('agent.fx.converted', 'content_lifecycle', 'Agent Currency Conversion', 'An agent performed an indicative currency conversion.', 'medium', 'EXTENDED'),
      ('agent.fx.failed', 'content_lifecycle', 'Agent Currency Conversion Failed', 'An agent currency conversion failed or was refused.', 'medium', 'EXTENDED')
    ON CONFLICT (event_type) DO UPDATE SET is_active = true;
  END IF;
END $$;

COMMIT;
