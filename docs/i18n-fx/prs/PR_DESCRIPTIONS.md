# Zoiko Vertex i18n/FX — PR Review Package & Commit Guide

Base commit: `966729a6` (`origin/main`, PR #420).
**Status:** Local uncommitted working tree (`feat/i18n-fx`). Nothing has been committed, pushed, merged, or deployed. All production feature flags default **OFF**.

> Apply patches in numerical order `01` → `09` on top of `966729a6`. Every patch set is generated and verified by `docs/i18n-fx/prs/build_patchsets.py`.

## Audit summary

- **Secrets / credentials / `.env` / model weights / caches / `.tgz`:** **0** forbidden paths; **0** real secrets (3 backend hits are synthetic DLP unit-test fixtures; 1 hit inside `09-docs.patch` is compressed JPEG bytes in `docs/i18n-fx/screenshots/pass28/lang_ja-JP_agents_studio.jpg`).
- **Database migrations:** sequentially numbered after `92_media_library_description.sql`:
  - `93_i18n_fx_foundation.sql` + `93_i18n_fx_foundation.down.sql` (tested apply → 92 assertions → refused rollback → opt-in rollback → reapply → 92 assertions on throwaway Postgres 18; **not yet run on sandbox Supabase**).
  - `94_autonomy_lock_events.sql` + `94_autonomy_lock_events.down.sql` (proposal, OFF by default).
- **Production feature flags (`backend/src/shared/i18nfx/features.ts`):** all 5 flags (`FEATURE_I18N_PREFERENCES_ENABLED`, `FEATURE_TRANSLATION_ENABLED`, `FEATURE_FX_ENABLED`, `FEATURE_FX_INGESTION_ENABLED`, `FEATURE_FX_REPORTING_ENABLED`) default **OFF** and are forced OFF in production unless `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=true`.
- **Unrelated files:** `landing/src/app/privacy/page.tsx` matches `origin/main` (`966729a6`) verbatim and is excluded from all 9 patches.

---

## Patch sets (dependency order)

### PR 01 — `01-security-fixes.patch` (independent)
- **Commit:** `fix(security): enforce AI token quota, operations guards, and review-queue tenant isolation`
- **Scope:** `reviewQueueController.ts`, operations mount/pre-mount guards in `server.ts`, `securityFixes.test.ts`, operations route/security tests.
- **Verification:** `backend` `tsc` clean, `securityFixes.test.ts` green; 3 pre-existing `operationsApi.test.ts` frontend-source checks remain unchanged from `main`.

### PR 02 — `02-test-hygiene.patch` (independent)
- **Commit:** `test: align stale RBAC assertions, mock LLM SDK, and isolate DB fixture`
- **Scope:** `promptGovernance.test.ts` (removes real Groq/OpenAI calls), `phase5.rbac.test.ts`, `phase1.rbac.test.ts`, `phase6_5.verificationBugFixes.test.ts`.
- **Verification:** Full backend suite has zero network/paid calls and passes 1,931 tests.

### PR 03 — `03-emergency-locks-proposal.patch` (independent; OFF by default)
- **Commit:** `feat(governance): add opt-in durable emergency autonomy locks and migration 94`
- **Scope:** `backend/src/shared/emergencyLocks/*`, `emergencyLocks.test.ts`, `db_migrations/94_autonomy_lock_events.{sql,down.sql}`, tests.
- **Note:** Proposal only; OFF by default; requires CTO/DevOps approval before sandbox migration.

### PR 04 — `04-i18nfx-backend.patch` (depends on 01)
- **Commit:** `feat(i18n-fx): add flag-gated backend preferences, translation orchestrator, ISO 4217 FX engine, and migration 93`
- **Scope:** `backend/src/domains/{fx,localization}/*`, `backend/src/shared/i18nfx/*`, `fxIngestionWorker.ts`, `campaignsV2Controller.ts` additive `money` field, `budgetTierProposal.ts` (unwired proposal), `agentCapability.service.ts` opt-in `translate`, `server.ts` i18n/FX wiring, `db_migrations/93_i18n_fx_foundation.{sql,down.sql}`, `backend/src/test/i18nfx/*`.
- **Note:** Original financial records, campaign budgets, and `budgetAuthController.ts` thresholds are unchanged. All flags default **OFF**.

### PR 05 — `05-campaign-spend-accuracy.patch` (depends on 04)
- **Commit:** `fix(campaigns): prevent boost spend double-counting and track per-currency totals`
- **Scope:** `adsController.ts`, `spendAggregation.ts`, `spendAggregation.test.ts`, `insightsSpendController.test.ts`.
- **Verification:** Controller-level test proves fallback reports `165` (vs `400` on unmodified `main`). Sandbox check against real Meta data remains open.

### PR 06 — `06-frontend-i18nfx-foundation.patch` (depends on 04)
- **Commit:** `feat(i18n-fx): add next-intl foundation, 30-locale selector, 155-currency controls, preferences, and en-US/en-GB catalogues`
- **Scope:** `next.config.ts`, `proxy.ts`, `layout.tsx`, `Header.tsx`, `Sidebar.tsx`, `Breadcrumbs.tsx`, `lib/i18nfx/*`, `components/{i18n,tools,finance,settings}/*`, `i18n/*`, `en-US.json`, `en-GB.json`, extraction/audit scripts.
- **Note:** UI master switch `NEXT_PUBLIC_FEATURE_I18N_FX_UI` defaults **OFF**; production builds force unreviewed Preview locales to `en-US`.

### PR 07 — `07-frontend-string-extraction.patch` (depends on 06)
- **Commit:** `feat(i18n): extract remaining dashboard and auth UI strings into en-US catalogue`
- **Scope:** All extracted frontend pages/components including merged `publish/page.tsx` (direct AI Scheduler) and `SplitAuthLayout.tsx` (Google only, Apple & Company SSO removed, RTL logical classes).
- **Verification:** `scan.mjs` reports `0` untranslated UI literals; `tsc` clean; ESLint `0` errors; `vitest` 405/405.

### PR 08 — `08-machine-draft-catalogues.patch` (depends on 06, 07)
- **Commit:** `feat(i18n): add 30-locale Preview catalogues, translation memory, glossary, and local translation-service tooling`
- **Scope:** `frontend/messages/*.json` (unreviewed Preview drafts only), `translation-service/*` (excluding `.venv`/model weights), `docs/i18n-fx/review-sheets/*`.
- **Warning:** **Do not enable in production.** Zero strings are native-reviewed. Keep Preview gated until native review and specialist review gates are signed.

### PR 09 — `09-docs.patch` (depends on 01–08)
- **Commit:** `docs(i18n-fx): add implementation report, quality audits, reviewer packages, screenshots, and PR patch sets`
- **Scope:** `docs/i18n-fx/*` including `IMPLEMENTATION_REPORT.md` (Sections 1–40), `review-queue/final-30-locales/*`, `quality/coverage-40.json`, `screenshots/pass38..40-*`, and `prs/*`.
- **Tip:** Consider excluding large binary screenshots if repository policy prefers external artifact storage before opening the GitHub PR.

---

## Sandbox validation checklist (before any production activation)

1. Apply migrations `93` (and `94` if approved) on an isolated sandbox Supabase instance; run `db_migrations/tests/`.
2. Set `I18N_FX_STORE=supabase` in sandbox and run preference/variant/FX/glossary persistence tests with two separate workspaces.
3. Verify `adsController` spend aggregation against real Meta sandbox boost data.
4. Exercise auth (Google OAuth, signup OTP, reset password), Stripe billing/trial, and direct AI Scheduler end-to-end in sandbox.
5. Complete native linguistic review (`docs/i18n-fx/review-queue/final-30-locales/*.csv`) and specialist review (Legal/Finance/Security/Compliance) for all 1,059 high-risk strings per grade C/D/UNGRADED locale.
6. Sign all mandatory release gates in Section 14 of `IMPLEMENTATION_REPORT.md` (including Hindi and Arabic gates, FX policy, model licences, privacy review, and SRE/HA plan).
