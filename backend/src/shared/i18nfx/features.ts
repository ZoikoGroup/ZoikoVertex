/**
 * Feature flags for the ZV-ENG-I18N-FX-001 capabilities (localization,
 * translation, currency conversion).
 *
 * Every flag defaults to OFF. In production a flag can only be ON when
 * I18N_FX_PRODUCTION_ACTIVATION_APPROVED=true is also set, which is reserved for
 * after release gates G1–G6 are signed (spec §17). Until then production is
 * forced off regardless of the individual flags.
 *
 * Flags are read on every call (not cached at import) so tests and local
 * operators can toggle them without a restart of the import graph.
 */

export type I18nFxFeature =
  | 'I18N_PREFERENCES'   // GET/PATCH /me/global-preferences, capabilities
  | 'TRANSLATION'        // translator + variants
  | 'FX'                 // currency catalog, conversions, fx-policy
  | 'FX_INGESTION'       // background rate ingestion worker
  | 'FX_REPORTING';      // reporting-currency normalisation in dashboards

const ENV_KEYS: Record<I18nFxFeature, string> = {
  I18N_PREFERENCES: 'FEATURE_I18N_PREFERENCES_ENABLED',
  TRANSLATION:      'FEATURE_TRANSLATION_ENABLED',
  FX:               'FEATURE_FX_ENABLED',
  FX_INGESTION:     'FEATURE_FX_INGESTION_ENABLED',
  FX_REPORTING:     'FEATURE_FX_REPORTING_ENABLED',
};

function truthy(v: string | undefined): boolean {
  return v === 'true' || v === '1';
}

export function productionActivationApproved(): boolean {
  return truthy(process.env.I18N_FX_PRODUCTION_ACTIVATION_APPROVED);
}

export function isFeatureEnabled(feature: I18nFxFeature): boolean {
  if (!truthy(process.env[ENV_KEYS[feature]])) return false;
  if (process.env.NODE_ENV === 'production' && !productionActivationApproved()) return false;
  return true;
}

export function featureSnapshot(): Record<I18nFxFeature, boolean> {
  return {
    I18N_PREFERENCES: isFeatureEnabled('I18N_PREFERENCES'),
    TRANSLATION:      isFeatureEnabled('TRANSLATION'),
    FX:               isFeatureEnabled('FX'),
    FX_INGESTION:     isFeatureEnabled('FX_INGESTION'),
    FX_REPORTING:     isFeatureEnabled('FX_REPORTING'),
  };
}

/**
 * Persistence backend for the new domain records.
 *  - 'memory'   : process-local store for the i18n/FX tables (jobs, drafts,
 *                 glossary, conversions, snapshots, quota, evidence). Local
 *                 development / tests only; data is lost on restart.
 *  - 'supabase' : the additive tables from db_migrations/93_i18n_fx_foundation.sql.
 *                 Only valid once that migration is applied to the target DB.
 *
 * NOT covered by this switch: the governed agent tools always use the
 * platform's own tables (agents, agent_runs, run_events, workspaces,
 * capabilities, governance gates) through supabaseAdmin, and the orphan-run
 * reaper reads agent_runs whenever TRANSLATION or FX is enabled. Enabling those
 * flags with a backend pointed at a shared database therefore reads and writes
 * that database's agent tables, whatever this returns. Point the backend at an
 * isolated database before enabling them (report §24).
 */
export function i18nFxStoreKind(): 'memory' | 'supabase' {
  return process.env.I18N_FX_STORE === 'supabase' ? 'supabase' : 'memory';
}
