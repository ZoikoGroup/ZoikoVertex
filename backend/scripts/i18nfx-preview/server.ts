/**
 * ISOLATED LOCAL PREVIEW for the i18n/FX features (ZV-ENG-I18N-FX-001). Never deploy this.
 *
 * Runs the REAL backend i18n/FX code (routes, permissions, DLP, protected-token handling,
 * routing, validation, decimal FX, quotas, evidence) with:
 *   - no Supabase at all: every SUPABASE_* variable points at a dead loopback address, so any
 *     code path that tries the platform database fails locally instead of reaching it;
 *   - no .env: this file is started with its own directory as the working directory, and the
 *     process refuses to start if a .env file is present there;
 *   - in-memory i18n/FX stores (lost on restart);
 *   - one synthetic test user and workspace (no real account);
 *   - feature flags ON for this process only, development mode, production activation OFF;
 *   - only the language pairs / UI locales listed in PREVIEW_PAIRS / PREVIEW_LOCALES (local
 *     preview criteria, report section 25), labelled "Preview / Not verified" in the UI.
 *
 * Exchange rates: Frankfurter daily reference rates (free, no key), fetched once at start and
 * labelled indicative / not live. No rate is invented; if the fetch fails, conversions fail.
 *
 * Start (from repo root):
 *   TRANSLATION_SERVICE_TOKEN=... node -r ts-node/register/transpile-only backend/scripts/i18nfx-preview/server.ts
 * (see frontend/scripts/i18nfx-preview/README in report section 25 for the full sequence)
 */
import { existsSync } from 'fs';
import path from 'path';

const DEAD = 'http://127.0.0.1:9'; // discard port: nothing listens, connections are refused

function isolate(): void {
  process.chdir(__dirname);
  if (existsSync(path.join(process.cwd(), '.env'))) throw new Error('refusing to start: a .env file is present in the preview directory');
  Object.assign(process.env, {
    NODE_ENV: 'development',
    SUPABASE_URL: DEAD,
    SUPABASE_KEY: 'preview-not-a-key',
    SUPABASE_SERVICE_ROLE_KEY: 'preview-not-a-key',
    I18N_FX_STORE: 'memory',
    I18N_FX_PRODUCTION_ACTIVATION_APPROVED: 'false',
    EMERGENCY_LOCK_STORE: 'memory',
    FEATURE_I18N_PREFERENCES_ENABLED: 'true',
    FEATURE_TRANSLATION_ENABLED: 'true',
    FEATURE_FX_ENABLED: 'true',
    FEATURE_FX_INGESTION_ENABLED: 'false', // one fetch at start below, no background worker
    FEATURE_FX_REPORTING_ENABLED: 'false',
    TRANSLATION_ALLOW_UNVALIDATED_PAIRS: 'true',
    TRANSLATION_PREVIEW_PAIRS: process.env.PREVIEW_PAIRS ?? '',
    I18N_ALLOW_UNREVIEWED_PREVIEW: 'true',
    I18N_PREVIEW_LOCALES: process.env.PREVIEW_LOCALES ?? '',
    TRANSLATION_SERVICE_URL: process.env.TRANSLATION_SERVICE_URL ?? 'http://127.0.0.1:8088',
  });
  for (const k of Object.keys(process.env)) {
    if (/SUPABASE/.test(k) && process.env[k] && /^https?:/.test(process.env[k]!) && new URL(process.env[k]!).hostname !== '127.0.0.1') {
      throw new Error(`refusing to start: ${k} points outside this machine`);
    }
  }
  if (!process.env.PREVIEW_PAIRS || !process.env.PREVIEW_LOCALES) throw new Error('set PREVIEW_PAIRS and PREVIEW_LOCALES explicitly');
  if (!process.env.TRANSLATION_SERVICE_TOKEN) throw new Error('set TRANSLATION_SERVICE_TOKEN (the local translation service token)');
}

async function main(): Promise<void> {
  isolate();
  // Imported only after the environment is isolated (config/env reads it at import time).
  const express = (await import('express')).default;
  const { registerI18nFxRoutes } = await import('../../src/domains/localization/routes');
  const { runFxIngestionOnce } = await import('../../src/workers/fxIngestionWorker');

  const PREVIEW_USER = { id: '00000000-0000-4000-8000-00000000a001', email: 'preview.user@example.invalid', role: 'WORKSPACE_OWNER',
    workspace_id: '00000000-0000-4000-8000-00000000b001', org_id: null, workspace_plan: 'preview', workspace_status: 'active' };

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => { res.setHeader('X-Preview', 'isolated-local-preview'); next(); });
  // Synthetic identity for the preview only; the real middleware validates a Supabase JWT.
  const authenticate: import('express').RequestHandler = (req, _res, next) => { (req as any).user = { ...PREVIEW_USER }; next(); };
  registerI18nFxRoutes(app, authenticate, (_req, _res, next) => next());
  app.get('/preview/health', (_req, res) => { res.json({ ok: true, mode: 'isolated-local-preview', pairs: process.env.TRANSLATION_PREVIEW_PAIRS, locales: process.env.I18N_PREVIEW_LOCALES }); });

  const port = Number(process.env.PREVIEW_PORT ?? 5106);
  app.listen(port, '127.0.0.1', () => console.log(`[i18nfx-preview] listening on http://127.0.0.1:${port} (isolated; Supabase unreachable by design)`));
  await runFxIngestionOnce(); // Frankfurter daily reference rates into the in-memory store
  console.log('[i18nfx-preview] FX ingestion attempted (see log line above for the outcome)');
}

main().catch(err => { console.error('[i18nfx-preview] failed:', err instanceof Error ? err.message : err); process.exit(1); });
