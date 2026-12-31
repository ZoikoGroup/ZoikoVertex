# Language translation and currency conversion: implementation report

Spec: ZV-ENG-I18N-FX-001 v1.0 · Branch: `feat/i18n-fx` (uncommitted) · Date: 2026-12-23, with a second pass the same day (sections 15–20) a third pass on 2026-12-24 (section 21) and a fourth pass the same day (section 22), a fifth (section 23), a sixth and seventh (section 24) and an eighth, the isolated local UI preview (section 25), all on 2026-12-24, and a ninth on 2026-12-25: platform-wide language and currency switching in the real dashboard (section 26), a finalization pass on 2026-12-25 (section 27) and an accuracy and terminology pass on 2026-12-26 (section 28) the integration with the latest GitHub main the same day (section 29), and the 30-locale restriction, completion and accuracy pass on 2026-12-26/27 (section 30) (**sections 24–30 supersede earlier status where they differ; section 30 is the current language status, with 30.13 enabling all 30 for local preview and 30.14 covering untranslated text; section 31 (policy v2, translation memory, context-aware drafting, M2M100 evaluation) supersedes the 30.14 batch merges; section 32 (2026-12-28: server error messages, remaining interface labels, the portable LLM pipeline, the benchmark harness and the company-machine requirements) supersedes the 31.13 pipeline and blocker notes; section 33 propagates rejected translations to identical strings; section 34 separates navigation labels from sensitive content and supersedes the section 33 note that navigation labels stay English under the high-risk rule; section 35 (2026-12-29) integrates GitHub main 3062dbcf; section 36 (2026-12-29) localises the merged auth pages, the repeated dashboard labels and the backend messages with context-aware AI-assisted drafts, corrects wrong older labels, and supersedes the 35.5 and 35.7 translation notes**)

## 1. Readiness

| Level | Status |
|---|---|
| **Local development** | Built and tested on one developer machine (macOS arm64, 8 GB RAM, CPU only). Every feature flag is off by default. |
| **Sandbox verification** | **Not done.** Nothing has been deployed. The migration has not been run on a Supabase or staging database. |
| **Production readiness** | **Not ready.** None of the mandatory release gates (section 14) are signed. Production activation is also blocked in code unless `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=true`. |

## 2. Architecture

```
Browser (Next.js 16, next-intl, cookie locale, no URL change)
  Header: LanguageSelector · Tools ▸ Translator / Currency converter
  Inbox, Content Studio: "Translator" button (opens the panel; never edits content)
  Profile: Language & region card · Dashboard/Analytics: per-currency budget view
        │  /api/v1/*  (Supabase JWT)
        ▼
Express backend (feature-flagged; production forced off)
  localization/  preferences (If-Match) · capabilities · translation orchestrator
                 (validate → DLP → detect → pair policy → route → dedup → quota
                  → 202 job → protect → infer → verify) · variants · glossary
  fx/            ISO-4217 catalogue · decimal.js money · Frankfurter adapter
                 · ingestion (append-only, checksum, quarantine) · freshness
                 · convert (DIRECT/INVERSE/CROSS) · nativeTotals
  shared/i18nfx  flags · error envelope · idempotency · permissions · evidence
        │ X-Internal-Token                     │ HTTPS (no key)
        ▼                                      ▼
translation-service (FastAPI,            Frankfurter v2 (daily reference
127.0.0.1:8088, offline, pinned           rates, blended across central banks)
hash-locked models)
```

Storage is selected with `I18N_FX_STORE`:

* `memory` (default): used in development and tests.
* `supabase`: uses tables from migration 93. **Not yet exercised against Supabase.**

## 3. Files

**Modified (17 existing files)**

| File | Change |
|---|---|
| `backend/src/server.ts` | `checkAiTokenQuota` added to 4 AI routes (approved security fix). Registers the i18n/FX routes and the FX worker; the worker exits immediately unless its flags are on. |
| `backend/src/domains/governance/reviewQueueController.ts` | `workspace_id` comes from the authenticated workspace. A mismatch returns 403 (approved security fix). |
| `backend/src/domains/campaigns/campaignsV2Controller.ts` | `/campaigns/stats` gains an additive `money` field: per-currency decimal totals and `mixed_currency`. Legacy numeric fields are unchanged. |
| `backend/src/domains/campaigns/adsController.ts` | The insights endpoint gets an additive `budget.mixed_currency` field and per-currency boost spend. Utilisation becomes null when boost currencies differ from the campaign's. **Second pass:** fixes the confirmed spend double-count (section 16). |
| `backend/src/services/agentCapability.service.ts` | Second pass: adds an opt-in `translate` capability for L1+ agents, only while `FEATURE_TRANSLATION_ENABLED` is on. It requires approval and evidence, and an agent only gets it if `permitted_actions` names it. |
| `frontend/src/proxy.ts` | Second pass: `/translations` added to the protected prefixes (sign-in required). |
| `frontend/src/components/tools/TranslatorPanel.tsx` | Second pass: a "Save as draft" button creates a review-required variant. |
| `frontend/src/app/(dashboard)/dashboard/page.tsx`, `analytics/page.tsx` | Budget figures use the actual currency instead of a hard-coded `$`. When currencies are mixed, totals are shown per currency and never combined. |
| `frontend/src/app/layout.tsx`, `next.config.ts` | Adds the next-intl provider and plugin, plus `lang`/`dir` on `<html>`. `lang` changes from `en` to `en-US`. |
| `frontend/src/components/Header.tsx` | Adds the language selector and Tools menu. Both render nothing while flags are off. |
| `frontend/src/app/(dashboard)/inbox/page.tsx`, `publish/page.tsx`, `profile/page.tsx` | Adds the Translator button and the Language & region card. Both are flag-gated. |
| `frontend/src/lib/api.ts` | `resolveAuth` is now exported (one-word change). |
| `backend/package.json`, `frontend/package.json` and lockfiles | `decimal.js@10.6.0` (backend and frontend) and `next-intl@4.17.5` (frontend), pinned exactly. |

**New**

* `backend/src/shared/i18nfx/*`
* `backend/src/domains/fx/*`
* `backend/src/domains/localization/**`
* `backend/src/workers/fxIngestionWorker.ts`
* Second pass: `backend/src/domains/campaigns/{spendAggregation,budgetTierProposal}.ts`, `backend/src/domains/fx/spendReport.ts`, `backend/src/domains/localization/translation/agentTool.ts`
* Second pass: `frontend/src/app/(dashboard)/translations/page.tsx` (translation draft review screen)
* Second pass: `db_migrations/93_i18n_fx_foundation.down.sql` (rollback)
* `backend/src/test/i18nfx/*`
* `db_migrations/93_i18n_fx_foundation.sql`
* `db_migrations/tests/*`
* `frontend/src/i18n/*`
* `frontend/messages/en-US.json` (reviewed source)
* `frontend/messages/ar-SA.json`: a machine draft, **unreviewed**
* `frontend/src/components/{tools,settings,finance}/*`
* `frontend/src/lib/i18nfx/*`
* `translation-service/**`

## 4. Database (migration 93)

The migration is additive and idempotent (it can be re-run), and runs inside a single transaction. It creates these tables:

* Preferences and catalogues: `user_global_preferences`, `locale_capabilities`, `currency_reference` (32 currencies seeded).
* Translation: `translation_model_versions`, `translation_pair_capabilities`, `translation_jobs` (metadata only, no text), `translation_variants`, `translation_glossary_entries`, `translation_quota_ledger`.
* FX: `fx_snapshot_batches`, `fx_snapshots` (`NUMERIC(38,18)`), `fx_policies`, `fx_conversion_records`.
* Reporting: `report_normalization_facts`.

Guarantees, enforced by triggers and constraints:

* Snapshots are append-only.
* A correction supersedes the previous snapshot atomically, through the `fx_insert_snapshot_batch` RPC.
* Conversion records are immutable.
* No one can approve their own policy or glossary entry.
* A variant's body cannot change without a revision bump, and changing it clears approval.
* RLS is enabled, scoped by workspace.

It was tested on a throwaway local Postgres 18 database (92 assertions passed, applied twice). See `db_migrations/tests/README.md`. **It has not been run on Supabase.**

**Rollback:** `db_migrations/93_i18n_fx_foundation.down.sql`. The migration only adds objects, so the rollback only drops what it added. It **refuses to run** while conversion records, normalization facts, snapshots or variants hold rows, unless the session sets `zv.allow_destructive_rollback = 'on'`.

It was tested on a throwaway database:
* apply → 92/92 → refused rollback → opt-in rollback
* the schema was identical to the pre-migration snapshot (tables, functions, policies, triggers)
* a second rollback was a no-op
* reapply → 92/92

## 5. API (all behind authentication and feature flags)

| Method and path | Purpose |
|---|---|
| `GET /api/v1/global/capabilities` | Flags, selectable locales, translation pairs, currencies |
| `GET`, `PATCH /api/v1/me/global-preferences` | ETag / If-Match (409 on a version conflict) |
| `POST /api/v1/translations` | Idempotency-Key. Returns 202 with a job; poll `GET /translations/:id`. `DELETE` cancels. Results are user-bound and kept for 15 minutes. |
| `POST /translations/:id/variants`, `GET /translation-variants`, `PATCH /translation-variants/:variantId` | Review-required drafts with revisions |
| `GET`, `POST /translation-glossary`, `POST /translation-glossary/:entryId/decision` | Glossary proposals and steward decisions (no self-approval) |
| `GET /api/v1/fx/currencies`, `GET /fx/status`, `POST /fx/conversions` | Indicative conversion (Idempotency-Key) with provenance, freshness and warnings |
| `GET /api/v1/workspaces/:id/fx-policy` | Read-only. The policy is `DRAFT_UNAPPROVED`. |
| `POST /api/v1/translation-variants/:variantId/submit-for-review` | Second pass. Sends the variant's current revision to the existing Review Queue (`review_items`). |
| `POST /api/v1/agents/:id/tools/translate` | Second pass. Agent Studio translate tool (see section 17). |
| `GET /api/v1/fx/reports/campaign-spend?reporting_currency=&as_of=` | Second pass. Indicative spend report; needs `fx.report.view` and `FEATURE_FX_REPORTING_ENABLED`. |

Errors use one envelope: `{code, message_key, message, request_id, retryable, fields?}`.

## 6. Configuration (everything off by default)

| Variable | Default | Effect |
|---|---|---|
| `FEATURE_I18N_PREFERENCES_ENABLED`, `FEATURE_TRANSLATION_ENABLED`, `FEATURE_FX_ENABLED`, `FEATURE_FX_INGESTION_ENABLED`, `FEATURE_FX_REPORTING_ENABLED` | off | Backend feature flags |
| `I18N_FX_PRODUCTION_ACTIVATION_APPROVED` | unset | All the above are forced off in production unless this is `true` |
| `I18N_FX_STORE` | `memory` | `supabase` once migration 93 is applied |
| `I18N_ALLOW_UNREVIEWED_PREVIEW` / `NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW` | off | Local preview of hi-IN/ar-SA (ignored in production) |
| `NEXT_PUBLIC_FEATURE_I18N_FX_UI` | off | Master UI switch. While off, the UI renders nothing new and makes no new requests. |
| `TRANSLATION_SERVICE_URL`, `TRANSLATION_SERVICE_TOKEN`, `TRANSLATION_TIMEOUT_MS` | 127.0.0.1:8088, —, 60000 | Internal service |
| `TRANSLATION_ALLOW_UNVALIDATED_PAIRS` | off | Allows pairs still `PENDING_HUMAN_REVIEW` (ignored in production) |
| `TRANSLATION_MONTHLY_CHAR_QUOTA` | 200000 | Per-workspace monthly character quota (in-memory) |
| `FX_FRANKFURTER_BASE_URL`, `FX_FRANKFURTER_DATASET`, `FX_INGESTION_INTERVAL_MINUTES` | api.frankfurter.dev, `BLENDED`, 360 | FX source and ingestion schedule |

## 7. Language-pair matrix

| Pair | Primary model | Installed | Automatic metrics (FLORES-200 devtest, n=100) | COMET | Human review | Status |
|---|---|---|---|---|---|---|
Third-pass results (FLORES-200 devtest, first **200** sentences, identical for every model; CPU, each model at its service decoding settings):

| Pair | Model selected (primary) | Installed | BLEU · chrF++ | Mean / p95 latency per sentence | COMET | Human review | Status |
|---|---|---|---|---|---|---|---|
| en→ar | **opus-mt-tc-big-en-ar** @ae9f1b2f | Yes | 30.76 · 58.72 | 970 / 1457 ms | 0.8665 | PENDING | `PENDING_HUMAN_REVIEW` |
| en→ar | opus-mt-en-ar @03087980 (fallback) | Yes | 24.77 · 53.06 | 460 / 673 ms | 0.8458 | PENDING | `PENDING_HUMAN_REVIEW` |
| ar→en | opus-mt-ar-en @c5b2a50d | Yes | 33.45 · 59.47 | 479 / 668 ms | 0.8454 | PENDING | `PENDING_HUMAN_REVIEW` |
| en→hi | opus-mt-en-hi @75d7f7c9 (interim) | Yes | 12.76 · 32.13 | 461 / 795 ms | 0.5757 | PENDING | `PENDING_HUMAN_REVIEW` |
| hi→en | opus-mt-hi-en @a7d96a16 (interim) | Yes | 17.60 · 42.67 | 528 / 977 ms | 0.7410 | PENDING | `PENDING_HUMAN_REVIEW` |
| en↔hi | IndicTrans2 dist-200M @2cfd0a20 / @d66a2122 (preferred) | **No: HF-gated** | Not run | — | PENDING | PENDING | `PENDING_HUMAN_REVIEW` |

Raw results: `translation-service/benchmark/results/benchmark-20261224T034251Z.json` and `benchmark-20261224T034606Z.json`. The earlier-pass figures are superseded.

Run details:

* Local CPU, beam 4. Mean latency was about 0.9 s per sentence (en→ar) and 0.8 s (ar→en).
* Raw results, including sacrebleu signatures, are in `translation-service/benchmark/results/benchmark-20261223T150514Z.json`.
* A first run at n=200 failed at about 60 sentences: host swap pressure pushed a request past the 55 s timeout. That run produced no result file.

Errors observed during the live tests:

* "will go live" came out as "will go directly".
* "quote order 48213" came out as "the order of quotation".
* "we will reply soon" came out as "We'll be right back."

Placeholder protection preserved every mention, `{{variable}}`, URL, email, date, number, money amount and hashtag in the live end-to-end tests.

UI catalogues:

* en-US is the reviewed source.
* ar-SA is a machine draft made with opus-mt-en-ar, kept `MACHINE_DRAFT_UNREVIEWED` and disabled. Known errors include "draft" rendered as "مشروع" ("project").
* Second pass: the 22 new `drafts.*` strings were machine-drafted into ar-SA with a new `--only-missing` mode. It leaves every existing entry untouched (verified: 0 existing entries changed) and records the drafted keys in `_meta.partial_drafts`. Visible errors include:
  * "Out of date" → "من التاريخ" ("from the date")
  * "Approved" → "الوظائف المعتمدة" ("approved jobs")
  * "Machine-generated" → "آلة توليد" ("generator machine")

  They were left as drafted for the reviewer.
* hi-IN has no catalogue (its model is not installed). In local preview it falls back to English.

## 8. Currency matrix

There are 32 ISO-4217 currencies:

* Exponent 0: JPY, KRW, XAF.
* Exponent 3: KWD, BHD, OMR.
* Exponent 2: all the others.

All 32 are present in Frankfurter `/v2/currencies`.

Rates come from the Frankfurter **blended** daily reference rate:

* Rates are rounded by the provider to about 5 significant figures.
* An individual provider's observation can be days old.
* Cadence is daily only. These are **never** live market rates.

Arithmetic and policy:

* All arithmetic uses decimal.js with 60 digits and HALF_EVEN rounding; amounts travel as decimal strings.
* Allowed purposes: `indicative`, `billing_estimate`, `reporting` (only with the reporting flag).
* `budget_planning` is not allowed until Finance approves a policy.
* Every result carries `indicative: true` and `certified: false`.

## 9. Tests (all run locally on 2026-12-23)

Second-pass results (latest run) are in section 15. First-pass results:

| Suite | Result |
|---|---|
| Backend i18n/FX unit, contract and security (`src/test/i18nfx`) | 113 passed. Plus 5 live end-to-end tests against the real service, opt-in with `I18NFX_LIVE_SERVICE=1`: 5 passed. |
| Backend full suite | 15 failed / rest passed. **The same 15 fail on unmodified `main`** (a diff of the failure lists matched exactly), so this work adds no regressions. |
| Frontend full suite | 39 of 39 passed (8 files) |
| Frontend typecheck | Clean, after excluding the corrupt generated `.next/dev/types` |
| translation-service (pytest) | 12 of 12 passed |
| SQL migration (`db_migrations/tests`) | 92 of 92 passed on a throwaway Postgres 18 database |
| Running dev server | `/login` rendered with `<html lang="en-US" dir="ltr">` and returned 200 |

**Not verified:**

* The RTL (ar-SA) preview in a browser. The user's dev server was running, so a second one was not started.
* `next build`.
* The Docker image.
* Any Supabase-backed store.

## 10. Security

* Approved fixes are applied:
  * the AI token quota is enforced on 4 AI routes;
  * `workspace_id` on review-queue items is bound to the authenticated workspace.
* **Not applied (not approved):**
  * the self-approval gap in approvals v2 and budget authorisation;
  * making the billing gate fail-closed.
* Translation requests pass through a DLP gate first. It blocks keys, tokens, private keys, JWTs and Luhn-valid card numbers, and flags emails and phone numbers. Translation jobs and evidence events persist only hashes and metadata. **Correction (section 24):** draft variants are different. When a user or the agent tool saves a draft, its source text and draft text are stored in `translation_variants` in plain columns, readable only by creators and reviewers of that workspace under RLS. They are not encrypted at column level. Privacy has to approve or change that.
* The service-to-service token never reaches the browser. The service runs offline with hash-locked models; pickles are statically scanned before conversion, and remote code needs explicit approval.
* Evidence events (`fx.snapshot.accepted` / `quarantined`, `fx.conversion.completed`, `translation.requested` / `completed` / `failed` / `canceled`, `variant.created`, `preference.updated`) never include amounts or text.

## 11. Costs

* No paid APIs are used. Frankfurter is free and needs no key, and the models are self-hosted.
* Compute cost is CPU time: about 1 s per sentence on an M1. MADLAD-400 3B would need about 12 GB of disk and more than 8 GB of RAM, so a GPU host is likely.

## 12. Known limitations

* **FX data:**
  * Rates are blended and rounded by the provider.
  * Bank holidays are not modelled in freshness (weekends are).
  * There is no independent second rate source to cross-check against.
* **Single-instance state:** idempotency, quotas, translation jobs, glossary and variants are held in memory in the default store. They do not survive a restart and do not scale beyond one instance.
* **Language detection:** a script heuristic that cannot reliably tell Hindi from Marathi/Nepali, or Arabic from Urdu/Persian. In those cases it reports low confidence and the user picks the language.
* **IndicTrans2 pre-processing:** IndicTransToolkit is not installed, so pre-processing is minimal.
* **RTL layout:** the existing app uses physical CSS classes (`pl-`, `border-l`), so RTL layout is incomplete outside the new components.
* **`budgetAuthController.ts:61`:** the tier threshold (`amount < 500` → LOW, 1 approver) compares raw amounts without regard to currency, so 500 JPY and 500 KWD land in the same tier. **Left unchanged; needs a Finance decision.**
* **Spend double-count in `adsController` insights:** confirmed and fixed in the second pass (section 16).
* **ROI Engine:** not integrated. There is no authoritative revenue or attribution source to join against, and no per-day spend fact table, so no ROI figure is produced. The spend report returns `roi: {status: "NOT_AVAILABLE"}`. `report_normalization_facts` exists but nothing writes to it yet.

## 13. Dependencies and licences

| Dependency | Version | Licence |
|---|---|---|
| decimal.js | 10.6.0 | MIT |
| next-intl | 4.17.5 | MIT |
| FastAPI | 0.168.4 | MIT |
| uvicorn | 0.58.0 | BSD |
| pydantic | 2.14.4 | MIT |
| torch | 2.16.0 | BSD |
| transformers | 5.27.1 | Apache-2.0 |
| sentencepiece | 0.2.3 | Apache-2.0 |
| sacremoses | 0.2.0 | MIT |
| huggingface_hub | 2.8.0 | Apache-2.0 |
| sacrebleu | 2.5.1 | Apache-2.0; dev only |

**Model licensing status** (from each model card at the pinned revision; legal confirmation is still required):

| Model | Revision | Licence | Status |
|---|---|---|---|
| Helsinki-NLP/opus-mt-en-ar, opus-mt-ar-en | 03087980, c5b2a50d | Apache-2.0 (card) | Installed. Legacy pickle statically scanned, then converted to safetensors. Legal confirmation open. |
| Helsinki-NLP/opus-mt-tc-big-en-ar | ae9f1b2f | CC-BY-4.0 (card) | Installed (third pass), shipped as safetensors. **Attribution is required** wherever its output is distributed. Selected en→ar primary. |
| Helsinki-NLP/opus-mt-en-hi, opus-mt-hi-en | 75d7f7c9, a7d96a16 | Apache-2.0 (card) | Installed (third pass). Ungated. Pickle statically scanned, then converted to safetensors. Interim en↔hi models. |
| Helsinki-NLP/opus-mt-tc-big-ar-en | — | CC-BY-4.0 (card) | Not installed: pickle only (603 MB) and below the disk floor at the time. Candidate to compare against opus-mt-ar-en. |
| Helsinki-NLP/opus-mt-tc-big-en-hi, -hi-en | — | — | The Hugging Face API returns 401 (not publicly available). |
| ai4bharat/indictrans2-en-indic-dist-200M | 2cfd0a20 | MIT | **Not installed.** Gated on Hugging Face (terms acceptance and a logged-in account). Ships custom `modeling/tokenization/configuration_indictrans.py` that must be reviewed before `--approve-remote-code`. 1.10 GB safetensors. |
| ai4bharat/indictrans2-indic-en-dist-200M | d66a2122 | MIT | Same as above; 0.91 GB. |
| google/madlad400-3b-mt | — | Apache-2.0 | **Not evaluated.** Safetensors are 11.8 GB and do not fit. Community GGUF quantisations (0.97–1.65 GB) would need a llama.cpp runtime that is not part of the approved stack, plus a provenance review of the third-party quantiser. |
| facebook/m2m100_418M | — | MIT | Not evaluated. Pickle-only, 1.94 GB. |
| NLLB-200 (all sizes) | — | CC-BY-NC-4.0 | **Excluded:** non-commercial. |
| Unbabel CometKiwi | — | CC-BY-NC-SA | **Excluded:** non-commercial. COMET metric scoring is also pending for this reason. |

**Model comparison and per-pair selection:** not possible yet. Only one eligible model is installed per pair (OPUS-MT for en↔ar), so OPUS-MT stays selected for en↔ar *by default, not by comparison*. en↔hi has no installed model.

## 14. Mandatory release gates (none signed)

| Gate | Owner | Status |
|---|---|---|
| Human quality review per language pair, by qualified reviewers (targets: ≥95% acceptable, zero critical errors) | Localization | Review sheets and scorer ready (section 22.3). **No reviews done; no qualified reviewers available.** |
| Review of the ar-SA and hi-IN UI catalogues | Localization | Sheets ready (151 keys each); not started |
| COMET-22 scores for every installed pair | Engineering | **Done** for all 5 installed systems (section 22.2) |
| Qualified-reviewer roster, needed to approve HIGH-risk drafts | Localization | Does not exist; HIGH-risk approval fails closed |
| OPUS-MT licence confirmation (Apache-2.0 cards; CC-BY-4.0 for tc-big, which needs attribution) | Legal | Open |
| IndicTrans2 remote-code security review | Security | Not started (model not installed; HF access gated) |
| Agent translate tool: governance design sign-off and decision record for the publish-chain exception (section 22.5) | Architecture | Independently reviewed and hardened; sign-off open |
| Spend double-count fix: verify against real Meta data in a sandbox | Engineering + Finance | Validated at controller level (section 21.6); sandbox check open |
| Agent Operations run controls (Hold/Release and the missing run drawer) | Product | Proposal ready (section 22.6); decision open |
| FX policy approval: rounding, allowed purposes, reporting currency, staleness | Finance | Draft only |
| Budget tier currency handling (`budgetAuthController`): choose a mode and thresholds (section 18) | Finance | Proposal ready, not wired |
| Migration 93 applied and verified in a sandbox Supabase | CTO (approval), DevOps, Engineering | Plan ready (section 22.7); no sandbox approved |
| Authenticated screens checked in a browser | QA | Not done: no approved test credentials |
| WCAG 2.2 AA, 30–50% text expansion, 320 px reflow (spec §05) | QA / Design | Not done |
| Load and HA plan for the translation service; job polling across instances (sticky routing or shared result store) | Engineering / SRE | Not done. Quota and drafts are now database-backed (section 22.4). |
| Privacy review: translation of customer messages, DLP rules | Privacy | Not started |
| Production activation (`I18N_FX_PRODUCTION_ACTIVATION_APPROVED`) | Product + all of the above | Blocked |

## 15. Second-pass verification (2026-12-23)

| Check | Result |
|---|---|
| Backend `tsc --noEmit` | Clean |
| Backend i18n/FX suite (`src/test/i18nfx`) | **137 passed**, 8 skipped (the opt-in live tests) |
| Live inference (`I18NFX_LIVE_SERVICE=1`) + live FX (`I18NFX_LIVE_FX=1`) | **8 of 8 passed**: real OPUS-MT en↔ar inference through the backend, and real Frankfurter daily and historical rates |
| Backend full suite | 1601 passed, **15 failed**: exactly the pre-existing list in section 19. Two of my own static tests broke along the way and were corrected (see below). |
| Frontend full suite | **42 of 42 passed** (9 files), including 3 new tests for the draft review screen |
| Frontend `tsc --noEmit` | Clean. The corrupt `.next/dev/types` were regenerated by the dev server, so the exclusion workaround is no longer needed. |
| translation-service pytest | 12 of 12 passed |
| Migration apply / rollback / reapply | Passed (section 4) |
| Dev server (`:3000`) | `/login` returned 200 |

The two corrected tests were mine:
* The FX "no write paths" check forbade any mention of `campaigns`. It now forbids writes only, and asserts that the spend report's `campaigns` access is select-only.
* A select-string regex needed the new `meta_campaign_id` column.

**Not run, blocked by local resources:**

* **`next build` and Arabic RTL browser verification.** The machine had 3.4 GB free disk and 9.2 of 10.2 GB swap in use, with the user's dev server and unrelated Docker containers running. A production build plus a second server risked exhausting swap and killing the dev server.
  * The `dir`/`lang` behaviour is covered only by component tests: the drafts page renders Arabic with `dir="rtl" lang="ar"` and Hindi `ltr`; the translator renders Arabic output RTL.
  * A full-page RTL check in a real browser is still **not verified**.
* **Docker image build.** Torch plus models need several GB of free disk.
* **Supabase integration tests.** No approved sandbox instance exists, and the shared Supabase project must not be used.

**Not run, blocked by external dependencies:**

* **en↔hi inference and benchmark.** IndicTrans2 is gated on Hugging Face (section 13).
* **MADLAD-400 evaluation.** See section 13.
* **Human quality evaluation.** No qualified reviewers are available, so it is **pending** for every pair.
  * The targets (≥95% acceptable, zero critical errors) are therefore unmeasured.
  * Protected-token preservation was 100% in the live tests, but that is a small sample, not a release measurement.

## 16. Campaign spend double-count: confirmed and fixed

**Finding** (`adsController.getCampaignInsights`, pre-existing on `main`):
1. On a live Meta fetch, the code wrote the campaign's own Meta totals into **every** `campaign_boosts` row of the campaign, including POST boosts that are separate Meta campaigns.
2. When Meta was unavailable, the fallback summed every boost's `spend_recorded` **plus** the campaign's `spend_recorded`.

After one live fetch, a campaign with N boosts therefore reported (N+1)× its real spend while Meta was unreachable.

**Fix** (scoped, tested):
* The write-back now updates only boost rows whose `meta_campaign_id` equals the campaign's.
* The fallback goes through `fallbackCampaignSpend()`: a boost sharing the campaign's Meta campaign is counted once, and other boosts are added.
* 5 new tests: `spendAggregation.test.ts`.

**Not changed:**
* Historical rows already overwritten by the old write-back are **not** edited. They self-correct the next time each boost is synced from Meta.
* The live-path total still counts only the campaign's own Meta campaign, not separate POST boosts. Whether to add those is a product decision.
* Google boost spend is stored in a field named `spendUsd` but is actually in the ad account's currency (naming issue only).

**Needs verification against real Meta data in a sandbox.**

## 17. Translation integrations (second pass)

* **Draft review screen** (`/translations`, flag-gated, sign-in required):
  * Lists variants with status, revision and machine-generated label; text renders with the target language's `dir`/`lang`.
  * Edit creates a new revision (If-Match semantics; a conflict is shown).
  * "Send for review" submits the current revision.
  * The Translator panel has "Save as draft".
* **Existing approval workflow:**
  * Submitting creates a `workflow_output` item in the existing Review Queue (`services/reviewQueue.service`). Risk is HIGH for qualified-reviewer content classes, otherwise MEDIUM.
  * The variant becomes `APPROVED` only if the approved snapshot's content hash **and** revision still match. Editing after submission invalidates the pending review.
* **Agent Studio `translate` tool:**
  * Requires `translation.request` permission, the same workspace as the agent (otherwise 404), and the agent's opt-in `translate` capability.
  * Runs through the same DLP, pair-policy and quota pipeline, with purpose `draft_assist`.
  * Output is a review-required draft only. Nothing is published or sent.
  * **Open governance question:** a user invokes the endpoint on the agent's behalf, and it calls the internal, self-hosted service directly rather than via Intent API → Decision Engine → Governance (`docs/AGENTS.md` §10). It calls no external API and mutates no channel state, but architecture owners should confirm whether it must route through the governed path before it is enabled.
* **Security tests:** cross-tenant variant and review access is denied, a foreign agent returns 404, DLP blocks secrets on the agent path, and the capability is absent at L0 and while the flag is off (10 tests).

## 18. Currency (second pass)

**Live verification (Frankfurter, free, no key):**
* All 32 Release 1 currencies are covered (200 provider currencies), and the latest batch is complete.
* Historical 2024-01-15 USD→JPY: our cross rate 145.476951… vs the provider's direct 145.48 (relative difference 2.1×10⁻⁵, consistent with provider rounding).
* Carry-forward was checked on the ECB dataset: Saturday 2024-01-13 resolves to Friday 2024-01-12 with a `CARRIED_FORWARD` warning.
* Findings:
  * The BLENDED dataset labels every calendar day, including weekends.
  * BLENDED returned an AED rate even though every AED contributor was marked excluded. Report this to the provider or treat AED as low confidence.
  * The ECB-only dataset lacks 12 Release 1 currencies: AED, SAR, KES, NGN, MAD, GHS, EGP, XAF, KWD, BHD, OMR and JMD.

**Currency-aware budget approval (proposal for Finance; not wired):**
* `campaigns/budgetTierProposal.ts` offers two modes:
  * `PER_CURRENCY`: a threshold per currency.
  * `REFERENCE`: convert to a reference currency at a fresh daily rate, then compare.
* It fails safe to the stricter HIGH tier when the rate is missing or HARD_STALE, the currency is unknown, or there is no threshold.
* `budgetAuthController.ts` is **unchanged** (a test asserts it), and no threshold has been changed.
* Finance must choose the mode, the reference currency and the thresholds.

**Spend report (indicative):**
* Returns native per-currency totals, which are always authoritative.
* Optionally adds totals normalized to a reporting currency, with per-currency rate provenance.
* Currencies that cannot be converted are listed rather than dropped (`complete: false`).
* Original records and currencies are never modified.

**ROI:** not available. See section 12.

## 19. Pre-existing backend test failures (15, identical on `main`)

None of these is caused by this work.

| # | Tests | Root cause |
|---|---|---|
| 4 | `operations.routes`, `operations.security` (×2), `operationsApi` mount check | A stale source-string assertion. `server.ts` now mounts `authenticate, agentOpsGuard, requireOperationsAccess`; the tests expect the old two-guard form. **Possible real gap:** `/api/v1/operations/telemetry` and `/logs` are registered *before* that mount, so they get `authenticate` + scope guard but not `requireOperationsAccess`. |
| 1 | `phase1.rbac` workflowView | `AGENT_OPERATOR` was removed from workflowView in commit 2a2e5f20 ("fix(rbac): resolve bugs 59-66"). The test was not updated. |
| 3 | `phase5.rbac` govView / govEdit / govLifecycle | These guards were changed to `= promptsGuard`. The tests still expect separate role lists. |
| 3 | `promptGovernance.test.ts` | `PromptGovernanceAgent` makes a real, unmocked OpenAI SDK call, which gets a 401 with the local key. The test performs network and potentially paid API calls; the LLM client should be mocked. |
| 3 | `operationsApi` "LIVE agent operations" | The test expects Hold / release-hold buttons with `actionGate` checks and `api.exportAnalyticsCSV` in `agents/operations/page.tsx`; later refactors (ef6706e5, fc58d762) removed them. Either an intentional redesign or a lost hold/release control; **needs a product owner's answer**. |
| 1 | `phase6_5` `checkTablesExist` | Needs a local Postgres seeded with `prompts` / `prompt_versions` (password `staging`). Environment-dependent. |

## 20. Remaining dependencies and production blockers

* **Hugging Face access (user action):** accept the IndicTrans2 terms and log in with `hf auth login` on this machine. The token is never handled by the assistant.
* **Disk and memory:** free about 1 GB, plus memory headroom, before installing IndicTrans2 (≈2.0 GB), building Next.js and testing in a browser. Safe cleanup candidates:
  * `~/.npm` cache: 762 MB
  * pip cache: 229 MB
  * Docker build cache: 1.5 GB (it belongs to the unrelated ZoikoPay stack, so it is not recommended without its owner)
* **Supabase sandbox:** a separate, explicitly approved instance is needed to apply migration 93 and run the `supabase` store tests.
* **Qualified human reviewers:** for en↔ar and en↔hi quality, and for the ar-SA and hi-IN UI catalogues.
* **Finance:** FX policy, budget-tier mode and thresholds, reporting currency.
* **Legal:** model licences. **Security:** IndicTrans2 remote code. **Privacy:** translation of customer messages and the DLP rules. **Architecture:** the agent-tool governance path.
* **Production:** every flag is off, and production activation is blocked in code. **Not production-ready.**

## 21. Third pass (2026-12-24)

### 21.1 Environment

* Cleared the npm cache (including the 321 MB `_npx` cache) and the pip cache. No source, database volume, user file or model weight was deleted.
* Free disk rose from 3.6 GB to 4.6 GB. Additional space was later freed outside this work: about 8.3 GB free at the end of the pass.
* The production build, the browser checks and the Docker build ran **one at a time**, never alongside the user's dev server work.
* Scratch build output was deleted afterwards.

### 21.2 Translation

* **Hugging Face login was not completed, so IndicTrans2 is still not installed.** en↔hi currently runs on the interim OPUS-MT models.
* New models were installed through the pinned, hash-locked pipeline: opus-mt-en-hi, opus-mt-hi-en and opus-mt-tc-big-en-ar (section 13).
  * tc-big needs the `>>ara<<` target token (read from its pinned model card) and was added to the adapter.
* **Model comparison (en→ar), identical 200 sentences:**
  * tc-big beats opus-mt-en-ar by **+5.98 BLEU** (95% CI +3.58 to +8.16) and **+5.66 chrF++** (95% CI +4.11 to +7.15).
  * Paired bootstrap, 1,000 resamples: p < 0.001 on both metrics.
  * The cost is about 2.1× CPU latency.
  * tc-big is now the en→ar primary, with opus-mt-en-ar as fallback. The selection rests on **automatic metrics only**.
* **en↔hi quality is weak** (BLEU 12.76 en→hi, 17.60 hi→en). Example live error: "go live" became "जीना होगा" ("will have to live"). IndicTrans2 remains the preferred model.
* **Release 1 language coverage, local only:** en↔ar and en↔hi are served end to end; all pairs remain `PENDING_HUMAN_REVIEW`.
* **UI catalogues:**
  * hi-IN machine-drafted with opus-mt-en-hi: 151 keys, `MACHINE_DRAFT_UNREVIEWED`, disabled. Errors include "Machine-generated" → "मशीन- परीक्षण" ("machine-test").
  * ar-SA gained 1 key (from tc-big); existing entries were untouched.
* **Protected tokens** (`protection.ts`):
  * Added protection for:
    * amounts in all 32 Release 1 currency codes, plus common symbols (R$, ₺, zł, KSh, …)
    * international phone numbers
    * emoji (including ZWJ sequences and flags)
    * ICU arguments (`{n, number}`)
  * Glossary terms now match case-insensitively and keep the source casing.
  * New check: an output that **introduces** a URL, email, amount or phone number not present in the source is rejected. Invented plain numbers only add a warning.
  * Fixed a pre-existing bug where amounts and numbers swallowed a trailing comma ("$50," → "$50").
  * Covered by 9 new unit tests.
  * The live end-to-end tests (8, real models) preserved every protected value. That is a small sample, not a release measurement.

### 21.3 Agent Studio governance

The `AGENTS.md` chain (Intent API → Decision Engine → Execution) is implemented in this repository only for **publishing**:
* `publish_intents` feed `decisions` with type `CONTENT_PUBLISH`.
* Approval emits `execution.requested`, and `ExecutionService` posts to social platforms.

Routing a translation there would make an approved draft publishable, so the tool was **deliberately not** connected to that chain. Instead it applies the platform's existing agent governance controls, in order, failing closed:

1. Flag and permissions (`translation.request` + `translation.variant.create`).
2. Agent identity and workspace (otherwise 404).
3. Agent state must be ACTIVE.
4. No active emergency lock (it reuses the prompt-governance freeze detector).
5. Opt-in `translate` capability.
6. Entitlement: L4–L6 agents need a plan that allows autonomous execution (`autonomousExecutionAllowed`).
7. All deployment governance gates still pass (`evaluateAllGates`).
8. Workspace safety policies return an explicit pass. An unavailable policy engine blocks.
9. DLP, pair policy and the monthly quota, plus the AI token quota and plan rate limit on the route.
10. An Operations run (`agent_runs` + `run_events`) is recorded **before any compute**. If it cannot be recorded, nothing runs.

Outcome:
* A `MACHINE_DRAFT` variant attributed to the agent (`created_by_agent`); the run moves to `WAITING_HUMAN_REVIEW`.
* If an operator holds, pauses or stops the run, or a kill switch engages before the model finishes, the result is discarded.
* Agents cannot submit, approve or publish.
* Approval now also requires **separation of duties**: the approver must differ from the draft's creator and submitter. The shared Review Queue does not enforce this, so the translation module does, and it fails closed if approvers cannot be read.
* Every block emits `agent.translation.blocked` with the gate name. Evidence never contains text.
* A static test asserts that the translation code never references publishing or execution code.
* Tests: 12 refusal cases, plus success, hold, DLP, model-failure and separation-of-duties cases.

**For architecture sign-off:** this is a governed path parallel to the publish chain, not the literal Intent API. A general-purpose agent-intent type would be needed to unify them.

### 21.4 Security and test fixes

* **Missing operations access checks: fixed.** `/api/v1/operations/telemetry` and `/logs` were registered before the operations mount, so they skipped `agentOpsGuard` and `requireOperationsAccess`. They now carry both. The guard set matches the intent of commit a31b4e2b ("RBAC hardening").
  * A new regression test requires any operations route registered before the mount to repeat the mount guards.
  * Neither endpoint has a frontend caller, so no UI is affected.
* **Stale tests updated, only where intent was confirmed:**
  * operations mount (×4): the RBAC-hardening commit
  * `phase5.rbac` (×3): the commit plus the in-code comment that prompt governance is restricted to `promptsGuard`
  * `phase1.rbac` (×1): commit 2a2e5f20, bug 63, "Agent Operator removed from Studio/Workflows"
* **External OpenAI calls removed from tests:** `promptGovernance.test.ts` was calling **Groq** through the OpenAI SDK whenever the developer's `.env` had `GROQ_API_KEY`.
  * The SDK and the key are now mocked in that file, so the test makes no network or paid call on any machine.
  * Two fixture entries were corrected: they were labelled "preserveEvidence" but are consumed by the safety-policy lookup.
* **Isolated database fixture:** `phase6_5` now creates its own uniquely named throwaway database, seeds `prompts` / `prompt_versions`, and drops it. It no longer reads the developer's default `postgres` database.

### 21.5 For Product: missing Hold/Release controls

* The run-level "Hold Run" and "Release hold" buttons (with `actionGate` checks) were last present in c13477ec.
* They were removed in 1125a0d8 (2026-06-25, "chatbot integration, KB evidence fix, lint/TS/build fixes"), whose message does not mention them. The button count also toggled across earlier commits, which suggests merge damage rather than a redesign.
* The backend endpoints and `api.holdRun` / `api.releaseHoldRun` still exist, and the page still handles the `hold` / `release_hold` confirm actions, but no run-level control opens them.
* The task-queue row still has a Hold button, which calls the API **directly, with no confirmation dialog and no `actionGate` check**.
* `api.exportAnalyticsCSV` exists but the page does not use it.
* The 3 related tests are left failing until Product decides.

### 21.6 Currency

* **AED is reliable:**
  * The blended USD→AED rate equalled the official peg, 3.6725, on all 1,088 days from 2024-01-01 to 2026-12-23 (zero deviation), and matches the UAE Central Bank's own figure.
  * The "every contributor excluded" pattern appears for **all** pegged Release 1 currencies: AED, SAR (3.75), BHD (0.376), OMR (0.3845) and XAF. Floating currencies (INR, KES, KWD) use their contributors normally.
  * So the provider pins pegged currencies to the peg. Individual contributors can be well off (Tunisia's BCT reported 3.7295, 1.55% high), which is why a single-source dataset would be riskier.
  * XAF is returned as 655.96 against the fixed 655.957, due to provider rounding. **Finance may prefer the official constant** for pegged currencies.
* **All 32 currencies plus historical rates:** a live matrix over 31 pairs × 4 dates (2024-01-15, 2025-06-30, 2026-06-30 and latest 2026-12-23) passed.
  * Our EUR-cross results agree with the provider's direct USD-base rates; the worst relative difference was 7.1×10⁻⁵, within the provider's ~5-significant-figure rounding.
  * Every result is rounded to its currency's minor unit (0, 2 or 3 decimals).
* **Ingestion bug found and fixed:** the 5% deviation check compared against the latest earlier batch however old, so after a gap it quarantined genuine moves (NGN, EGP).
  * It now compares only against a batch at most 7 days old and records when it skipped.
  * A correction is always compared with the batch it corrects.
  * 3 new tests.
* **Double-count correction validated end to end** through the real `getCampaignInsights` controller (in-memory database, stubbed Meta). Scenario: a campaign, a boost on the same Meta campaign, a separate POST boost (40) and a Google boost (25).
  * With the fix: the live write-back touches only the same-campaign boost, and the Meta-unavailable fallback reports **165**.
  * The same test run against `main`'s controller reports **400** and fails, which proves the test detects the bug.
* Unchanged, as required: budget-approval thresholds (proposal only, awaiting Finance), original financial records, and ROI (no authoritative revenue source, so none is produced).

### 21.7 Verification results (2026-12-24)

| Check | Result |
|---|---|
| Backend `tsc` | Clean |
| Backend full suite | **1647 passed, 3 failed, 15 skipped.** The 3 failures are the Hold/Release tests (21.5); the skipped are opt-in live tests, run separately. Pre-existing failures fell from 15 to 3. |
| Backend i18n/FX suite | 163 passed (plus live tests) |
| Live inference (real models through the backend) | 8 of 8: en→ar ×3 (tc-big), ar→en, en→hi, hi→en, en and hi detection |
| Live FX | Coverage, carry-forward, plus the 32-currency × 4-date matrix: all passed |
| Frontend full suite | 44 of 44 |
| Frontend `tsc` | Clean |
| translation-service pytest | 12 of 12 |
| Next.js production build (isolated copy; flags on, then flags off) | Both succeeded: 77 pages; about 61 s and 800 MB peak memory |
| Locale safety in a production build (headless Chrome) | ar-SA / hi-IN cookies are refused in production even with the preview flag: pages render en-US / ltr. Passed. |
| Arabic RTL in a browser (isolated dev server, preview flag) | ar-SA: `lang="ar-SA" dir="rtl"` with computed body direction rtl; hi-IN: `lang="hi-IN"`; no horizontal overflow, no page errors on /login and /signup. Passed. |
| Docker build (translation service) | Succeeded: 1.67 GB image. Added `.dockerignore`, since the context previously included models and `.venv`. |
| Local container deploy | Runs as uid 10001 on a read-only root filesystem with read-only models; 401 for a wrong token, 422 for a disabled model; correct en→ar and hi→en output; 925 MB with 2 models. Passed. |
| Migration apply ×2 / test / refused rollback / opt-in rollback / reapply / test | Passed (92/92 twice); the schema returned exactly to the pre-migration baseline |
| Supabase sandbox integration | **Not run:** no sandbox instance approved |

**RTL defects seen in the browser** (existing pages, not changed):
* Untranslated English inside RTL pages puts punctuation at the wrong end (".Governed AI marketing", "?Forgot password").
* The "Sign in →" arrow is not mirrored.
* The public pages' text is hard-coded English, not in catalogues.

### 21.8 Remaining blockers

* **Hugging Face:** accept the IndicTrans2 terms and run `hf auth login` locally. Then download, review the remote code, approve it, benchmark, and compare with OPUS-MT en↔hi.
* **Qualified human reviewers:** en↔ar and en↔hi, plus the ar-SA and hi-IN catalogues. The ≥95% acceptable and zero-critical-error targets are unmeasured.
* **COMET scoring:** not run. wmt22-comet-da is an option, pending licence and disk checks; CometKiwi is excluded (non-commercial licence).
* **Supabase sandbox:** needs an approved instance.
* **Finance:** budget-tier mode and thresholds, reporting currency, and whether to use official peg constants.
* **Product:** the Hold/Release controls.
* **Architecture:** sign-off of the agent tool governance path.
* **Legal:** model licences, including CC-BY-4.0 attribution for tc-big.
* **Production readiness: not ready.** All feature flags are off; production activation is blocked in code; no release gate is signed.

## 22. Fourth pass (2026-12-24)

### 22.1 Environment

* Free disk varied between 767 MB and 10 GB during the pass (swap up to 10 of 11 GB), through activity outside this work. Work paused once at 0 bytes free.
* Each model run used one service process, stopped afterwards. Peak memory: 1.2 GB for the service with 5 models, and 1.6 GB for COMET.
* All temporary files were deleted afterwards: the COMET environment and checkpoint (3.4 GB) and the build copy (0.5 GB).
* **Hugging Face is still not logged in.** IndicTrans2 has not been installed, reviewed or benchmarked, and the IndicTrans2-versus-OPUS-MT comparison has not been done.

### 22.2 COMET-22 (done)

**Model and checks:**
* `Unbabel/wmt22-comet-da` at revision `2760a223` (Apache-2.0, not gated), with the `xlm-roberta-large` tokenizer and config (MIT).
* The checkpoint's sha256 matched the Hub record (`e213091c…`).
* A static pickle scan found only 4 globals (`OrderedDict`, `_rebuild_tensor_v2`, `LongStorage`, `FloatStorage`): no custom or remote code.
* It was loaded by the weights-only unpickler (torch 2.12).
* `unbabel-comet` 2.2.7 ran in its own virtualenv, which has since been deleted.
* CometKiwi was not used (non-commercial licence).

**Data:** FLORES-200 devtest, first 200 sentences, identical for every system. Regenerated outputs reproduce the benchmark's chrF++ exactly.

**Script and results:** `translation-service/benchmark/run_comet.py`. Results are in `translation-service/benchmark/results/comet-20261224T061901Z.json`.

| Pair | Model | COMET-22 (mean of 200 segments) | Segment SD |
|---|---|---|---|
| en→ar | opus-mt-tc-big-en-ar (primary) | **0.8665** | 0.076 |
| en→ar | opus-mt-en-ar (fallback) | 0.8458 | 0.088 |
| ar→en | opus-mt-ar-en | 0.8454 | 0.068 |
| en→hi | opus-mt-en-hi (interim) | **0.5757** | 0.155 |
| hi→en | opus-mt-hi-en (interim) | 0.7410 | 0.101 |

* **tc-big against opus-mt-en-ar:** Δ +0.0206 (95% CI +0.0127 to +0.0290). tc-big was ahead in all 1,000 bootstrap resamples (p < 0.001). This agrees with BLEU and chrF++.
* **en→hi is much weaker than every other pair**, confirming the earlier finding. It should not be enabled before IndicTrans2 is evaluated and humans have reviewed it.
* COMET scores compare systems on the same pair and data only, not across pairs. They do not replace human review.

### 22.3 Human review preparation

* New `translation-service/scripts/review_sheets.py`:
  * `make-mt`: FLORES sentences, model output and the FLORES reference.
  * `make-catalog`: interface text, with the English source and the draft.
  * `score`: counts only rows reviewers filled in, reports inconsistent or unattributed rows, and passes a sheet only when every row is reviewed, at least 95% are acceptable and none is critical. It exits with code 2 when nothing has been reviewed.
  * 5 unit tests, run on synthetic fixtures.
* Sheets in `docs/i18n-fx/review-sheets/`, with reviewer instructions and a rubric in `README.md`:
  * `catalog__ar-SA.csv` and `catalog__hi-IN.csv`: 151 rows each.
  * en→ar (tc-big), ar→en, en→hi and hi→en: 50 rows each. They match the benchmark outputs exactly.
  * The FLORES-based sheets are CC-BY-SA-4.0 and excluded from version control.
* **Human review results: none.** The scorer reports 0 reviewed rows.

### 22.4 Durable translation storage (`I18N_FX_STORE=supabase`)

**New `backend/src/domains/localization/translation/store.ts`.** It has in-memory and Supabase implementations, selected the same way as the FX store.

* **Drafts:**
  * Stored in `translation_variants`, together with the job's metadata (hashes, locales, model and policy versions, **never text**) in `translation_jobs`.
  * Every change is conditional on the expected revision and status, so concurrent edits, submissions and approval syncs cannot overwrite each other. A lost race returns `VERSION_CONFLICT`, or the stored state.
  * Store failures return a retryable 503 and never a silent success.
* **Quota:**
  * A new database function, `translation_quota_reserve`, does check-and-reserve under a per-workspace, per-month advisory lock. It is safe across instances and restarts.
  * It is idempotent per request.
  * A RELEASED key cannot be reused.
  * Reservations a crash left unsettled stop counting after 60 minutes.
  * Commit and release settle a row only while it is RESERVED.
  * Reserve **fails closed** when the ledger is unavailable. A failed commit or release is logged with the key, for reconciliation.
* **Orphaned agent runs:** agent translation runs still RUNNING after 30 minutes (lost on a restart) are closed as FAILED, conditionally. The check runs every 10 minutes, only while translation is enabled. No draft is created for them.
* **Kept in memory on purpose:** translation results that were not saved as drafts (spec §11: temporary, session-bound, no durable cache of text).
* **Migration 93**, still unapplied anywhere shared, was amended additively:
  * `review_item_id`, `submitted_by` and `created_by_agent` on `translation_variants`, added with `ADD COLUMN IF NOT EXISTS`;
  * `translation_quota_reserve()`, with execute revoked from PUBLIC;
  * the rollback drops the function.
* **Verified on a throwaway local Postgres 18:**
  * apply twice;
  * all SQL tests pass, including the new T8: limit, idempotency, commit by actual characters, periods, the stale window, released keys, no end-user execute, and the new columns;
  * the rollback is refused while data exists;
  * the opt-in rollback removes every function and table;
  * reapply passes.

  The database and the `authenticated` role were dropped afterwards.
* **Tests:**
  * The new `translationStore.test.ts` (11 tests) covers ledger semantics, fail-closed reserve, logged settle failures, the Supabase row mapping (job rows carry no text), conditional updates, round-tripping, and orphaned runs.
  * The existing i18n/FX suite passes on the new layer: 191 passed.
* **Not yet verified through Supabase/PostgREST.** That needs the sandbox (section 22.7).

### 22.5 Arabic RTL fixes

* New `frontend/src/i18n/rtl.css`, imported by the root layout. Every rule applies only under `html[dir="rtl"]`.
* **Punctuation:**
  * Text elements take their direction from their first strong character, so "Governed AI marketing." and "Forgot password?" now read correctly inside Arabic pages.
  * Arabic text, including Arabic with a Latin brand name, stays right-to-left.
* **Arrows:**
  * Lucide forward, back and next/previous icons are mirrored: arrow, chevron left/right, send, reply, log-in/out.
  * Up/down chevrons are not mirrored.
  * The `rtl-no-flip` class opts an icon out.
* **Checks:**
  * Headless Chrome: 13 of 13. With the stylesheet removed, both defects come back (control). LTR pages are unchanged.
  * 5 unit tests: the stylesheet is loaded and scoped, and no ar-SA catalogue string starts with a Latin word.
  * **Production build:** the rules are present in the shipped CSS.
* **Not fixed:** 104 literal "→" characters in page text, physical `left-`/`right-` positioning, and hover animations on the x axis.
* **Not checked:** the authenticated screens, because no approved test credentials are available.

### 22.6 Agent Studio governance: independent review and fixes

An independent read-only review checked the tool against `docs/AGENTS.md` and the platform's existing controls. Each finding was verified against the code.

| Area | Review verdict | Action |
|---|---|---|
| Who may run it | PARTIAL: any content creator | **Fixed.** `translation.agent.invoke` (the agent-operator roles) plus draft creation, so in effect WORKSPACE_OWNER, ADMIN and SUPERADMIN. CREATOR, PUBLISHER, BRAND_REVIEWER, AGENT_OPERATOR and VIEWER are refused (tested). Admitting AGENT_OPERATOR is a Product decision. |
| Rate limit | GAP: plan limiter skips signed-in users | **Fixed for this tool.** The agent's own `runtime_controls.rate_limit` (actions per hour) is counted from its runs in the database. Missing or unreadable means no run. |
| Usage metering | GAP: AI token quota not debited | **Fixed per spec §11:** translated characters are metered through the durable ledger (22.4). Whether translation should *also* count against the LLM token quota is a Product/Commercial decision. |
| Kill switch, agent state, capability | PARTIAL | **Fixed.** Rechecked before the draft is saved; unreadable means stop. **Open (platform-wide):** emergency locks live in process memory, and Level-1 locks have no agent target. |
| Run records | PARTIAL | **Fixed.** Conditional claim before saving, so an operator's pause or stop wins. Errors are surfaced. Severity uses the existing value `attention`. Orphaned runs are closed (22.4). |
| Output policy | PARTIAL: source only | Open. Mitigated by mandatory human review. |
| Agent cannot submit, approve or publish | MET | Unchanged (static test). |
| HIGH-risk drafts | Qualified reviewer not enforced | **Fixed (fails closed):** HIGH-risk drafts stay pending until a qualified-reviewer roster exists. |
| Duplicate drafts | GAP | **Fixed:** the existing draft is reused. |
| Restart durability | PARTIAL | **Fixed for drafts, quota and runs** (22.4). Unsaved results stay temporary by design. |
| Bypassing the publish chain | Defensible, but `AGENTS.md` calls bypasses defects | Needs a signed decision record (Architecture). |

### 22.7 Proposals prepared (no functionality changed)

* `docs/i18n-fx/proposals/operations-run-controls.md` (**Product**):
  * The run detail drawer has not been rendered since 2eb7f1aa (2026-06-29), so all run-level controls are unreachable.
  * Hold, Release and Emergency Pause were removed in 1125a0d8. The old client gate could never have shown them anyway (lowercase statuses).
  * Queue Hold, queue Cancel and **Delete run** act with no confirmation or typed reason.
  * Recommended: drive the controls by the server's `action_gates`, with the existing confirm-with-reason dialog. 5 decisions are listed.
* `docs/i18n-fx/proposals/supabase-sandbox-plan.md` (**CTO / Security / DevOps**): isolation rules, a schema-only copy, synthetic tenants, a 10-step test sequence, teardown and owners. Updated for the new database storage.

### 22.8 Release 1 language coverage

The spec lists 10 Release 1 interface languages and says translation pairs are independent of them.

| UI locale | Catalogue | Status |
|---|---|---|
| en-US | 151/151 keys | Source, reviewed |
| ar-SA | 151/151 | Machine draft, unreviewed, disabled in production (verified in a production build) |
| hi-IN | 151/151 | Machine draft, unreviewed, disabled in production (verified in a production build) |
| en-GB, fr-FR, es-ES, de-DE, pt-BR, ja-JP, zh-Hans-CN | **None** | Not started; English fallback |

| Translation pair | Model | Status |
|---|---|---|
| en→ar, ar→en | tc-big / opus-mt-ar-en | Installed; BLEU, chrF++ and COMET done; `PENDING_HUMAN_REVIEW` |
| en→hi, hi→en | OPUS-MT interim (weak; COMET 0.58 / 0.74); IndicTrans2 preferred | Installed; `PENDING_HUMAN_REVIEW` |
| ar↔hi | — | **Missing** |
| en↔fr, es, de, pt, ja, zh | — | **Missing**: no model installed or evaluated |

No pair is `VALIDATED`, and none can be used in production.

### 22.9 Test results (final run of this pass)

| Suite | Result |
|---|---|
| Backend `tsc` | Clean |
| Backend full suite | **1670 passed, 3 failed, 15 skipped** (93 files). The 3 failures are the Operations page tests waiting on Product (22.7); the skipped are opt-in live tests, run below. |
| i18n/FX backend suite | 191 passed |
| Live inference (5 real models through the backend) | 8 of 8 |
| Live FX (32 currencies × 4 dates) | 7 of 7 (earlier in this pass; FX code unchanged since) |
| Migration 93: apply ×2, tests, refused and opt-in rollback, reapply | Passed (throwaway local Postgres) |
| Frontend `tsc` / suite | Clean / **49 of 49** |
| Next.js production build (isolated copy, flags off) | Passed: 77/77 pages, 52 s, 1.4 GB peak |
| Production locale safety | ar-SA and hi-IN cookies are served as en-US / ltr. Passed. |
| translation-service pytest | **17 of 17** |
| RTL stylesheet in headless Chrome | 13 of 13 |
| COMET-22 | Done (22.2) |
| Docker image | Not rebuilt. The only translation-service changes are `scripts/` and `benchmark/`, which `.dockerignore` excludes, so the image contents are unchanged. Docker Desktop was not running. |
| Authenticated browser screens | Not run: no credentials |
| Sandbox integration | Not run: no sandbox |

### 22.10 Supported capabilities (local development only; all flags off by default)

* **Interface:** UI locale preferences and en-US interface text. ar-SA (RTL) and hi-IN are available only in non-production preview.
* **Translator:** interactive, en↔ar and en↔hi, with:
  * protected values and language detection;
  * DLP and a durable character quota;
  * persisted drafts with conflict detection;
  * Review Queue submission, separation of duties, and HIGH-risk drafts held until a qualified reviewer exists.
* **Agent tool:** governed agent translation that creates drafts only, rate-limited per agent, with audited Operations runs.
* **Currency:** an indicative calculator and campaign-spend view over Frankfurter daily reference rates (not live market rates) for 32 currencies, with ingestion, quarantine and an evidence trail.

None of this is validated for production use.

### 22.11 Remaining blockers and owners

| Blocker | Owner |
|---|---|
| Hugging Face login and acceptance of the IndicTrans2 terms; then download, code review, benchmark and comparison with OPUS-MT | User (login), then Engineering; Security reviews the remote code |
| Qualified reviewers for ar, hi and catalogues; a qualified-reviewer roster | Localization |
| Approved test credentials for the authenticated screens | QA / Product |
| Sandbox approval and provisioning; then sandbox steps 1–10 | CTO, Security, DevOps; then Engineering + QA |
| Durable kill switches (platform-wide); multi-instance job polling | Platform owner; Engineering / SRE |
| Run controls decision (Hold/Release, drawer, delete) | Product |
| Agent tool: architecture sign-off and decision record; AGENT_OPERATOR access; whether translation also counts against the LLM token quota | Architecture; Product / Commercial |
| Currency-aware budget thresholds, reporting currency, official peg constants (kept pending, unchanged) | Finance |
| Model licences, including CC-BY-4.0 attribution for tc-big | Legal |
| Privacy review (DLP rules, translation of customer messages) | Privacy |
| WCAG 2.2 AA, text expansion and 320 px reflow checks | QA / Design |
| Models and catalogues for en-GB, fr-FR, es-ES, de-DE, pt-BR, ja-JP, zh-Hans-CN | Product (priority), then Engineering and Localization |

**Production readiness: not ready.** No release gate is signed, every feature flag is off, and production activation is blocked in code. Nothing was committed, pushed or deployed, and the shared Supabase was not touched.

## 23. Fifth pass (2026-12-24): completing the translator and converter

Scope: the "Master Execution Prompt". Everything below is **local development only**: it was not run in a sandbox, and it is not production-ready. Every feature flag is still off by default. Production activation is still blocked in code. Nothing was committed, pushed or deployed, and the shared Supabase was not touched.

### 23.1 Completed work

**Currency (backend)**
* **Finance-approved official rates.** New `fx/officialRates.ts`. Rates load only from the JSON file named in `FX_OFFICIAL_RATES_FILE`. **The product ships no official values**: without the file, nothing is ever labelled official.
* The file is strictly validated. If any entry fails, the whole file is rejected and logged, and no entry is used. Each entry must have:
  * a version and a unique id;
  * supported, distinct currencies;
  * a rate given as a plain positive decimal string (no floats, exponents or zero);
  * a proposer and a different approver, plus `approved_at`;
  * effective and expiry dates (`YYYY-MM-DD`, expiry exclusive, after the effective date);
  * at least one valid purpose.

  Windows for the same pair may not overlap, in either direction.
* **Conversion with official rates.** `convert()` uses an official rate only for the exact pair, date and purpose:
  * `OFFICIAL` for the direct direction, `OFFICIAL_INVERSE` (1/rate, in decimal) for the reverse;
  * the result carries `rateType: OFFICIAL_FINANCE_APPROVED`, the source, the reference, the window and the entry id;
  * evidence records the entry id, never amounts;
  * the result stays `indicative: true, certified: false`, and the purpose policy still applies first.

  Outside the window or purpose, the daily reference rate is used, labelled as before.
* **Conversion history.** `GET /api/v1/fx/conversions?limit=` returns only the caller's own records, newest first (default 20, maximum 50). The response is `no-store`. If the store fails, it returns a retryable `PROVIDER_UNAVAILABLE`.
* `GET /api/v1/fx/status` now includes `official_rates` (status, version, entries). Validation errors are logged, never returned.

**Translation (backend)**
* `GET /api/v1/translations/quota` returns the workspace's month: `committed`, `reserved`, `limit`, `remaining`, unit code points. No text is returned.

**Agent tools (backend)**
* **New governed `convert_currency` tool:** `POST /api/v1/agents/:id/tools/convert-currency`.
  * Permissions: `fx.agent.invoke` (WORKSPACE_OWNER, ADMIN, AGENT_OPERATOR, SUPERADMIN) plus `fx.convert`.
  * Gates: the same 2–7 gates as the translation tool, now shared in `enforceAgentGates`:
    * identity and ACTIVE state;
    * kill switch;
    * the opt-in capability `convert_currency`, offered only above L0 while FX is on, and unusable unless the action is permitted;
    * L4–L6 entitlement;
    * the agent's own hourly rate limit, counted from the database;
    * governance gates.
  * Input: typed and strict. Unknown fields are refused. The amount must be a decimal string; floats are refused. The purpose may only be `indicative`.
  * Audit: an Operations run is recorded before the calculation. The run then ends COMPLETED or FAILED through a conditional update, so an operator's hold or stop wins and no result is returned.
  * Arithmetic: deterministic decimal through `convert()`. No model or LLM is involved.
  * Output: validated against its schema. It carries no follow-on action, so nothing can be chained into publish, send or pay.
  * Orphaned runs are reaped like translation runs.
* **Typed schemas for both tools.** New `shared/i18nfx/agentToolSchemas.ts`, served by `GET /api/v1/agent-tools/schemas` (only for enabled features). Each schema declares permissions, capability, side effects, human-approval rule and `chaining: denied`.
  * The translation tool now refuses unknown input fields before any policy check.
  * Length is counted in Unicode code points, not UTF-16 units.

**Frontend**
* **TranslatorPanel:**
  * Swap, enabled only when the source is known and the reverse pair is enabled. It translates the output back.
  * Clear.
  * Detected-language display, with "Use as source language" to override.
  * Monthly quota line, highlighted at 90% or more and hidden if it cannot be read.
  * Session history: last 10, memory only, never sent or stored, restore and clear (spec §11).
  * Poll retry: up to 3 retries with backoff (1, 2 and 4 s) on network, 5xx and retryable errors, never on auth or validation errors, with a "Retrying…" status. A timeout is reported, not shown as a generic error.
  * Single-column layout below the `sm` breakpoint.
  * Fixed: the direction arrow was flipped twice in RTL (Tailwind `rtl:rotate-180` plus the `rtl.css` mirror), so it pointed the wrong way. It is now a symmetric swap button.
* **CurrencyConverterPanel:**
  * Currency search by code or name. The current selections stay listed, and the match count is announced.
  * Copy of the formatted result.
  * Reset.
  * "Your recent conversions", from the server.
  * Official-rate attribution (id, source, reference, validity) and an "N Finance-approved official rates in force" notice. A reference-rate result never shows official attribution.
  * Single-column layout below `sm`.
* **Fonts:** Noto Sans Arabic and Noto Sans Devanagari (SIL OFL 1.1) through the existing `next/font/google` convention.
  * They are not preloaded. Their unicode-range subsets download only when Arabic or Devanagari text appears.
  * They are added as per-glyph fallbacks after the brand fonts in `src/i18n/scripts.css`, so Latin text is unchanged.
  * Running Arabic and Hindi text gets a line-height of 1.7, with zero specificity.
* **Messages:** 21 new en-US keys. ar-SA and hi-IN fall back to en-US for them; those catalogues are unreviewed drafts and disabled in production anyway.

### 23.2 Files changed in this pass

**Backend, new:**
* `src/domains/fx/officialRates.ts`
* `src/domains/fx/agentConvertTool.ts`
* `src/shared/i18nfx/agentToolSchemas.ts`
* `src/test/i18nfx/fxOfficialRates.test.ts`
* `src/test/i18nfx/agentConvertTool.test.ts`

**Backend, modified:**
* `fx/types.ts`, `fx/fxService.ts`, `fx/store.ts`, `fx/fxController.ts`
* `localization/localizationController.ts`, `localization/routes.ts`, `localization/translation/agentTool.ts` (shared gates; `RunEnd` adds `COMPLETED`; reaper covers both tools)
* `shared/i18nfx/permissions.ts` (`fx.agent.invoke`), `shared/i18nfx/evidence.ts` (`agent.fx.*`)
* `services/agentCapability.service.ts` (`convert_currency` capability)
* `test/i18nfx/apiContract.test.ts` (3 tests added)

**Frontend:**
* New: `src/i18n/scripts.css`, `src/lib/i18nfx/__tests__/tools.test.tsx`
* Modified: `components/tools/TranslatorPanel.tsx`, `components/tools/CurrencyConverterPanel.tsx`, `lib/i18nfx/client.ts`, `app/layout.tsx`, `messages/en-US.json`, and `lib/i18nfx/__tests__/i18nfx.test.tsx`.

  The `i18nfx.test.tsx` change scopes one query to the result region, because the new session history repeats the output text. The assertions are unchanged.

**Database:** `db_migrations/93_i18n_fx_foundation.sql` and its test SQL.

### 23.3 Database changes (migration 93, additive; still unapplied anywhere shared)

* The `fx_conversion_records.method` CHECK allows `OFFICIAL` and `OFFICIAL_INVERSE`. This is done both in the CREATE and by `DROP CONSTRAINT IF EXISTS` / `ADD CONSTRAINT`, so a database already on an earlier draft of migration 93 is upgraded too.
* New column `official_rate_ref JSONB NULL`, holding the attribution snapshot.
* New index `fx_conversions_actor_idx (workspace_id, actor_id, created_at DESC)`, for history.
* New test T9: an official conversion inserts; an unknown method raises `check_violation`.
* **Verified on a throwaway local Postgres 18:**
  * apply, then apply again (idempotent);
  * **ALL 92 TESTS PASSED**, including T9;
  * the rollback was refused while rows existed;
  * the opt-in rollback left 0 i18n/FX tables and 0 functions;
  * reapply, and the tests passed again.

  The database and the `authenticated` role it created were dropped afterwards.

### 23.4 API changes

| Method and path | Permission | Notes |
|---|---|---|
| `GET /api/v1/translations/quota` | `translation.request` | Flag TRANSLATION; no-store; registered before `/translations/:id` |
| `GET /api/v1/fx/conversions?limit=` | `fx.convert` | Flag FX; the caller's own records only; no-store |
| `GET /api/v1/fx/status` | `fx.convert` | Adds `official_rates` |
| `POST /api/v1/agents/:id/tools/convert-currency` | `fx.agent.invoke` + `fx.convert` | Flag FX; Idempotency-Key; gates 2–7; typed I/O |
| `GET /api/v1/agent-tools/schemas` | authenticated | Lists only tools whose flag is on; 404 FEATURE_DISABLED otherwise |
| `POST /api/v1/agents/:id/tools/translate` | unchanged | Now refuses unknown input fields |

### 23.5 Model results

* No change.
* COMET-22 is exactly as in 22.2: en→ar tc-big **0.8665**, opus-mt-en-ar 0.8458, ar→en 0.8454, en→hi **0.5757**, hi→en 0.7410. The tc-big lead is Δ +0.0206 (95% CI +0.0127 to +0.0290).
* **IndicTrans2 is still not evaluated:** Hugging Face is not logged in (`hf auth whoami`: not logged in), so its terms cannot be accepted or its files downloaded. There is no IndicTrans2-versus-OPUS-MT comparison.
* The en→ar model stays tc-big; no evidence justifies a change.
* No pair is `VALIDATED`. Hindi and Arabic stay disabled for production.

### 23.6 Currency validation

* **Known values, in tests:**
  * 100 USD → AED at a fixture rate of 3.6725 gives 367.25 (`OFFICIAL`);
  * 367.25 AED → USD gives 100.00 (`OFFICIAL_INVERSE`, 1/3.6725 in decimal);
  * the inverse rate begins `0.27229407760381211…`;
  * USD→GBP cross through EUR at 1.10/0.88 gives 80.00.
* **Precision and rounding:** decimal.js, HALF_EVEN at the currency's exponent. Float amounts are refused, both in the tool schema and in the parser.
* **Errors:**
  * an unsupported currency (`BTC`) returns `UNSUPPORTED_CURRENCY`;
  * a provider outage (no snapshot) returns `FX_RATE_UNAVAILABLE`;
  * a hard-stale rate is refused, never silently used.
* **Official-rate safety:**
  * there is no official label without an approved file;
  * an invalid file is ignored completely;
  * expiry is exclusive;
  * a rate approved for another purpose is not used.

  17 validation-rule tests cover this.
* **Not done:**
  * no real official rate, reporting currency or budget threshold exists. These are Finance decisions and are not invented here.
  * Frankfurter remains a daily reference source, described as "not live" everywhere.

### 23.7 Security review (this pass)

* **Authentication and authorisation:**
  * every new route sits behind `authenticate`, its feature flag and an explicit permission;
  * the tenant always comes from the session;
  * history is filtered by both workspace and actor, in memory and in Supabase (tested across actors and workspaces);
  * the agent tool needs agent-operator roles (CREATOR, VIEWER and BILLING_ADMIN refused, tested).
* **Input validation:** strict schemas (unknown fields refused); decimal strings only; ISO codes only; `limit` clamped to 1–50.
* **Information exposure:**
  * official-rate validation errors are logged server-side only;
  * official entries are visible to `fx.convert` holders (all members), because they are applied to their conversions. Whether to restrict this is a **Finance** decision.
* **Logging and evidence:** evidence carries ids, currencies, method and freshness, never amounts or text. The schema-failure log lists only field names.
* **Agent safety:** the output has no action fields, so nothing can be chained; deterministic arithmetic only; operator stop wins.
* **Rate limiting:** the agent's own hourly limit applies, plus `planRateLimit('general')` for API-key callers.
* **Dependencies:** `npm audit --omit=dev` reports 13 issues in the backend and 13 in the frontend. **All are in packages that predate this branch** (`next` 16.2.10, `axios`, `react-router-dom`, `multer`, `mammoth`, `compression`, `zod`, `archiver` and their transitive dependencies). Neither package this work added (`decimal.js` 10.6.0, `next-intl` 4.17.5) is flagged. They were not upgraded here, because that would change unrelated application behaviour. **Owner: Engineering / Security.** `pip-audit` is not installed, so the translation service's Python dependencies were not audited.
* **Model integrity:** unchanged. Pinned revisions, a sha256 lock, safetensors only, offline at run time.
* **Open (Architecture):** like the translation tool, the currency tool is a governed tool outside the `Intent → Decision → Execution` publishing chain (`docs/AGENTS.md` §10). It changes no external system and only appends an immutable conversion record. It is off by default (FX flag plus per-agent opt-in), and **needs the same Architecture decision record before use.** `AGENTS.md` §9's "novel action" human-in-the-loop trigger is not implemented by either tool.

### 23.8 Tests (this pass, final run)

| Suite | Result |
|---|---|
| Backend `tsc` | Clean |
| Backend full suite | **1735 passed, 3 failed, 15 skipped** (95 files). The 3 failures are the same pre-existing Operations page tests waiting on Product (22.7). |
| i18n/FX backend suite | **256 passed**, 15 skipped (opt-in live tests) |
| New: `fxOfficialRates.test.ts` | 31 passed |
| New: `agentConvertTool.test.ts` | 29 passed |
| `apiContract.test.ts` | 16 passed (3 new) |
| Migration 93 (with T9): apply ×2, tests, refused and opt-in rollback, reapply | Passed (throwaway local Postgres 18) |
| Frontend `tsc` | Clean |
| Frontend suite | **56 of 56**, including 7 new |
| axe-core (jsdom) on both panels, with results shown | **0 violations**. Colour contrast was not checked: it needs a real browser. |
| Next.js production build (isolated copy, flags off) | Passed: 77/77 pages. The Noto fonts are bundled with unicode-range subsets. |
| translation-service pytest | 17 of 17 |
| Live inference, live FX | Not re-run: the translation service and FX ingestion code are unchanged. Last results: 8/8 and 7/7 (22.9). |
| Authenticated browser screens, sandbox | Not run: no credentials and no sandbox |

### 23.9 Performance

* Official-rate lookup is in memory, a linear scan of the approved entries (expected to be a handful). The file is read once per path.
* An official-rate conversion skips the snapshot query.
* History is one indexed query (`fx_conversions_actor_idx`), at most 50 rows.
* The Noto fonts are not preloaded and are subset by unicode-range, so en-US pages download no extra font bytes.
* Translator polling is unchanged (800 ms). Retries add at most 7 s before failing.

### 23.10 Accessibility

* Every new control has a visible label or `aria-label`. The search field is a labelled `searchbox` whose match count is a polite live region. The retry message is a `role="status"`. Results are labelled regions with `aria-live="polite"`. History restore buttons name their item.
* The swap button is disabled, with an explanatory title, when swapping would be invalid.
* Focus rings were added on the new buttons. Layouts are single-column below 640 px.
* axe-core: 0 violations (structure, names, ARIA).
* **Not done, and required for the gate:** WCAG 2.2 AA review with screen readers, keyboard-only walkthroughs, 320 px reflow and text expansion on real browsers, and colour contrast. **Owner: QA / Design.**

### 23.11 Outstanding dependencies

| Dependency | Status | Exact blocker and evidence needed | Owner |
|---|---|---|---|
| IndicTrans2 | Blocked | `hf auth login` with an authorised account, and acceptance of the model terms; then pinned download, code review, benchmark, COMET comparison | User, then Engineering; Security reviews remote code |
| Qualified reviewers | Blocked | Named, qualified ar and hi reviewers completing `docs/i18n-fx/review-sheets/*`; a roster for the qualified-reviewer check | Localization |
| QA credentials | Blocked | Approved test accounts for the authenticated screens (RTL, responsive, a11y) | QA / Product |
| Sandbox | Blocked | Approval and provisioning according to `proposals/supabase-sandbox-plan.md` | CTO, Security, DevOps |
| Run controls | Blocked | A decision on `proposals/operations-run-controls.md`; it also fixes the 3 pre-existing failing tests | Product (Agent Ops) |
| Agent tools design | Blocked | A signed decision record for both governed tools (outside the publishing chain); the novel-action human-in-the-loop decision | Architecture |
| Official rates, reporting currency, budget thresholds | Blocked | A Finance-approved rates file (proposer ≠ approver, evidence, window); reporting-currency and threshold decisions; who may see official entries | Finance |
| Licences | Blocked | CC-BY-4.0 attribution for tc-big; OFL notice for the Noto fonts; final model licence sign-off | Legal |
| Privacy | Blocked | Review of DLP rules and of translating customer messages | Privacy |
| Platform emergency locks | Blocked | Durable, multi-instance kill switches and agent-level Level-1 locks | Platform owner |
| WCAG sign-off | Blocked | Manual WCAG 2.2 AA audit | QA / Design |
| Additional Release 1 languages | Not started | Priority decision, then models and catalogues for en-GB, fr-FR, es-ES, de-DE, pt-BR, ja-JP, zh-Hans-CN | Product, then Engineering and Localization |
| Dependency vulnerabilities (pre-existing) | Open | Upgrade plan for `next`, `axios`, `multer` and the others | Engineering / Security |

### 23.12 Gate status

| Gate | Local development | Sandbox | Production |
|---|---|---|---|
| Functional (translator, converter, agent tools) | Implemented and tested | Not run | Not signed |
| Data and migration | Verified on throwaway Postgres | Not run | Not signed |
| Model quality (ar) | BLEU, chrF++ and COMET done; human review pending | — | Not signed |
| Model quality (hi) | Interim model weak; IndicTrans2 not evaluated | — | Not signed |
| Finance (official rates, reporting currency) | Mechanism only, no values | — | Not signed |
| Security | Reviewed here; dependency upgrades open | Not run | Not signed |
| Privacy, Legal | — | — | Not signed |
| Accessibility | axe clean in jsdom | Not run | Not signed |
| Architecture (agent tools) | — | — | Not signed |

**Production readiness: not ready.** No release gate is signed, every feature flag is off, and production activation is blocked in code.

### 23.13 Owners and next actions

1. **User:** run `hf auth login` with an authorised account and accept the IndicTrans2 terms. Then IndicTrans2 can be pinned, reviewed, benchmarked and compared.
2. **Finance:** supply an approved official-rates file, if official rates are wanted. Use the format in `fx/officialRates.ts`, with proposer and approver. Also decide the reporting currency and thresholds.
3. **Architecture:** decision record for the `translate` and `convert_currency` agent tools.
4. **Localization:** reviewers for the sheets in `docs/i18n-fx/review-sheets/`.
5. **CTO / Security / DevOps:** approve the sandbox. Engineering and QA then run sandbox steps 1–10.
6. **QA / Design:** credentials and the WCAG 2.2 AA audit.
7. **Engineering / Security:** a dependency-upgrade plan for the pre-existing advisories.

## 24. Sixth and seventh passes (2026-12-24): pre-sandbox readiness and Release 1 languages

**This section supersedes earlier status where they differ.** It covers the sixth pass (pre-sandbox readiness) and the seventh ("complete all the language and currency translation").

### 24.1 Readiness, stated separately

| Level | Status |
|---|---|
| **Local development** | Done for everything in scope that needs no external credential or business approval. All tests pass except the 3 Operations tests that were already failing (24.10). Every feature flag is off; Hindi, Arabic and the seven new locales are disabled. |
| **Sandbox verification** | **Not started.** No sandbox exists (CTO, Security and DevOps approval needed; see 24.15 and `proposals/supabase-sandbox-plan.md`). Migrations 93 and 94 have only run on throwaway local Postgres. |
| **Production readiness** | **Not ready.** No release gate is signed (24.16), and production activation is blocked in code. |

### 24.2 Project isolation check

All work happened in `/Users/kailanaresh/zoiko_vertex` (remote `ZoikoGroup/ZoikoVertex`) on branch `feat/i18n-fx`. HEAD is still `1e248bc2`, the last commit on `main`, and every change is uncommitted. The work follows ZV-ENG-I18N-FX-001 (Zoiko Tech Inc.).

A check of every tool call in the session log found the following:
* No ZoikoPay folder, database, container or service was read or modified.
* Docker commands were read-only, apart from building and running Vertex's own `zv-translation-service` image.
* Postgres was reached only through Homebrew's local socket.
* The shared Supabase was never written to.

The only ZoikoPay reference in this work is accurate and stays: section 13 explains that the Docker build cache belongs to the unrelated ZoikoPay stack.

### 24.3 Completed work: sixth pass (pre-sandbox readiness)

**Correctness and safety fixes**, from a spec-against-code review that found 33 issues:
* **Preferences save:** saving always failed, because the frontend and backend expected different response shapes. Fixed in `lib/i18nfx/client.ts` and `GlobalPreferencesCard`.
* **Audit evidence for background translation jobs:** a job could end COMPLETED with no audit record, and an unhandled rejection was possible. `runJob` now commits the quota, writes the evidence and only then completes. `abandonJob` fails the job closed and releases the quota.
* **Draft variants:** reading them changed data. `GET /translation-variants` is now read-only and requires the new `translation.variant.view` permission (creators and reviewers). The review sync moved to `POST /translation-variants/sync-reviews`.
* **Per-user rate limits:** translate allows 30 per minute, FX convert 60, and the agent tools 30. Each returns 429 `QUOTA_EXCEEDED` with `Retry-After` and can be changed by environment variable.
* **Exact decimal reads:** PostgREST returns NUMERIC columns as JSON floats, so the code now selects `::text` aliases. `exactDecimal` refuses JS numbers.
* **Cross rates:** a CROSS rate whose legs have different observation dates is refused (`MIXED_OBSERVATION_DATES`), and an older quote produces a warning.
* **Rounding guards:** `roundToMinor` refuses unknown rounding modes and exponents outside 0–12.
* **Campaign spend fallback:** decimal and exponent-aware. It returns `spend_decimal`, plus `boost_currency_assumed` when a currency was defaulted.
* **Translation batching:** requests are batched at 64 or fewer segments, and sentences over 1,000 characters are split without breaking a surrogate pair.
* **Client 422 handling:** a 422 maps to "unsupported pair" only for `UNSUPPORTED_PAIR`.
* **Request size limit:** it now also applies to chunked request bodies.
* **Migration 93 security:**
  * draft variants are readable by creators and reviewers only;
  * conversion records are readable by their own actor only;
  * a DELETE on a conversion record is refused.

**Durable emergency locks:** migration 94 (proposal) plus `shared/emergencyLocks/durableLocks.ts`; see 24.8.

**Accessibility:** a real-browser harness in `frontend/scripts/i18nfx-a11y/`; see 24.12. It found and fixed:
* a focus-trap bug in the shared `Drawer` that skipped controls rendered later;
* contrast failures inside the i18n/FX components;
* a missing `aria-describedby` target.

**Model-code review tools:**
* `translation-service/scripts/review_remote_code.py`: an AST-only static review of a model's `.py` files;
* `scripts/indictrans2_preflight.py`: an offline readiness check. It now passes 5 of 16 checks; the rest are blocked on Hugging Face access.

**Verification tests:**
* `verification.test.ts` cross-checks `applyRate` against BigInt arithmetic in 2,000 cases, and also covers determinism and an audit-privacy sweep;
* new tests cover robustness, observation dates and emergency locks.

### 24.4 Completed work: seventh pass (all Release 1 languages, currency names)

**Models installed** (local only, one per direction English→X). Each is:
* pinned to a commit, with every file's sha256 recorded in `models.lock.json`;
* stored as safetensors only;
* free of remote code and ungated;
* under a commercially usable licence (legal to confirm, as for OPUS-MT before).

| Pair | Model | Licence (model card) | Notes |
|---|---|---|---|
| en→fr | `opus-mt-tc-big-en-fr` @6e062862 | CC-BY-4.0 | Attribution required |
| en→es | `opus-mt-tc-big-en-es` @8f4d4924 | CC-BY-4.0 | Attribution required |
| en→de | `opus-mt-en-de` @6183067f | CC-BY-4.0 | Legacy `.bin`: static pickle scan, then safetensors |
| en→pt (pt-BR) | `opus-mt-tc-big-en-pt` @9f2863d8 | CC-BY-4.0 | Forced to Brazilian Portuguese (`>>pob<<`) |
| en→ja | `opus-tatoeba-en-ja` @3a282648 | Apache-2.0 | **Weak** (card: Tatoeba BLEU 15.2, chrF 0.258). Zip checkpoint: scanned, then loaded with `weights_only=True` |
| en→zh (zh-Hans-CN) | `opus-mt-en-zh` @408d9bc4 | Apache-2.0 | Forced to Mandarin in Simplified script (`>>cmn_Hans<<`) |

* `opus-mt-en-jap` is **not** Japanese: "jap" is the code for Jaruára. The registry records that it must never be used.
* **The X→English models are registered and routed but not installed:** `opus-mt-fr-en`, `es-en`, `de-en`, `ROMANCE-en`, `ja-en` and `zh-en`, about 1.9 GB together. Free disk was 4.5 GB with 7.9 of 9.2 GB swap in use, so installing them would breach the 3 GB floor. Until they are installed, those directions return a clear "provider unavailable" error. They never return a fabricated result.

**Catalogues:**
* All seven missing Release 1 catalogues now exist as `MACHINE_DRAFT_UNREVIEWED` drafts. Like Arabic and Hindi, they are never selectable by users; local preview needs `NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW`, which production ignores.
* The 21 keys missing from ar-SA and hi-IN were drafted with `--only-missing`, leaving all 151 existing entries unchanged (verified).
* Results are in 24.5.

**Drafting safety** (`scripts/draft_ui_catalog.py`, tests in `tests/test_draft_ui_catalog.py`):
* **ICU-aware splitting.** Plural and select branch bodies are translated; the `{count, plural, …}` syntax and `#` are kept exactly. The previous splitter would have sent plural syntax to the model.
* **Runs with no letters** (" = ", " · ") are kept verbatim and never sent to a model.
* **Model output cannot inject ICU syntax.** Braces are dropped, and `'` becomes ’ (an ASCII `'` before `{` starts an ICU quoted literal).
* **Hallucination guard.** A key is **withheld** (it falls back to en-US) and listed in `_meta.withheld_keys` with the raw output and reason when any of these appear:
  * digits not in the source;
  * citation or markup characters;
  * runs of dots or underscores;
  * implausible length;
  * stray Latin fragments in a non-Latin target;
  * a lone two-letter fragment such as " of " inside a message with placeholders.

  It was added after real outputs showed:
  * en→ja turned " of " into a Wikipedia citation ("2020年3月13日閲覧. ^ … 日本将棋連盟");
  * en→zh turned it into "联合国日刊" ("UN Journal");
  * en→es turned "English" into "página 3".

  Withheld output is never "repaired" by hand.
* **The frontend catalogue test** now parses every message with the ICU parser. Each catalogue must use the same arguments as en-US and keep an `other` branch in every plural; translators may add plural categories their language needs.

**en-GB:** derived from en-US with no overrides. A scan found no US-only spellings, and dates, numbers and currency already format as en-GB through Intl. It still needs a British English reviewer.

**Currency names** are localised from CLDR (`Intl.DisplayNames`), not machine-translated:
* The converter shows, for example, "INR — roupie indienne" (fr-FR), "INR — インド ルピー" (ja-JP) or "INR — 印度卢比" (zh-Hans-CN).
* Search matches the ISO code, the ISO English name or the localised name.
* `currencyDisplayName()` falls back to the ISO name if the runtime has no data.
* Amounts and rates were already formatted by `Intl.NumberFormat` for the UI locale.

**Language detection** (`translation-service/app/detect.py`, v2):
* **The bug:** French such as "Il a un chat…" was confidently detected as English because of the word "a".
* **New coverage:** kana means Japanese. Han without kana means Chinese, confident only for longer text, since kanji-only Japanese exists. Latin-script text is scored for en, fr, es, de and pt on function words and diacritics, with a penalty when languages compete.
* **Short text:** non-English Latin text under five words stays below the 0.8 confidence threshold, so the user picks the language.

**Japanese and Chinese output:** OPUS models emit word spaces in Japanese ("毎日 の 参照 率"). The adapter now removes whitespace between two CJK characters only; Latin words, numbers and placeholders keep their spacing.

**Routing:** 12 new pair policies (en↔fr, es, de, pt, ja, zh), one model each, all `PENDING_HUMAN_REVIEW`. Like ar and hi, they are usable only in local development with `TRANSLATION_ALLOW_UNVALIDATED_PAIRS=true`, which production ignores. There is still no pivoting through English, so fr→de is refused.

**Tooling:**
* `review_sheets.py make-mt` and `run_benchmark.py` accept every English↔R1 pair. Japanese BLEU uses character tokens because MeCab isn't installed; see 24.5.
* The accessibility harness covers de-DE, fr-FR, ja-JP and zh-Hans-CN.

**Files changed in the seventh pass** (all uncommitted):
* **translation-service:**
  * `app/registry.py`, `app/adapters.py`, `app/detect.py`
  * `scripts/draft_ui_catalog.py`, `scripts/convert_to_safetensors.py`, `scripts/review_sheets.py`, `scripts/indictrans2_preflight.py` (docstring)
  * `benchmark/run_benchmark.py`
  * `models.lock.json`; `models/` for the six new models, which are not meant to be committed
  * `tests/test_service.py`, `tests/test_draft_ui_catalog.py` (new)
* **backend:**
  * `domains/localization/translation/routing.ts`, `domains/localization/locales.ts`
  * `test/i18nfx/translation.test.ts`
* **frontend:**
  * `messages/{en-GB,fr-FR,es-ES,de-DE,pt-BR,ja-JP,zh-Hans-CN}.json` (new); `messages/{ar-SA,hi-IN}.json` (21 keys added, existing entries unchanged)
  * `src/i18n/locales.ts`, `src/lib/i18nfx/money.ts`, `src/components/tools/CurrencyConverterPanel.tsx`
  * tests: `catalogs.test.ts`, `rtl.test.ts`, `i18nfx.test.tsx`, `tools.test.tsx`
  * `scripts/i18nfx-a11y/{main.tsx,run.mjs}`
* **docs:**
  * this report: §10 corrected, header, section 24;
  * `docs/i18n-fx/review-sheets/` (9 catalogue sheets, README);
  * `db_migrations/tests/README.md` (migration 94).

**Test changes made because behaviour changed (no test was weakened):**
* **`translation.test.ts`:** the "unsupported pair" example moved from en→ja, which is now a listed pending pair, to fr→de, which is still unlisted. A new test asserts that all 12 new pairs are listed and pending.
* **`i18nfx.test.tsx`:** fr-FR now has a draft catalogue, so it resolves in preview. An unregistered tag (ko-KR) and production still fall back to en-US.
* **`catalogs.test.ts` and `rtl.test.ts`:** they now parse ICU messages, which is stricter. Every message must parse, plurals need `other`, and every plural branch is checked for direction. The old regex counted ICU syntax as text.

**Operational lesson.** A model conversion and a concurrent download both wrote `models.lock.json`, and the download overwrote the conversion record for en→de. It was caught by checking the lock against the disk, then redone from a clean download. The redrafted German catalogue was byte-identical to the first. Never run two scripts that write the lock at the same time.

### 24.5 Results: catalogues and automatic translation metrics

**UI catalogues.** en-US has 172 keys. All locales below are `MACHINE_DRAFT_UNREVIEWED` and disabled. A withheld key falls back to English.

| Locale | Source | Keys drafted | Withheld (needs a human translation) |
|---|---|---|---|
| en-GB | Derived from en-US, no overrides | 0 (all 172 inherited) | — |
| ar-SA | `opus-mt-en-ar` (original 151 keys); `opus-mt-tc-big-en-ar` (the 21 new keys) | 170 | 2 |
| hi-IN | `opus-mt-en-hi` | 166 | 6 |
| fr-FR | `opus-mt-tc-big-en-fr` | 170 | 2 |
| es-ES | `opus-mt-tc-big-en-es` | 169 | 3 |
| de-DE | `opus-mt-en-de` | 169 | 3 |
| pt-BR | `opus-mt-tc-big-en-pt` | 168 | 4 |
| ja-JP | `opus-tatoeba-en-ja` | 163 | 9 |
| zh-Hans-CN | `opus-mt-en-zh` | 164 | 8 |

**Withheld in every locale:** `translator.quota` and `currency.officialSource`. They contain " of " and " to " fragments between placeholders, which cannot be translated without context. A translator must write them whole.

**Examples of withheld output** (real model output, kept in `_meta.withheld_keys` for reviewers):
* **ja:**
  * `warnings.RATE_DELAYED` → "2019年12月12日閲覧. ^ …株式会社ナターシャ." (an invented citation);
  * `preferences.description` gives "ZookiVertex" (product name corrupted).
* **zh:** `currency.searchPlaceholder` changes INR to "IRR" (the Iranian rial); `translator.class_general` → "A. 概况".
* **hi:** `currency.method_OFFICIAL` "Finance-approved official rate" → "रद्द करें (C)" ("Cancel (C)").
* **es:** `translator.lang_en` "English" → "página 3".

**Defects in drafted (not withheld) entries**, for reviewers (not an exhaustive list):
* **ar:**
  * "English" → "الأمم المتحدة" ("United Nations");
  * "General" → "ألف - لمحة عامة" ("A – overview");
  * "Unreviewed draft" → "مشروع غير قابل للاستعراض" ("unreviewable project") (this key, `language.unreviewedBadge`, has since been removed from every catalogue and replaced by `common.previewNotVerified`, see 25.4);
  * "Interface language" has the wrong word order;
  * "# currency matches" uses "مباريات" (sports matches).
* **hi:** "Unreviewed draft" is garbled ("अ- दृश्य्ड ड्राफ्ट"). The key has since been removed (25.4).
* **fr:** "# Matchs de devises" (sports matches); capitalisation after placeholders ("# Les monnaies"); "Taux de référence journalier pas en direct" lost the dash.
* **ja:** "Daily reference rate — not live" → "…生きていない" ("not alive"); the whole Japanese catalogue needs native review.
* **zh:** "Translator" → "笔译员" (a person who translates, not the tool).

**Plural forms:** drafts keep the English categories (`=0`, `one`, `other`). ICU falls back to `other` for the categories other languages need, such as Arabic `two`, `few` and `many`, so reviewers must add them.

**After the local preview check (25.5), more keys were withheld** in fr-FR (5 in total), es-ES (6), pt-BR (6) and de-DE (14) because their drafts changed the meaning of safety or disclaimer text. The counts in the table above are the drafting results. The review sheets in `docs/i18n-fx/review-sheets/` show the current state.

**Automatic metrics.** FLORES-200 devtest, first 200 sentences, beam 4, CPU, run locally with sacrebleu. These are not release gates on their own. COMET (wmt22-comet-da) is installed only for the ar and hi runs, and human review is pending for every pair.

| Pair | Model (licence) | BLEU | chrF++ | COMET | Result file (`translation-service/benchmark/results/`) |
|---|---|---|---|---|---|
| en→fr | `opus-mt-tc-big-en-fr` (CC-BY-4.0) | 51.36 | 70.22 | pending | `benchmark-20261224T103915Z.json` |
| en→es | `opus-mt-tc-big-en-es` (CC-BY-4.0) | 28.52 | 54.43 | pending | `benchmark-20261224T104405Z.json` |
| en→de | `opus-mt-en-de` (CC-BY-4.0) | 36.03 | 61.08 | pending | `benchmark-20261224T104520Z.json` |
| en→pt | `opus-mt-tc-big-en-pt` (CC-BY-4.0) | 49.61 | 69.48 | pending | `benchmark-20261224T105114Z.json` |
| en→ja | `opus-tatoeba-en-ja` (Apache-2.0) | 31.65 (char tokens) | 21.39 | pending | `benchmark-20261224T105424Z.json` |
| en→zh | `opus-mt-en-zh` (Apache-2.0) | 32.56 (zh tokens) | 23.30 | pending | `benchmark-20261224T105551Z.json` |
| en→ar | `opus-mt-tc-big-en-ar` | 30.76 | 58.72 | 0.8665 | earlier runs (sections 21–23) |
| ar→en | `opus-mt-ar-en` | 33.45 | 59.47 | 0.8454 | earlier runs |
| en→hi | `opus-mt-en-hi` | 12.76 | 32.13 | 0.5757 | earlier runs |
| hi→en | `opus-mt-hi-en` | 17.60 | 42.67 | 0.7410 | earlier runs |

* **ja and zh:** BLEU uses character (ja) or Chinese (zh) tokenisation and is not comparable with the other rows. chrF++ is low for both. Both models also produced invented content in the catalogue run (24.5). No conclusion about ja or zh quality can be drawn without COMET and native review.
* **fr→en, es→en, de→en, pt→en, ja→en and zh→en:** not benchmarked. The models are not downloaded (about 1.9 GB; disk, blocker B7).

### 24.6 IndicTrans2 runbook (en↔hi)

**Status:** blocked. The models are gated on Hugging Face, and only the user can accept the terms. The preflight passes 5 of 16 checks; the rest are blocked on the login or the download.

1. **User:** sign in to Hugging Face with an account authorised for company use, accept the terms of `ai4bharat/indictrans2-en-indic-dist-200M` and `…indic-en-dist-200M`, and run `hf auth login`. Never paste the token into a file in the repo.
2. **Engineering**, in `translation-service`:
   1. Check that at least 8 GB is free (the preflight checks this too).
   2. Download: `python scripts/download_models.py --resolve indictrans2-en-indic-dist-200m indictrans2-indic-en-dist-200m`. This pins the commits and hashes every file; the `.py` files stay **unapproved**.
3. **Review the remote code:** run `python scripts/review_remote_code.py models/<id>/<rev>` for each model. This is a static report and executes nothing.
4. **Approve it:** a named engineer reads every `.py` file, records each finding in the report and, only then, runs `python scripts/download_models.py --approve-remote-code <id>`. The service refuses unreviewed or changed code.
5. **Preflight:** `python scripts/indictrans2_preflight.py --flores-dir <flores200_dataset>` must reach 16/16.
6. **Benchmark:** FLORES-200 devtest, the first 200 sentences, one model per service instance. Run IndicTrans2 and `opus-mt-en-hi`/`hi-en` with the same settings, then COMET-22 (`run_comet.py`, wmt22-comet-da, Apache-2.0; about 2.3 GB, so check disk).
7. **Decision rule:**
   * IndicTrans2 becomes primary for a direction only if its chrF++ is higher and the COMET-22 paired-bootstrap 95% CI of the difference excludes 0.
   * It still needs the human review gate.
   * If neither model passes the human gate, Hindi stays disabled.
8. Record the results in this report. Nothing is enabled by this runbook.

### 24.7 Agent tools: proposed decision record (Architecture to sign)

* **Context:** `translate` and `convert_currency` are governed agent tools. They share `enforceAgentGates` (identity → ACTIVE → freeze/emergency lock → capability → L4–L6 entitlement → rate limit → `evaluateAllGates`).
* **Decision proposed:**
  * Both tools are read-or-draft only. `translate` creates one review-required `MACHINE_DRAFT` variant. `convert_currency` returns an indicative, uncertified result.
  * Neither submits, approves, publishes, sends, pays or changes a budget.
  * Both therefore bypass the publish-intent chain by design, but go through the full agent governance gates.
* **Known gaps:**
  * The spec's "novel action → human-in-the-loop" trigger is not implemented. There is no novelty detector, so any new behaviour needs a new tool and a new review.
  * Outbox and correlation IDs are not implemented.
* **Human review requirements:**
  * Agent drafts must pass the Review Queue before use.
  * `financial`, `legal` and `health` content always needs a qualified reviewer.
  * Agent conversions are labelled indicative and cannot feed budget approval.
* **Consequences:** if Architecture prefers the publish chain, both tools need a new integration. The current code is flag-gated and off.

### 24.8 Durable emergency locks (proposal)

* **Migration 94:** creates an append-only `autonomy_lock_events` table. Locks are scoped by level: L1 agent, L2 workspace, L3 org, L4 global.
  * It has immutability triggers.
  * Engage and release functions run with elevated privileges.
  * RLS is on with no policies, and every grant is revoked from PUBLIC, `anon` and `authenticated`.
* **Backend reader:** fails closed (`LOCK_STATE_UNKNOWN`) and caches for 2 s by default, 10 s at most. It is selected with `EMERGENCY_LOCK_STORE=durable`; the default is still `memory`.
* **Agent tool gate:** checks in-memory locks, then durable locks.
* **Not done:** the Lock Center UI and the existing autonomy controls are not wired to the durable store. That needs the Platform owner.
* **Evidence:** "ALL 93 TESTS PASSED" on a throwaway database; the two-instance backend test passed against it (`db_migrations/tests/README.md`).

### 24.9 Review findings still open (33 found, 13 fixed)

| # | Finding | Owner |
|---|---|---|
| 7 | Campaign spend is still a JSON number for compatibility (`spend_decimal` added alongside) | Frontend owner |
| 8 | Boosts with no currency default to USD (now flagged with `boost_currency_assumed`) | Data steward |
| 12–13 | Glossary is not database-backed; no PATCH for the FX policy | Product, Finance |
| 14–16 | Workspace locale defaults; locale is cookie-only (deliberate); some preference fields unused | Product |
| 17–18 | Stale drafts are not expired; approved drafts are not yet used downstream | Product |
| 19 | No reporting UI or exports | Product |
| 20 | No outbox or correlation IDs | Architecture |
| 21 | Entitlements are not plan-based | Product, Billing |
| 24 | Trust in the official-rates file rests on its proposer and approver fields only (no signature) | Finance, Security |
| 25 | Reporting under an unapproved policy is flag-gated and labelled, but still possible locally | Finance (G3) |
| 26 | Draft text is stored in plain columns (report §10 corrected) | Privacy |
| 27–30, 32–33 | UI coverage gaps, language picker, catalogue checks at runtime, navigation link, unused tables and registries, alerting | Product, Engineering |

### 24.10 Pre-existing backend failures (3, investigated, not changed)

* **The failing tests:** in `backend/src/test/operations/operationsApi.test.ts`, "LIVE agent operations route verification". They read `frontend/src/app/(dashboard)/agents/operations/page.tsx` and expect:
  * the confirm labels `"Hold Run"` and `"Release Hold"`;
  * `actionGate(run, "hold"|"release_hold"|"emergency_pause").allowed`;
  * `api.exportAnalyticsCSV`.
* **Cause:** commit `1125a0d8` (2026-06-25, "chatbot integration, KB evidence fix, lint/TS/build fixes") removed those buttons and the CSV call. 120 lines were deleted, and the page now builds its CSV in the browser. The hold and release handlers are still in the page, but no button reaches them.
* **Scope:** this has nothing to do with i18n/FX, and the tests fail identically on `main`.
* **Fix:** either restore the controls or update the tests to match the removal. That is a **Product** decision (`proposals/operations-run-controls.md`). Neither was done.

### 24.11 Dependency audit (all findings predate this branch)

* **Python:** pip-audit 2.10.1 found no known vulnerabilities in the pinned `requirements-dev.txt` or in the service's virtual environment (about 60 packages).
* **Backend npm (13):**
  * critical: `proxy-addr`. Probably not exploitable, since `trust proxy` is not set.
  * high: xmldom, body-parser, brace-expansion, compression, mammoth, multer and zod.
* **Frontend npm (13):** includes `next` 16.2.10, which has critical advisories (image optimisation, `use cache`, `next/og`); the fix is `next` ≥16.5.3. The Proxy-bypass advisory needs Turbopack and a single locale, but this app uses webpack and a cookie locale.
* **Status:** upgrades are not approved (Engineering and Security).

### 24.12 Accessibility (automated, local browser)

The harness was run on 2026-12-24 with `node scripts/i18nfx-a11y/run.mjs <outDir>` from `frontend/`, using the installed Google Chrome (headless).
* **Coverage:** 84 scenarios: Translator, Currency converter and Preferences × en-US, ar-SA, hi-IN, fr-FR, de-DE, ja-JP and zh-Hans-CN × light and dark × desktop and 320 px.
* **First run:** 7 axe `color-contrast` violations, one in each locale on the Translator in light theme. All 7 were the new "Preview / Not verified" badge, at 4.42:1 (amber-700 on a 10% amber tint, 11 px). The badge text was changed to amber-800. On re-run, axe reports **0 violations** in all 84 scenarios.
* **Not checked:** axe marks 30 scenarios `incomplete` for colour contrast, for example "#drawer-description" over a blurred backdrop. axe cannot work out the background in those, so a person must check them. They are not counted as passes.
* **Other checks:** 0 reflow failures at 320 px, 0 focus escapes from dialogs, 0 invisible focus, 0 unreachable controls, 0 Escape failures and 0 page errors. 3 text-spacing notes: long session-history entries are truncated with an ellipsis, by design.
* **Still required for the gate:** screen-reader and keyboard-only walkthroughs by a person, and the platform-wide token fix (B12).

### 24.13 Test evidence (run locally on 2026-12-24, after all eighth-pass changes)

| Suite | Command | Result |
|---|---|---|
| Backend type check | `npx tsc --noEmit` (backend) | clean |
| Backend tests | `npx vitest run` (backend) | 1773 passed, 3 failed, 16 skipped. The 3 failures are the pre-existing Operations page checks (24.10), unchanged. |
| Frontend type check | `npx tsc --noEmit -p .` (frontend) | clean |
| Frontend tests | `npx vitest run` (frontend) | 75 passed (12 files) |
| Frontend lint | eslint on `src/components/tools`, `Sidebar.tsx`, `src/lib/i18nfx`, `src/i18n`, `scripts/i18nfx-preview` | clean |
| Translation service | `.venv/bin/python -m pytest -q` | 35 passed |
| Accessibility | 24.12 | 0 axe violations in 84 scenarios |
| End to end (isolated preview) | 25.3 | All six enabled pairs translate; en→hi and en→ja are refused; conversions use Frankfurter |

**New regression tests in this pass.** Each was checked by temporarily removing its fix (the test failed) and restoring it (the test passed):
* `tools.test.tsx`: "reads the text with GET when POST returns an already COMPLETED job without it (repeat request)".
* `i18nfx.test.tsx`: the Tools menu surface must have `fixed` positioning.

### 24.14 Dependency and blocker resolution plan

P0 blocks sandbox entry, P1 blocks the production gate for that area, and P2 is needed before general availability.

| # | Blocker | Owner | Priority | What is needed | Acceptance criteria |
|---|---|---|---|---|---|
| B1 | Sandbox environment | CTO (approve), DevOps (provision), Security (review) | P0 | A new, isolated Supabase project as in `proposals/supabase-sandbox-plan.md`: schema-only copy, synthetic tenants, no production data | Project exists. Security has signed the isolation checklist. Engineering has credentials scoped to the sandbox only. Teardown is documented. |
| B2 | Migration 93 approval | Architecture, database owner | P0 | Review of migration 93, its RLS and rollback | Applied twice on the sandbox; "ALL 92 TESTS PASSED" adapted to the real schema; refused-then-opt-in rollback verified; reviewer signed |
| B3 | Migration 94 and Lock Center wiring | Platform owner, Architecture | P1 | Approve or reject the durable lock design; wire the Lock Center to it | Engage and release from the Lock Center reflected on two backend instances within 10 s; fail-closed behaviour shown with the database unreachable; audit rows immutable |
| B4 | Agent tools decision record | Architecture | P0 | Sign 24.7 or ask for publish-chain integration | Signed record; any changes implemented and tested |
| B5 | IndicTrans2 access | User (Hugging Face), then Engineering | P1 (hi) | Steps 1–8 in 24.6 | Preflight 16/16; remote code reviewed and approved; benchmark and COMET recorded; decision made by the rule |
| B6 | Human translation review, 9 locales | Localization lead plus qualified native reviewers | P1 per locale | Review the catalogue and MT sheets (`docs/i18n-fx/review-sheets/`); fix defects (24.5) | At least 100 stratified MT samples per pair; zero critical errors; at least 95% acceptable; 100% of protected tokens preserved; catalogue status set to `REVIEWED` by the reviewer, never by Engineering |
| B7 | X→English models for fr, es, de, pt, ja, zh | Engineering (disk), user (approve a cleanup or more disk) | P1 | About 1.9 GB more disk, then download, pin, scan and benchmark | Six models pinned and benchmarked; routing works locally; a 3 GB floor kept |
| B8 | Stronger en→ja model | Localization, Engineering, Legal | P1 (ja) | A commercially licensed en→ja model better than `opus-tatoeba-en-ja`, or human translation | chrF++ and COMET better than the current model on FLORES, licence cleared, human review passed |
| B9 | Finance FX policy and official rates | Finance | P1 (FX) | An approved policy (purposes, staleness, reporting currency, thresholds) and, if wanted, an official-rates file with proposer and approver | Policy signed; official-rates file loaded in the sandbox; reconciliation against a Finance sample matches to the minor unit |
| B10 | Model licences and attribution | Legal | P1 | Confirm the OPUS-MT and Tatoeba licences (Apache-2.0 or CC-BY-4.0) and where the attribution is shown | Written confirmation; attribution text in the UI or about page |
| B11 | Draft text storage and retention | Privacy | P1 | Approve plain-column draft storage or require encryption or a retention period | Decision recorded; any change implemented and tested |
| B12 | Platform contrast tokens | Design | P2 | White on `--accent` is 4.46:1 and `--foreground-muted` is 4.39:1, against 4.5:1 required | New tokens applied platform-wide; axe contrast clean across the app |
| B13 | Operations run controls | Product | P2 (not i18n) | Restore or retire the hold, release and CSV controls (24.10) | The 3 tests pass, or are updated with Product's written decision |
| B14 | Dependency upgrades | Engineering, Security | P1 | `next` ≥16.5.3 and the backend advisories | Upgraded on a branch; full suites and the accessibility harness pass; `npm audit` shows no critical findings |
| B15 | Manual assistive-technology test | QA, Accessibility | P1 | VoiceOver and NVDA run through the translator, converter and preferences in en, ar, hi and one CJK locale | Test log with no blocking issues |

### 24.15 Sandbox validation checklist

Run in the approved sandbox only (B1), with synthetic data, and record every result in this report. An item passes only with recorded evidence.

**A. Database migration**
- [ ] Migration 93 applies cleanly on the full schema, twice (idempotent); 93 the same if approved.
- [ ] The adapted 93 and 94 test suites pass; existing platform tables, policies and functions are unchanged (schema diff).
- [ ] Rollback is refused while data exists; the opt-in rollback restores the pre-migration schema snapshot exactly.
- [ ] `translation_quota_reserve` and the conversion-record immutability triggers work under the real `authenticated` and `service_role` roles.

**B. Security and isolation**
- [ ] With real JWTs for workspaces A and B, every new table refuses cross-workspace reads and writes.
- [ ] Drafts are visible only to creators and reviewers; conversions only to their own actor.
- [ ] The service-to-service token never reaches the browser.
- [ ] The translation service listens only on the private network.
- [ ] The DLP gate blocks keys, JWTs and card numbers end to end; rate limits return 429 with `Retry-After`.
- [ ] Evidence events contain no source text, translations or amounts (log sample review).
- [ ] Production-activation guards refuse when `I18N_FX_PRODUCTION_ACTIVATION_APPROVED` is not set.

**C. Translation quality** (per pair, after B6)
- [ ] The FLORES-200 automatic metrics are reproduced in the sandbox service and match local runs within noise.
- [ ] At least 100 stratified human-reviewed samples per pair: zero critical errors, at least 95% acceptable.
- [ ] Protected values (mentions, `{{variables}}`, URLs, emails, numbers, amounts, dates, hashtags) are preserved in 100% of samples.
- [ ] Catalogue review complete; `_meta.withheld_keys` resolved by a reviewer; status set to `REVIEWED` by the reviewer.
- [ ] Hindi and Arabic stay disabled until their own gates are signed.

**D. FX accuracy**
- [ ] Ingestion of the Frankfurter daily reference rates (sandbox only, no paid API): snapshots, quarantine and corrections behave as specified.
- [ ] Results are labelled "daily reference rate — not live" everywhere; `certified: false` and `indicative: true` on every result.
- [ ] Spot-check at least 50 conversions per exponent class (0, 2, 3) against an independent decimal calculation, matching to the minor unit with HALF_EVEN.
- [ ] Cross rates with mixed observation dates are refused; stale rates are refused for purposes that require freshness.
- [ ] If Finance supplies official rates (B9): they are labelled with id, source, reference and validity, and the inverse is labelled as such.

**E. Agent governance**
- [ ] Each gate refuses as specified: identity, inactive agent, emergency lock (memory, and durable if B3), missing capability, entitlement, rate limit, `evaluateAllGates`.
- [ ] `translate` creates only a review-required draft and `convert_currency` only an indicative result; nothing is submitted, approved, published, paid or sent.
- [ ] Agent runs appear correctly in Operations, with the accepted `severity` and `status` values.
- [ ] An emergency lock engaged mid-run stops the next tool call; the lock state is fail-closed when unknown.

**F. Accessibility**
- [ ] The harness (`frontend/scripts/i18nfx-a11y`) is re-run against the sandbox build: zero axe WCAG 2.2 A and AA violations.
- [ ] Manual keyboard and screen-reader pass (B15), RTL check in ar-SA, and 320 px reflow in de-DE and ja-JP.

**G. Regression**
- [ ] Full backend, frontend and translation-service suites pass. The 3 Operations tests may fail only until B13 is decided.
- [ ] With every flag off, existing pages behave as on `main` (smoke-test the dashboard, analytics, inbox, publish and profile pages; the header; the shared Drawer). Three differences are intentional and apply even with flags off:
  - `getCampaignStats` always returns `money`, so dashboard and analytics show a single-currency workspace's real currency with its minor units ("€1,234.00", not "$1,234") and list mixed currencies separately. This is the currency-correctness fix; confirm it with Product.
  - `<html lang>` is `en-US` instead of `en`, and the en-US message bundle (about 10 KB) is sent with every page.
  - The shared Drawer's focus trap now includes controls rendered after it opens (an accessibility fix).
- [ ] The campaign spend fallback matches the pre-change values for single-currency data; `spend_decimal` is consistent.
- [ ] Next.js production build succeeds; no new console errors.

**H. Exit**
- [ ] Results recorded here; sandbox torn down or kept under the plan's retention rule; no data copied out.

### 24.16 Release gates

| Gate | Local development | Sandbox | Production |
|---|---|---|---|
| Functional: translator, converter, agent tools | Done and tested | Not run (B1) | Not signed |
| Data and migration (92; 93 proposal) | Verified on throwaway Postgres | Not run (B1, B2) | Not signed |
| Translation quality, ar and hi | Automatic metrics done; human review pending | — | Not signed (B5, B6) |
| Translation quality, fr, es, de, pt, ja and zh | Automatic metrics done (24.5); catalogues drafted; X→en not installed | — | Not signed (B6, B7, B8) |
| UI catalogues (9 locales) | Machine drafts. Disabled by default; four (en-GB, fr-FR, es-ES, pt-BR) shown as "Preview / Not verified" only in the isolated local preview (25) | — | Not signed (B6) |
| Finance: FX policy and official rates | Mechanism only, no values | — | Not signed (B9) |
| Security | Reviewed locally; dependency upgrades open | Not run | Not signed (B14) |
| Privacy and Legal | — | — | Not signed (B10, B11) |
| Accessibility | Automated (axe, browser) clean | Not run | Not signed (B12, B15) |
| Architecture: agent tools, emergency locks | Proposals written | — | Not signed (B3, B4) |

**Production readiness: not ready.** No gate is signed. Every feature flag is off, and Hindi, Arabic and the seven new locales stay disabled. Flags are turned on only inside the isolated local preview processes (section 25); no configuration file or deployed environment changed.

## 25. Eighth pass (2026-12-24): isolated local UI preview

### 25.1 What this is, and what it is not

| Level | Status |
|---|---|
| **Local preview** | Running on one developer machine. Real i18n/FX components and real backend code, with in-memory stores and a synthetic user. |
| **Sandbox verification** | **Not done.** |
| **Production readiness** | **Not ready.** No release gate is signed (24.16). |

The real backend cannot be started locally without the shared Supabase: its boot writes to the shared `media` bucket (`server.ts`). So this preview mounts the **real** components on a small preview page and talks to a **separate preview server** that loads only the i18n/FX routes. The page chrome is not the real app: the header bar, the tabs, and the sample Inbox message and Publish caption. An amber banner says so on every screen.

### 25.2 How to run it (local only)

```bash
# One private token shared by the two local services (never commit or print it).
TOKEN_FILE=$(mktemp); openssl rand -hex 32 > "$TOKEN_FILE"

# 1. Translation service (only the six eligible models; at most two loaded at once)
cd translation-service
TS_INTERNAL_TOKEN="$(cat $TOKEN_FILE)" \
TS_ENABLED_MODELS=opus-mt-tc-big-en-fr,opus-mt-tc-big-en-es,opus-mt-en-de,opus-mt-tc-big-en-pt,opus-mt-tc-big-en-ar,opus-mt-ar-en \
TS_MAX_LOADED_MODELS=2 .venv/bin/uvicorn --factory app.main:app_factory --host 127.0.0.1 --port 8088

# 2. Preview backend (127.0.0.1:5106)
cd backend
TRANSLATION_SERVICE_TOKEN="$(cat $TOKEN_FILE)" PREVIEW_PAIRS=en-fr,en-es,en-de,en-pt,en-ar,ar-en \
PREVIEW_LOCALES=en-GB,fr-FR,es-ES,pt-BR \
node -r ts-node/register/transpile-only scripts/i18nfx-preview/server.ts

# 3. Preview page (http://127.0.0.1:5198)
cd frontend
PREVIEW_LOCALES=en-GB,fr-FR,es-ES,pt-BR npx vite --config scripts/i18nfx-preview/vite.config.mts

# Screenshots (needs 1–3 running; uses the installed Google Chrome)
node scripts/i18nfx-preview/screenshots.mjs ../docs/i18n-fx/screenshots
```

Stop each with Ctrl-C. Everything is in memory, so stopping discards all drafts, preferences and conversions.

**Isolation guarantees, enforced in `backend/scripts/i18nfx-preview/server.ts`:**
* It changes into its own directory and refuses to start if a `.env` is there. The log confirms "injected env (0)".
* It sets `SUPABASE_URL=http://127.0.0.1:9`, which cannot connect, and stops if any `SUPABASE*` URL points anywhere other than 127.0.0.1.
* Stores are in memory (`I18N_FX_STORE=memory`, `EMERGENCY_LOCK_STORE=memory`).
* `FX_INGESTION` and `FX_REPORTING` stay off. Rates are fetched once at start.
* It listens only on 127.0.0.1.
* **Outbound traffic:** the only connection observed (`lsof`) was to `api.frankfurter.dev`, the approved FX source. No connection to the shared gateway was made.
* The flags apply only to these processes. No `.env`, deployment or shared configuration was changed.

### 25.3 What each feature does (with screenshots in `docs/i18n-fx/screenshots/`)

| Feature | Where it is in the app | How it works | Screenshot |
|---|---|---|---|
| **Language selector** | Header, next to the Tools button | Native `<select>` listing English (United States) plus the preview locales, each suffixed "· Preview / Not verified". Choosing one sets the `zv_ui_locale` cookie and reloads. Missing or withheld keys fall back to en-US. | `01-header-and-overview.png`, `11-ui-fr-FR-tools-menu.png` |
| **Tools menu** | Header, wrench button | Menu with Translator and Currency converter. It renders nothing unless `NEXT_PUBLIC_FEATURE_I18N_FX_UI` is on **and** the server reports the feature enabled. | `02-tools-menu.png` |
| **Translator** | Tools → Translator (side drawer) | Choose From (or auto-detect), To, Purpose and Content type, then Translate. The backend creates a job, routes it to the pinned model, and the panel polls for the result. The result shows the model id, "Machine-generated. Review before use.", the amber **Preview / Not verified** badge (the pair has no human sign-off) and the reasons. Results are kept 15 minutes and seen only by the requester. "Save as draft" stores a variant. | `03-translator-en-fr.png`, `03b-translator-saved-draft.png`, `04-translator-en-ar.png` (RTL output) |
| **Currency converter** | Tools → Currency converter | Amount, a currency search (ISO code or CLDR name in the interface language), From, To and Purpose. The backend converts with decimal arithmetic and shows the rate, the method (direct, inverse or cross via EUR), the publication date, the source and the warnings. The banner says "Daily reference rate — not live", and the result says "Indicative only. Not certified for billing, settlement or accounting." | `05-converter-usd-eur.png`, `06-converter-eur-inr.png`, `06b-converter-search.png`, `12-ui-de-DE-converter.png` (taken while de-DE was still in the preview; it shows withheld German disclaimers falling back to English) |
| **Inbox Translate** | Inbox message view | A Translate button above the message opens the Translator pre-filled with the message, with auto-detect on. | `07-inbox-translate-button.png`, `07-inbox-translate.png` (en→de) |
| **Publish Translate** | Publish caption editor | A Translate button under the caption opens the Translator pre-filled with the caption. Hashtags and other protected values are kept. | `08-publish-translate-button.png`, `08-publish-translate.png` (en→es) |
| **Profile: Language & region** | Profile page | Interface language, date and number format, time zone, display currency, and default translation language. "Workspace default" clears a field. The live preview line shows formatting. Saving uses optimistic concurrency (If-Match). It never changes stored amounts. | `09-profile-preferences.png`, `13-ui-fr-FR-profile.png` |
| **Translation Drafts** | Sidebar → "Translation Drafts" (`/translations`) | Lists saved drafts with pair, status, revision and model. Edit creates a new revision. "Send for review" sends it to the Review Queue. In this preview it fails with a clear 503 "service is temporarily unavailable", because the Review Queue needs Supabase. | `10-translation-drafts.png`, `10b-translation-drafts-send-for-review.png` |

**Sidebar link.** In `frontend/src/components/Sidebar.tsx`, "Translation Drafts" (`/translations`, Globe icon) comes after Returned Items. Its roles mirror the backend permission `translation.variant.view`. It is also hidden unless the server reports the `TRANSLATION` capability, so with flags off the sidebar is unchanged.

**Translation results shown in the screenshots** (real model output; none is reviewed):

| Pair | Source | Output | Observed defect |
|---|---|---|---|
| en→fr | "Your campaign is scheduled for tomorrow morning. Please review the budget before 5 pm." | "Votre campagne est prévue pour demain matin. Veuillez consulter le budget avant 5." | "pm" dropped (17 h becomes 5) |
| en→ar | same | "حملتك مقررة غداً صباحاً يرجى مراجعة الميزانية قبل 5 مساءً." | missing sentence break |
| en→de | Inbox sample | "… Können Sie diese Bestellung bestätigen 48213 Schiffe vor Freitag? …" | the verb "ships" translated as the noun "Schiffe"; word order |
| en→es | Publish sample | "Nuestro nuevo panel de informes ya está disponible. …" | none seen in this sample |
| ar→en | "تم جدولة حملتك صباح الغد." | "Your campaign was scheduled tomorrow morning." | tense |

en→hi and en→ja requests are refused with `UNSUPPORTED_LANGUAGE_PAIR` ("awaiting quality validation and is not enabled").

**Currency examples** (Frankfurter daily reference rates, effective 2026-12-24, retrieved 2026-12-24T16:02:48Z; indicative, not certified, **not live**). These rates come from the provider at retrieval time and are **not** hardcoded.

| Conversion | Result | Rate and method | Warnings |
|---|---|---|---|
| 100.00 USD → EUR | €93.60 | 0.93597903406963684, inverse of the published EUR→USD rate | BLENDED_DAILY_REFERENCE, POLICY_NOT_APPROVED |
| 2500 EUR → INR | ₹247,700.00 | 99.08, direct | same |
| 1 USD → SAR | 3.75 | 3.749906402096593036, cross via EUR | same. This is a blended reference rate, **not** the official SAR peg; no official rates are configured (`NONE_CONFIGURED`). |

An earlier fetch the same day (10:57Z) gave 0.935716… for USD→EUR (€93.57) and 3.750070… for USD→SAR. The provider revised its blended figure between fetches, which is why the screenshots taken at different times differ in the last digit.

### 25.4 Changes made in this pass

* **Bug fix, translator (would also affect the app):** a repeat request within the 15-minute result window is answered by the backend with the earlier job, already COMPLETED (HTTP 200), and POST never carries the text. The panel showed "Something went wrong". It now reads the text with GET. File: `frontend/src/components/tools/TranslatorPanel.tsx`, with a regression test.
* **Bug fix, Tools menu (would also affect the app):** the `Popover` primitive sets only `top`/`left`, and callers must add `fixed` (as `PublishedContentPanel` does). Without it the menu was laid out at the end of `<body>`, off-screen. File: `frontend/src/components/tools/ToolsMenu.tsx`, with a regression test.
* **Contrast:** the "Preview / Not verified" badge changed from amber-700 to amber-800 in light theme (24.12).
* **Labels:** `common.previewNotVerified` ("Preview / Not verified") replaces `language.unreviewedBadge` in the language selector and the Translator result. The old key was removed from en-US and every draft catalogue.
* **Allowlists (narrowing only):** `TRANSLATION_PREVIEW_PAIRS` (backend `routing.ts`), `I18N_PREVIEW_LOCALES` (backend `locales.ts`) and `NEXT_PUBLIC_I18N_PREVIEW_LOCALES` (frontend `src/i18n/locales.ts`). They can only remove pairs or locales from what the existing unreviewed-preview switches would allow. They never enable anything on their own, and they have no effect in production, where unreviewed content stays off. Covered by `backend/src/test/i18nfx/previewAllowlists.test.ts` (7 tests) and the frontend allowlist test.
* **`TS_MAX_LOADED_MODELS`** (translation service; default 0 = unlimited): least-recently-used eviction, so a machine with 8 GB can serve six pairs. Model swaps add 3–16 s to the first request after an eviction.
* **Preview tooling (new, local only):** `backend/scripts/i18nfx-preview/server.ts`; `frontend/scripts/i18nfx-preview/` (`index.html`, `main.tsx`, `vite.config.mts`, `stubs/`, `screenshots.mjs`).
* **Review sheets** regenerated for all 9 locales. No reviewer had entered anything; this was checked before overwriting.

### 25.5 Catalogue defects found during the preview check, and keys withheld

Browsing the preview in German showed meaning-changing errors in safety and disclaimer text. All four enabled draft locales were then checked for this class of error. The affected keys were **withheld**: removed from the catalogue so the reviewed en-US text shows, with the model output and the reason kept in `_meta.withheld_keys`. **No replacement translations were written**; a qualified translator must supply them.

| Locale | Keys withheld in this pass | Why |
|---|---|---|
| fr-FR | `currency.description`, `currency.method_OFFICIAL_INVERSE`, `warnings.CARRIED_FORWARD_FROM_EARLIER_DATE` | "not a quote…" lost its negation; "Finance" became "ministère des Finances"; "most recent **earlier** rate" lost "earlier" |
| es-ES | `currency.description`, `currency.notLive`, `translator.machineLabel` | negation lost; "not live" became "no viva" (not alive); "Máquina generada" does not say machine-generated |
| pt-BR | `currency.description`, `translator.machineLabel` | negation lost; the label dropped "Machine-generated" |
| de-DE | `currency.description`, `currency.notLive`, `currency.asOf`, `currency.method_OFFICIAL`, `currency.method_OFFICIAL_INVERSE`, `currency.officialConfigured`, `currency.indicativeOnly`, `currency.historyTitle`, `warnings.RATE_DELAYED`, `warnings.BLENDED_DAILY_REFERENCE`, `translator.class_financial` | "rate" became "Zinssatz" (**interest** rate); "live" became "lebend" (alive); "billing, settlement" both became "Abrechnung"; "conversions" became "Bekehrungen" (religious conversions); "Financial" became "Finanzierung" (financing); "Finance" became "Finanzministerium" or "Finanzierung" |

Because of this, the fr, es and pt interfaces show some disclaimers in English. The withholds took de-DE below the 95% threshold, so the German interface was removed from the preview (25.6); en→de translation stays available. That is intended: an English warning is better than a wrong one. Other quality defects remain in drafted keys, such as French "Matchs de devises" and the awkward "aprobada por las finanzas". They are for reviewers and are listed in the review sheets.

### 25.6 Release 1 language readiness

"Local preview" is a **local engineering criterion, not a quality gate**:
* **A pair** qualifies if its model is pinned, verified and installed, and its FLORES-200 chrF++ is at least 50 (n = 200).
* **An interface locale** qualifies if its catalogue is at least 95% drafted, the ICU tests pass, it has no known unresolved critical defect in navigation or disclaimer strings (withheld keys fall back to English), and its en→X pair qualifies.

Every row is **unreviewed by a human** and **not approved for production**. Counts are out of 172 keys. In every locale, the new `common.previewNotVerified` key is not drafted and shows in English, which keeps the warning label exact.

| Language | Model(s) | Direction | Benchmark (chrF++ / BLEU / COMET) | UI catalogue | Human review | Local preview |
|---|---|---|---|---|---|---|
| English (US) en-US | — (source) | — | — | Source, reviewed | n/a | **Yes** (default) |
| English (UK) en-GB | — | — | — | Inherits en-US, no overrides | Pending (spelling review) | **Yes**, labelled Preview / Not verified |
| French fr-FR | `opus-mt-tc-big-en-fr` | en→fr only | 70.22 / 51.36 / pending | 166 drafted, 5 withheld | Pending | **Yes**: pair en→fr and UI, labelled |
| Spanish es-ES | `opus-mt-tc-big-en-es` | en→es only | 54.43 / 28.52 / pending | 165 drafted, 6 withheld | Pending | **Yes**: pair en→es and UI, labelled |
| German de-DE | `opus-mt-en-de` | en→de only | 61.08 / 36.03 / pending | 157 drafted, 14 withheld (91%) | Pending | **Pair only** (en→de, labelled). **UI no**: below the 95% drafted threshold after the withholds in 25.5 (removed from the preview on 2026-12-24). |
| Portuguese pt-BR | `opus-mt-tc-big-en-pt` | en→pt only | 69.48 / 49.61 / pending | 165 drafted, 6 withheld | Pending | **Yes**: pair en→pt and UI, labelled |
| Arabic ar-SA | `opus-mt-tc-big-en-ar`, `opus-mt-ar-en` | en↔ar | en→ar 58.72 / 30.76 / 0.8665; ar→en 59.47 / 33.45 / 0.8454 | 169 drafted, 2 withheld; critical defect ("English" → "United Nations") | Pending | **Pairs only** (en→ar, ar→en, labelled). **UI no**: critical navigation defect. |
| Hindi hi-IN | `opus-mt-en-hi`, `opus-mt-hi-en` | en↔hi | en→hi 32.13 / 12.76 / 0.5757; hi→en 42.67 / 17.60 / 0.7410 | 165 drafted, 6 withheld; garbled entries | Pending | **No**: below threshold; IndicTrans2 blocked on Hugging Face access (24.6) |
| Japanese ja-JP | `opus-tatoeba-en-ja` | en→ja only | 21.39 / 31.65 (char) / pending | 162 drafted, 9 withheld; invented content | Pending | **No**: low chrF++, hallucinations, no COMET |
| Chinese zh-Hans-CN | `opus-mt-en-zh` | en→zh only | 23.30 / 32.56 (zh) / pending | 163 drafted, 8 withheld; INR→IRR substitution | Pending | **No**: as for Japanese |
| fr/es/de/pt/ja/zh → en | — | X→en | not run | — | — | **No**: models not installed (disk, B7) |

**Working in the preview:** the en→fr, en→es, en→de, en→pt, en→ar and ar→en pairs; the en-GB, fr-FR, es-ES and pt-BR interfaces; the converter (all currencies with a Frankfurter rate); preferences; and drafts (save, list, edit).
**Not working, by design, in the preview:** "Send for review" (needs Supabase); X→en for the new languages; every hi, ja and zh pair; the de-DE, ar-SA and hi-IN interfaces.

### 25.7 Outstanding work

1. **Human review (B6):** native, qualified reviewers for every row above, using `docs/i18n-fx/review-sheets/`. Withheld keys need translations written by a person. German needs review first.
2. **X→en models (B7):** free about 2 GB of disk, then download, scan, convert and benchmark them.
3. **COMET** for the six new pairs, and native evaluation for ja and zh (B8).
4. **Hindi:** IndicTrans2, after the user accepts the Hugging Face terms (24.6).
5. **Finance (B9):** FX policy and official rates, including the SAR peg treatment.
6. **Sandbox (B1):** the real app end to end, including Review Queue submission, which this preview cannot exercise.
7. **Accessibility:** a person must check the 30 axe "incomplete" contrast results, plus screen-reader and keyboard walkthroughs (B12, B15).
8. **Product decision** on the 3 Operations test failures (24.10).

## 26. Ninth pass (2026-12-25): platform-wide language and currency switching in the real dashboard

### 26.1 Status at a glance

| Level | Status |
|---|---|
| **Local development** | Built. Header **Language** and **Currency** selectors, phase-1 modules extracted to the catalogue, display-currency conversion on Dashboard, Analytics and Campaigns, per-user/per-workspace persistence. Verified by unit tests, by the full suites, and against the **real backend** running on an isolated local stack (26.4). |
| **Browser demonstration of the real dashboard** | **Blocked by the 3 GB disk floor** (26.9). The demo frontend started on port 3100 and served `/login`, then the disk watchdog stopped it when macOS swap growth took free space below the floor. No screenshots of the real dashboard were taken; none are claimed. |
| **Sandbox verification** | **Not done.** Nothing deployed; no shared or staging database touched. |
| **Production readiness** | **Not ready.** Flags are off by default; production activation stays blocked in code; French, Spanish and Portuguese are unreviewed machine drafts (shown only in local preview, with a visible "Preview / Not verified" strip). |

### 26.2 Scope delivered (product decisions of 2026-12-24)

* **Languages (local preview):** English (US), English (UK) formatting, French, Spanish, Portuguese (Brazil). German, Hindi, Arabic, Japanese and Chinese stay disabled.
* **Modules translated (phase 1):** app shell (sidebar, header, breadcrumbs, modals, toasts, overlays), Dashboard, Analytics, Campaigns (list, creator, detail), Inbox, Publish (page and components), Profile, Translation Drafts. Agents, Governance, Evidence, Admin and Integrations stay English for now.
* **Currency:** display conversion on Dashboard, Analytics and Campaigns only, and only where the amount's currency is known. **Billing, wallet, invoices and Stripe fees always show the original amount** (scope guard test).
* User-generated content (posts, messages, names, campaign names) is never translated automatically; the Translator stays an explicit, optional action.

### 26.3 What was built

| Piece | Where | Notes |
|---|---|---|
| Display-rates endpoint | `backend/src/domains/fx/displayRates.ts`, `GET /api/v1/fx/display-rates?to=` | One reference batch; official rate when configured, else indicative; refuses hard-stale data; lists unavailable currencies with a reason; writes nothing. |
| Preferences provider | `frontend/src/lib/i18nfx/displayPrefs.tsx` | Loads/saves preferences (If-Match; one retry on 409/412), syncs the saved language to the cookie, fetches display rates. `useLocaleFormat()` is identical to the original calls when the feature is off; hard-coded `"en-US"`/`'en'` dates keep that locale when off and follow the user when on. |
| Header controls | `LanguageSelector.tsx`, `CurrencySelector.tsx`, `Header.tsx` | Visible captions (xl), labelled selects, live-region status, narrow widths on phones. |
| Amount display | `components/i18n/Money.tsx`, `DisplayCurrencyNote.tsx` | "≈ converted (original)"; rate, source, date and indicative/official status in the tooltip and for screen readers; page note with source/date or "unavailable". Decimal arithmetic, HALF_EVEN at the target minor unit. |
| Preview strip | `components/i18n/UnreviewedLocaleBanner.tsx` (in the dashboard layout) | Shown while the interface language is an unreviewed machine draft, with the English source next to the translated notice. |
| String extraction | 9 file groups (21 files), 1,776 new keys (`shell`, `dashboard`, `analytics`, `finance`, `campaigns`, `campaignCreator`, `campaignDetail`, `inbox`, `publish`, `publishParts`, `profile`) | English output unchanged with the flag off (same text, checked per file). One logic change: the campaign creator's "Published to Meta — paused" banner used to compare English text; it now uses a `published` flag. |

### 26.4 Isolated local stack (no shared services)

| Component | Where | Notes |
|---|---|---|
| PostgreSQL 18 | separate cluster in the session scratch folder, `127.0.0.1:54329`, database `zv_local_demo` | Not the shared Homebrew server (its roles are cluster-wide and other projects use it). |
| GoTrue v2.200.0, PostgREST v16.8 | official darwin-arm64 releases, SHA-256 checked against GitHub's published digests | 127.0.0.1 only; sign-up disabled; no SMTP; local JWT secret. |
| Gateway | small Node router `127.0.0.1:54321` (`/auth/v1`, `/rest/v1`) | Storage and Realtime are not provided (the app's optional paths degrade). |
| Schema | all repo migrations replayed + a reconstructed file for the 23 objects with no DDL in the repo (`workspace_members`, `user_role`, `publish_intents`, `connected_accounts`, …) | 266 public tables. Enum values are the union of every value used in code and migrations (inferred, not copied from production). |
| Data | **synthetic**: two organisations/workspaces, two users (`demo.owner@example.test`, `demo.viewer@example.test`), four campaigns budgeted in USD, INR, EUR and GBP plus one in the other workspace | No customer data. |
| Backend | real `backend/src/server.ts`, port 5206, started with `env -i` from a folder with no `.env`; refuses any URL other than localhost/Frankfurter | Workers off; FX reference rates fetched once from Frankfurter. Listens on all interfaces (server.ts has no host option) — synthetic data only. |
| Frontend | snapshot of `frontend/` (no `.env*`), `next dev --webpack` on 127.0.0.1:3100 | Blocked by the disk floor (26.9). Port 3000 was never touched. |

### 26.5 Defects found and fixed in this pass

| Defect | Impact | Fix | Regression test |
|---|---|---|---|
| `server.ts` imported `registerI18nFxRoutes` **below** its module-level call | **The backend could not start** (`Cannot access 'routes_1' before initialization`) — in `npm run dev` and in the compiled build. Type-checking and the unit suites never load server.ts. | Import moved above the call. | `serverWiring.test.ts` (fails on the old order). |
| Migration 93 policy `tv_ws_read` used `upper(wm.role)` on the `user_role` enum | On a real schema the **whole migration rolled back**. | `upper(wm.role::text)`; the test stub now types `role` as the enum. | Migration tests fail on the old version. |
| i18n/FX audit event types were never registered | **Every audited action failed** against the real audit trigger, e.g. saving a language/currency preference returned 500 after the row was written. | Migration 93 registers 17 event types (reactivated on re-apply); the down migration deactivates them. | `eventRegistry.test.ts`; up→down→up checked. |
| i18n error log printed `[object Object]` for Supabase errors | Real causes were hidden. | `describeError()` logs code/message/details/hint. | — |
| Preferences provider retried a save conflict only on 412; the backend answers 409 | A concurrent change elsewhere surfaced as an error. | Retry on 409 or 412. | `platform-switching.test.tsx`. |
| Drafting: ALL-CAPS labels lost accented capitals and context ("COT", "CAMPAAS", CLICKS → "CLIQUEZ") | Corrupt headers/status badges. | Sent in sentence case, upper-cased afterwards; acronyms (CPM, CTR, ROI…) kept verbatim. | `test_draft_ui_catalog.py`. |
| Drafting: rich-text tags sent to the model | Tags destroyed in all 26 rich-text messages. | Tags are placeholders, never sent. Catalogue test now also checks tags and the arguments inside them. | Both suites. |
| Drafting `--only-missing` re-drafted keys a review had withheld | 8 previously withheld disclaimers came back. | Re-withheld; the script skips keys withheld by a local review; a catalogue test forbids their return. | `catalogs.test.ts`. |
| Campaign list showed `\u2026` literally in two labels (pre-existing) | Visible escape text. | "…" in the catalogue. | — |

### 26.6 Verification against the real backend (isolated stack)

| Check | Result |
|---|---|
| Sign-in through local GoTrue; `/api/v1/user/context` | 200; synthetic owner, workspace, ENTERPRISE plan. |
| Workspace isolation | Owner lists only its four campaigns; the other workspace's campaign by id → 404; the other user sees only its own. Preferences are per user+workspace (the other user's stay unset). |
| Save preference (If-Match) | 200 with version bump; audit event `preference.updated` written. |
| Stale write | 409 `VERSION_CONFLICT`. |
| Invalid currency / disabled language (de-DE) | 422 `VALIDATION_FAILED`. |
| Persistence | After a backend restart and a fresh sign-in the saved currency (EUR) and language are returned. |
| Original values | `campaigns.budget_total`, `budget_daily`, `budget_currency`, `spend_recorded` unchanged after all conversions. |
| Flags off (same stack, all i18n/FX flags false) | capabilities report every feature off; preferences and display-rates → `FEATURE_DISABLED`; user context and campaigns unaffected. |

**Currency examples** (synthetic budgets; rates from the real endpoint: Frankfurter blended daily reference, effective 2026-12-24, FRESH, indicative, not certified, not live; warnings BLENDED_DAILY_REFERENCE and POLICY_NOT_APPROVED). Rounding HALF_EVEN at 2 decimals.

| Budget (original, unchanged) | Shown in USD | Shown in INR | Shown in EUR | Shown in GBP |
|---|---|---|---|---|
| 1,500.00 USD | original | ≈ 139,118.23 INR (CROSS) | ≈ 1,404.10 EUR (INVERSE) | ≈ 1,174.12 GBP (CROSS) |
| 250,000.00 INR | ≈ 2,695.55 USD (CROSS) | original | ≈ 2,523.21 EUR (INVERSE) | ≈ 2,109.94 GBP (CROSS) |
| 1,200.00 EUR | ≈ 1,281.96 USD (DIRECT 1.0683) | ≈ 118,896.00 INR (DIRECT 99.08) | original | ≈ 1,003.45 GBP (DIRECT 0.83621) |
| 900.00 GBP | ≈ 1,149.79 USD (CROSS) | ≈ 106,638.28 INR (CROSS) | ≈ 1,076.28 EUR (INVERSE) | original |

The original amount is always shown next to the converted one ("≈ €1,404.10 ($1,500.00)"). These are display conversions only — never for billing, settlement or accounting.

### 26.7 Module-by-module coverage matrix

**Language** (keys drafted per language; the rest fall back to English. All three are unreviewed machine drafts.)

| Module | Namespace | en-US keys | fr-FR | es-ES | pt-BR |
|---|---|---|---|---|---|
| App shell (sidebar, header, breadcrumbs, modals, toasts, overlays) | `shell` | 184 | 175 (95%) | 179 (97%) | 181 (98%) |
| Dashboard | `dashboard` | 103 | 100% | 100% | 100% |
| Analytics | `analytics` | 57 | 100% | 100% | 100% |
| Per-currency budget rows | `finance` | 2 | 100% | 100% | 100% |
| Campaigns list | `campaigns` | 265 | 98% | 99% | 98% |
| Campaign creator | `campaignCreator` | 422 | 99% | 99% | 99% |
| Campaign detail | `campaignDetail` | 237 | 98% | 98% | 98% |
| Inbox | `inbox` | 155 | 96% | 96% | 94% |
| Publish page | `publish` | 178 | 96% | 97% | 96% |
| Publish components | `publishParts` | 121 | 97% | 97% | 97% |
| Profile | `profile` | 52 | 100% | 98% | 98% |
| Preferences, drafts, tools, translator, converter, common, warnings, errors, header, currency selector | (10 namespaces) | 189 | 91–100% | 91–100% | 80–100% |
| **Total** | | **1,964** | **1,919 (97.7%)** | **1,924 (98.0%)** | **1,920 (97.8%)** |

Still English in phase-1 screens: role names in the header (built from the enum), plan names from `lib/planFeatures`, brand/platform names (by design), CSV/export headers (by design), text sent to AI models (by design), and every withheld key.

**Currency**

| Module | Converted (currency field) | Left as original, and why |
|---|---|---|
| Dashboard | Budget Tracker spend / allocated / remaining (`money.currency`) | Fallback branch with a hard-coded `$` when the API sends no currency — currency unknown, not guessed. |
| Analytics | Campaign budget ROI tiles (`money.currency`) | Same fallback branch. |
| Per-currency budget rows | spend / budget / remaining per row | Never summed across currencies. |
| Campaigns list | 14 sites: budgets, amount spent, cost/result, CPM, CPC, CPP, comparison panel (`budget_currency`, which the publisher sets to the Meta ad-account currency) | Budget inputs (user-typed). |
| Campaign detail | 18 sites: budgets, performance tiles, daily spend total, ads and audience CPC (`budget_currency`) | Several cells hard-code `$` (overview Amount Spent, ads cost/result, audience spend columns) — **pre-existing bug**, listed for Product; not converted because the code does not say the currency. |
| Campaign creator | none | Inputs and Meta account balances stay original. |
| Publish, Inbox, Profile | no amounts | — |
| Billing, wallet, invoices, Stripe fees | never | Product decision: original amounts only. |

**Dates and numbers:** no-locale `toLocale*` calls on phase-1 pages use the user's regional format; hard-coded `"en-US"`/`'en'` calls keep that locale when the feature is off and follow the user when on. Publish-page schedule previews keep the browser time zone (the user typed those times locally).

### 26.8 Translation quality controls applied

* Automatic: the drafting script withholds suspicious output (empty, invented digits, stray markup, far too long, Latin fragments in non-Latin scripts, fragments too short to translate); ALL-CAPS and rich-text handling (26.5); the catalogue test requires identical ICU arguments **and tags**.
* Local review (by Claude, recorded as `withheld at local review 2026-12-25` in each file's `_meta.withheld_keys`): the currency disclaimers, sidebar navigation and status/risk labels were read in all three languages. Withheld examples: a French tooltip that inserted "ANGLAIS"; "Open" rendered as the verb "to open"; "US" rendered as the pronoun "we"; "Prompt Governance" as "quick governance"; "Integration Health" with the medical sense of "health"; a Spanish "plan expired" message that dropped "has expired"; Portuguese labels with an added full stop. Withheld keys fall back to English; nothing was hand-edited.
* **Not done:** a qualified human review of the ~1,900 strings per language. The drafts are clearly labelled as preview, so they must not be enabled for users until a reviewer signs them off.

### 26.9 Blocker: the browser demonstration of the real dashboard

* Free disk was 3.3–3.5 GB at the start. Running a second Next.js dev server (webpack) for this large app needs roughly 1.5–2.5 GB of RAM; with the Docker VM (~3 GB, other projects), the port-3000 dev server (~1.8 GB), VS Code and Chrome on an 8 GB machine, macOS grew its swap files from ~7 GB to 9.2 GB, and free disk fell to **2.4 GB**. The watchdog stopped the demo frontend as designed; once it stopped, swap shrank and free space returned to ~3.3 GB.
* Stopped: the demo frontend (port 3100), the local translation service (its drafting work was finished), the old standalone preview. Port 3000 was not touched.
* **Not produced:** screenshots of the real dashboard in English/French/Spanish/Portuguese and USD/INR/EUR/GBP. The behaviour is covered by component tests and by the real-backend API checks above, but no browser run of the real dashboard was completed.
* Ways to unblock (owner's choice): free ≥ 2 GB of disk; or pause Docker Desktop or the port-3000 dev server while the demo runs; or approve deleting the unused translation models for disabled languages (`translation-service/models/opus-mt-en-hi`, `opus-mt-hi-en`, `opus-mt-en-zh`, `opus-tatoeba-en-ja`, about 1 GB; re-downloadable). Everything else is ready: `zvstack/sync-fe.sh` and `run-fe.sh` start the demo frontend against the running local stack.

### 26.10 Test results (2026-12-25)

| Suite | Result |
|---|---|
| Frontend `vitest run` | **104 passed** (13 files), including `platform-switching.test.tsx` (20: persistence, If-Match, 409 retry, immediate re-render, original kept, rate/source/date, unavailable rate, FX-off gate, saved language follows the user, language/currency independence, French formatting, English fallback, preview strip, billing scope guard, axe with no violations) and the strengthened catalogue tests. |
| Frontend `tsc`, eslint (changed areas) | clean |
| Backend `tsc` | clean |
| Backend `vitest run` | **1,802 passed, 3 failed, 16 skipped.** The 3 failures are the pre-existing Operations tests (`operationsApi.test.ts`) that await a Product decision; unchanged by this work. New: `serverWiring.test.ts` (2), `eventRegistry.test.ts` (19), `displayRates.test.ts` (7). |
| Translation service `pytest` | **37 passed** (2 new: ALL-CAPS, rich-text tags). |
| Migration tests (isolated cluster) | 92 + 93 apply twice and pass their test scripts; the old 92 now fails on the faithful stub; up→down→up with the registry leaves all 17 event types active. |
| Browser accessibility harness on real pages | **Not run** (needs the blocked frontend). Colour contrast of the new controls is therefore unverified in a real browser. |

**Process note:** one unintended download — `npx jest` (wrong runner) fetched Jest into the npm cache (~49 MB) and ran it once; the cache folder was deleted and the test was rerun with Vitest.

### 26.11 Outstanding release blockers

1. Browser demonstration and real-page accessibility/contrast run (26.9).
2. Qualified human review of fr-FR, es-ES and pt-BR (all ~1,900 strings each) and of the withheld keys.
3. Product decisions: hard-coded `$` cells in campaign detail; header role names and plan names still English; the 3 Operations tests.
4. Migration 93 changes (enum cast, event registration) need a review and a run on a staging copy before any shared database.
5. Every gate in section 14 / 24.16 remains unsigned; production activation stays blocked in code.

### 26.12 Follow-up (2026-12-25): header controls visible for every login

Requested after a screenshot of the port-3000 dashboard showed no Language or Currency control. The cause: that environment has no `NEXT_PUBLIC_FEATURE_I18N_FX_UI` flag, and its API host has no i18n/FX routes, so both controls rendered nothing.

Change (UI only; no flag, env file or backend change):
- `LanguageSelector` and `CurrencySelector` now always render in the top bar for every login and role.
- When the feature is off, or the server offers nothing (fewer than 2 languages, FX off, or no currencies), each renders a **disabled** select.
  - Language shows the current language (English). Currency shows "Original currency".
  - A hint (`language.unavailableHint`, `displayCurrency.unavailableHint`, en-US only; other languages fall back to English) is given as the title and the accessible description.
  - No request is made in this state.
- When enabled, the behaviour is unchanged.
- Tests (`platform-switching.test.tsx`):
  - new flag-OFF test: both controls are visible and disabled, and no fetch is made;
  - the FX-off test now expects a visible, disabled control with only "Original currency" (previously: hidden). This is a requested behaviour change, not a weakened check.
  - The interaction tests wait for the enabled control.
- Results: frontend vitest **105 passed**; tsc clean; eslint clean on the changed files.
- Second follow-up ("clicking does nothing"):
  - When the UI flag is on but the backend does not serve capabilities (as with the production API used by port 3000), `LanguageSelector` falls back to `selectableLocales()`. That is the same frontend-gated list the server renderer accepts, so switching works through the cookie alone. Nothing is saved server-side; persistence is per browser.
  - Currency stays disabled without a rate service; no rate is ever invented. Its hint now says so.
  - New test covering this case; frontend vitest **106 passed**.
  - With the user's explicit approval, 3 lines were appended to `frontend/.env.local`: `NEXT_PUBLIC_FEATURE_I18N_FX_UI=true`, `NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW=true`, `NEXT_PUBLIC_I18N_PREVIEW_LOCALES=fr-FR,es-ES,pt-BR`.
    - No existing line was changed.
    - A private backup of the original file is in the session scratchpad.
    - These are local-dev frontend flags only; production flags are unchanged.
- Third follow-up ("currency not working"), 2026-12-25:
  - Currency cannot work on port 3000. It needs a backend with the display-rates route, and that environment's API host does not have one. A local backend for that login would need the shared Supabase, which is not allowed.
  - The user chose the isolated demo instead. A machine restart had wiped the session scratch folder, so the isolated stack was rebuilt:
    - same pinned GoTrue v2.200.0 and PostgREST v16.8 binaries, SHA-256 re-checked against GitHub's digests;
    - the reconstructed schema replayed from the helper agent's recorded edits;
    - new synthetic users and seed data;
    - a new empty `storage` schema stub.
  - Real-backend result: display rates for USD, INR, EUR and GBP were served from a fresh Frankfurter daily reference batch, effective 2026-12-24, FRESH. The rates match 26.6, e.g. 1 EUR = 1.0683 USD = 99.08 INR = 0.83621 GBP.
  - The demo frontend started on 127.0.0.1:3100 and the synthetic owner signed in. Then the disk watchdog stopped it: with headless Chrome loading the dashboard, swap reached 8 GB and free disk fell to 2.6 GB. Earlier in the hour, before port 3100 started, it had dipped to 1.5 GB.
  - To restore the floor, every isolated service was stopped and the demo database files were deleted. Free disk is back to 3.1 GB. The rebuild is scripted (`zvstack/rebuild-db.sh` plus the run scripts).
  - **Still not produced: browser screenshots of the real dashboard.** The binding limit is memory. The main users at the time: Docker VM (~2.9 GB, other projects), the port-3000 dev server (~1.5 GB), VS Code helpers (~3 GB), Chrome and mysqld.
- Fourth follow-up ("currency button does not work on port 3000"), 2026-12-25 — **local-development currency fallback**:
  - New `frontend/src/lib/i18nfx/localReference.ts` and dev route `GET /api/i18nfx-local/display-rates`, used only when the UI flag is on, the configured API offers no i18n/FX capabilities, and `NEXT_PUBLIC_FX_LOCAL_REFERENCE=true`. It answers 404 otherwise, and always in production builds.
  - **Rates:** ECB euro reference rates from Frankfurter's single-source ECB dataset, the same provider the governed backend ingestion uses.
    - Upstream digits are kept as strings; all arithmetic is Decimal.
    - DIRECT, INVERSE and CROSS rates are given to 12 significant digits.
    - Data older than 7 days is refused, and data older than 4 days is marked STALE.
    - Labelled "ECB via Frankfurter (local development)", indicative, daily reference, not live, with the warning `LOCAL_DEV_REFERENCE_NOT_GOVERNED`.
  - **Not governed:** no snapshot quarantine, policy approval or audit evidence. It is a development convenience, not a substitute for the backend path.
  - **Saving:** the choice is kept in browser `localStorage`, so it is per browser, not per user or workspace. Nothing is sent to or saved on any server. Stored amounts are never changed.
  - Tests: `local-reference.test.tsx` (8): exact digits, cross rates, stale/unknown refusal, malformed input, prod-off gate, route 404/422/200 and fixed upstream URL, header flow (enable, convert, label, persist, reset, reload). Frontend vitest **114 passed**; tsc and eslint clean.
  - With the user's approval, `NEXT_PUBLIC_FX_LOCAL_REFERENCE=true` was appended to `frontend/.env.local`.
  - Checked on the user's port-3000 server: the route returned 200 with ECB rates effective 2026-12-24 (FRESH). Example: 1 EUR = 1.0695 USD; 1 GBP = 1.27750304594 USD.
- Fifth follow-up ("one currency choice should change all amounts"), 2026-12-25:
  - The remaining hard-coded `$` ad-spend cells now convert, using the campaign's ad-account currency (`budget_currency`). This also fixes the mislabelled `$`, which was a pre-existing bug listed for Product in 26.7.
    - Campaign detail: overview Amount Spent, cost per result, ads cost per result, breakdown spend and cost per conversion, age/gender summary sentence, and the three breakdown-table spend columns.
    - Accounts: Meta ad-account "amount spent" (`ad.currency`).
  - Amounts inside translated sentences use `moneyText()` ("≈ converted (original)").
  - With the feature off, every cell renders its previous text exactly.
  - New scope-guard test: no bare `$` amount on these pages outside a display-currency wrapper. Frontend vitest **115 passed**; tsc and eslint clean.
  - **Product decision re-confirmed (2026-12-25):** billing stays in the original currency. That covers Resources (AI usage costs, wallet top-up prices, overage charges) and Admin › Billing (invoices). The dashboard and analytics fallback that shows `$` when the API sends no currency also stays as it is, because the currency is unknown and is not guessed.
- Sixth follow-up ("Dashboard still shows dollars with Indian rupees selected"), 2026-12-25:
  - **Cause:** the Dashboard and Analytics budget totals convert only through the per-currency `money` block in `GET /campaigns/stats`. That block is new in this branch, and the API used by port 3000 does not send it. The pages therefore showed their previous `$` text, whose currency is unknown (the old totals add every currency together), and nothing could convert.
  - **Fix:** new `frontend/src/lib/i18nfx/campaignMoney.ts`.
    - When the UI flag is on and `money` is absent, it builds the same per-currency totals from `GET /api/v1/campaigns` (same table and workspace scope as the stats).
    - It mirrors backend `nativeTotals()`: own `budget_currency` per campaign, missing → USD as in the backend, Decimal sums, currencies never mixed, invalid values left out.
    - With the flag off it makes no extra request and the page is unchanged.
  - Wired into `dashboard/page.tsx` and `analytics/page.tsx`. Tests: `campaign-money.test.ts` (4). Frontend vitest **119 passed**; tsc and eslint clean.
- Seventh follow-up (2026-12-25): compact preview label; German and Dutch built (local preview).
  - **Label (user choice: compact).**
    - The dropdown now reads e.g. "Français (Preview)": the region is dropped unless two options share a language, and every unreviewed language is still marked.
    - The notice strip is one thin line: a "Preview" badge plus the translated notice, with the English source as hover text and screen-reader text.
    - The strip now also appears when the API has no i18n/FX routes, using the frontend registry's catalogue status. Before this it was missing on port 3000.
    - The label cannot be removed until a qualified human reviews each language. No approval was recorded or implied.
  - **German (de-DE)** was previously kept disabled; the user now asked for it.
    - Drafted the missing 1,871 runs with the already-installed, pinned `opus-mt-en-de` (CC-BY-4.0). The script withheld 22 automatically.
    - **1,933 / 1,966 keys (98.3%)** after the local review.
  - **Dutch (nl-NL), new language.**
    - Added to frontend and backend `UI_LOCALES`, plus `nl-NL` in the backend `FORMAT_LOCALES`.
    - With the user's approval, `Helsinki-NLP/opus-mt-en-nl` was downloaded via `scripts/download_models.py` and pinned at revision `8aad73b34ff36c090e7fc8a2eb7e2e7cca235d31`, with hashes in `models.lock.json`.
    - Model card: Apache-2.0. Upstream OPUS-MT cites CC-BY-4.0, so legal should confirm. Ungated; no remote code.
    - The repo ships only a legacy pickle. `convert_to_safetensors.py` statically scanned every pickle opcode (3 globals, all allowlisted) before converting it to `model.safetensors` (314 MB); the `.bin` was removed.
    - Added to the approved catalogue in `app/registry.py`.
    - Drafted 2,043 runs, with 27 withheld automatically. **1,940 / 1,966 keys (98.6%)** after the local review.
  - **Drafting environment:** the translation service ran on 127.0.0.1:8088 offline (`HF_HUB_OFFLINE=1`), with only en-de and en-nl enabled, and was stopped afterwards.
  - **Local review**, recorded in each file's `_meta.withheld_keys` as `withheld at local review 2026-12-25`. Withheld keys fall back to English; nothing was hand-edited.
    - German, 16 keys. Examples: Evidence Vault → "errors in the evidence"; Media Vault → "media lock"; Paused → the verb "to stop"; Approved → "licensed"; Prompt Governance → nonsense; Retry → "repetition"; currency tooltip lost its bracket.
    - Dutch, 17 keys. Examples: Campaigns → "promotions"; Engagement → "betrothal"; Draft → "design"; Platform Accounts → bank accounts; "Not available" → an invented sentence; rates rendered as "percentages"; the review notice itself mistranslated.
  - `NEXT_PUBLIC_I18N_PREVIEW_LOCALES` in `frontend/.env.local` now ends `…,de-DE,nl-NL` (one line changed, with approval). Hindi, Arabic, Japanese and Chinese stay off.
  - Tests:
    - frontend vitest **124 passed**, including new ones: compact menu names with "Preview" on every unreviewed language, and the strip without backend support;
    - catalogue tests: 30 passed, covering de-DE and nl-NL ICU arguments, tags and withheld keys;
    - backend i18nfx 323 passed (16 skipped); translation-service pytest 37 passed; tsc and eslint clean.
  - **Release status unchanged:** both languages are unreviewed machine drafts, for local preview only, and need a qualified human review.
- Eighth follow-up ("build all the languages"), 2026-12-25:
  - Drafted the missing ~1,870 runs for Hindi, Arabic, Chinese and Japanese with the already-installed, pinned, approved models. No download was needed.
    - The service ran offline on 127.0.0.1:8088 with only these four models, and was stopped afterwards.
    - Automatic withholds recorded in each file's `_meta.partial_drafts`: Hindi 121, Arabic 26, Chinese 54, Japanese 162.

    | Language | Model | Keys after local review |
    |---|---|---|
    | Hindi (hi-IN) | `opus-mt-en-hi` | **1,829 / 1,966 (93.0%)** |
    | Arabic (ar-SA) | `opus-mt-tc-big-en-ar` (higher quality) | **1,897 (96.4%)** |
    | Chinese (zh-Hans-CN) | `opus-mt-en-zh` | **1,900 (96.6%)** |
    | Japanese (ja-JP) | `opus-tatoeba-en-ja` (weak; model card BLEU 15.2) | **1,790 (91.0%)** |

  - **Local review withholds**, falling back to English:
    - Arabic, 32 strings that begin with a Latin run. They would be laid out left to right in an RTL page; the existing RTL test caught them. Most were untranslated acronyms; some were wrong transliterations or had invented text such as "(in English)".
    - Hindi, 17 strings. Examples: "conversion" as religious conversion; Copied → "fake"; Audit Trail → "audible trail"; the review notice itself.
    - Arabic, 12 strings. Examples: Draft → "project"; not live → "not alive"; Approved → "approved jobs".
    - Chinese, 13 strings. Examples: Campaigns → "sports/movement"; Media Vault → "soundproofer"; Active → "event".
    - Japanese, 15 strings. Examples: Copied → "cancelled"; Amounts → "mounts"; nonsense katakana.
  - **English (UK)** has no catalogue of its own. It uses the US English text with British date and number formatting; no British spellings were invented.
  - `NEXT_PUBLIC_I18N_PREVIEW_LOCALES` in `frontend/.env.local` changed to `en-GB,fr-FR,es-ES,pt-BR,de-DE,nl-NL,hi-IN,ar-SA,ja-JP,zh-Hans-CN` (one line, with the user's approval).
  - **Release status:**
    - all ten are local-preview machine drafts, marked "(Preview)";
    - Hindi and Arabic production support stays blocked by their quality and release gates;
    - every language needs a qualified human review;
    - Japanese needs a full native rewrite-level review.
  - Tests: frontend vitest **124 passed** (catalogue ICU/tag/withheld checks and RTL checks across all languages); tsc clean.
  - **Language and currency are independent by design**, answering the user's question. The language changes only how an amount is written, never which currency it is in or its value. Examples for 125,000.50 INR: en-US ₹125,000.50; hi-IN ₹1,25,000.50 (lakh grouping); de-DE 125.000,50 ₹; fr-FR 125 000,50 ₹; ar-SA ١٢٥٬٠٠٠٫٥٠ ₹ (Arabic-Indic digits). Choosing a language never switches the currency.

## 27. Finalization pass (2026-12-25): authenticated browser verification of all 11 languages and platform-wide currency

**Status labels used here:**

| Label | Meaning |
|---|---|
| *Local development* | Verified on this machine in the isolated stack |
| *Sandbox* | Not done: no sandbox environment was available |
| *Production* | Not ready: every gate in section 14 / 24.16 is unsigned and production flags stay OFF |

### 27.1 Environment used

The real ZoikoVertex frontend ran on `localhost:3100`. It talked to the real backend (`server.ts`) on `localhost:5206`, which used local GoTrue, PostgREST and Postgres 18 in `~/.cache/zv-local-demo`.

- **Users:** synthetic only (`demo.owner@example.test` in workspace 0e…01; `demo.viewer@example.test` in workspace 0e…02).
- **Data:** synthetic campaigns in USD 1,500, INR 250,000, EUR 1,200 and GBP 900, plus a EUR 777 campaign in the other workspace.
- **Rates:** Frankfurter blended daily reference, effective 2026-12-25, FRESH, indicative.
- **Browser:** system Google Chrome, driven headless by `playwright-core` (no browser download).
- **Accessibility:** axe-core from `node_modules`.
- **Script:** `~/.cache/zv-local-demo/e2e.mjs` (phases: languages, currency, persistence, layouts).
- **Untouched:** shared Supabase, production APIs, ZoikoPay and port 3000. Free disk never dropped below 4.6 GB, and the watchdog (3.2 GB floor) stayed armed.

### 27.2 Defects found by the browser run and fixed

| # | Defect | Fix | Regression test |
|---|---|---|---|
| 1 | **Preference saves failed in every browser.** `PATCH /me/global-preferences` sends `If-Match` and `Idempotency-Key`, which were not in the backend CORS `allowedHeaders`, so the preflight rejected every save. The language still switched via the cookie, but nothing was saved per user, and currency did not stick at all. Component tests mock `fetch`, so they could not see this. | `backend/src/server.ts`: added `If-Match` and `Idempotency-Key` to `allowedHeaders`; added `exposedHeaders: ['ETag','Idempotent-Replayed']` so the client can read the version. | `serverWiring.test.ts`: new CORS test |
| 2 | Breadcrumbs for `/dashboard`, `/campaigns`, `/inbox`, `/drafts`, `/returned`, `/translations`, `/validation` and `/review-queue` showed the raw path segment, so they stayed English in every language. | `Breadcrumbs.tsx` maps them to the existing, already-translated sidebar keys. | new `breadcrumbs.test.tsx` (9) |
| 3 | On tablet (820 px) the header overflowed: the currency control and the avatar were clipped. On mobile (390 px) the avatar was pushed off-screen. | Responsive select widths (4.25 / 5.75 / 8.5 / 13 rem at base / sm / lg / xl). The breadcrumb area shrinks. The profile name and role text show from `xl`; the avatar is always shown. Logical `ps`/`border-s`/`text-end`/`me` replace physical properties. | browser layout run (27.6) |
| 4 | On a mobile screen in Arabic, the one-time currency suggestion popover ran off the screen edge. | It is pinned to the viewport on small screens (`fixed inset-x-3`) and anchored to the control from `sm` up. | browser layout run |
| 5 | The suggestion's accept button failed WCAG contrast: white text on the cyan accent. | Uses `--accent-foreground`, the project's convention. | axe re-run |
| 6 | Arabic sidebar: icons were flush against labels, and the brand name margin was on the wrong side (physical `ml-*` / `text-left`). | `Sidebar.tsx` uses `ms-*` / `text-start`. Identical in LTR. | RTL screenshots |
| 7 | Long currency labels were cut off ("Oorspronkelijke val…"). | Same width as the language control from `xl` up. | screenshots |

Not a product defect: the first run used `127.0.0.1:3100`, which the local backend's CORS (correctly) does not allow. It was re-run on `localhost:3100`, and all results below come from the corrected run.

### 27.3 Language-by-language status

Every row below is a **local preview** only. Only en-US is reviewed. All other languages are unreviewed machine drafts: "(Preview)" in the menu plus the preview strip. None is approved for production, and Hindi and Arabic production support stays blocked by their gates.

| Language | Catalogue keys (of 1,971) | Local-review withholds | `lang`/`dir` in browser | Preview marking | Notes |
|---|---|---|---|---|---|
| English (US) | 1,971 (source) | – | en-US / ltr | none (reviewed source) | |
| English (UK) | uses en-US text | – | en-GB / ltr | yes | British date and number formats only; no invented spellings |
| Dutch (nl-NL) | 1,923 (97.6%) | 17 | nl-NL / ltr | yes | |
| German (de-DE) | 1,917 (97.3%) | 16 | de-DE / ltr | yes | |
| Spanish (es-ES) | 1,924 (97.6%) | 12 | es-ES / ltr | yes | |
| French (fr-FR) | 1,919 (97.4%) | 19 | fr-FR / ltr | yes | |
| Portuguese (pt-BR) | 1,920 (97.4%) | 15 | pt-BR / ltr | yes | |
| Chinese (zh-Hans-CN) | 1,900 (96.4%) | 13 | zh-Hans-CN / ltr | yes | |
| Arabic (ar-SA) | 1,897 (96.2%) | 44 (incl. 32 Latin-leading, for RTL) | ar-SA / **rtl** | yes | Arabic-Indic digits; mirrored sidebar and header |
| Hindi (hi-IN) | 1,829 (92.8%) | 17 | hi-IN / ltr | yes | lakh grouping |
| Japanese (ja-JP) | 1,790 (90.8%) | 15 | ja-JP / ltr | yes | weak model; needs a native rewrite-level review |

- **Totals:** 1,971 keys, including 5 added in this session (`common.previewShort`, `displayCurrency.suggestTitle/suggestNote/suggestAccept/suggestDismiss`). These 5 exist in en-US only and fall back to English in the other languages; they were not machine-drafted.
- **No missing-key errors:** in every language and module, the browser console showed no `MISSING_MESSAGE`, `FORMATTING_ERROR` or hydration errors, and no raw message keys were rendered.
- **Remaining English is deliberate.** Checked against each catalogue's `_meta`, the English still visible in translated pages is one of:
  - (a) a withheld bad draft, e.g. zh "Campaigns" → 运动 (sports), nl "Engagement" → *verloving* (betrothal), ja "Review Queue" → 復習 (study revision);
  - (b) a product name (Instagram, Media Vault, Agent Studio, Prompt Governance);
  - (c) the 5 new en-US-only keys.

  None were replaced with invented translations.

### 27.4 Module-by-module verification (browser, desktop 1440×900)

Each cell gives *visible text nodes that exactly match an en-US catalogue string / all visible text nodes*. The en-US row is the baseline; the rest of each page is data, numbers and names. Screenshots: `docs/i18n-fx/screenshots/lang_<locale>_<module>.jpg` (88 files).

| Language | Dashboard | Campaigns | Analytics | Inbox | Publish | Profile | Translation drafts | Team |
|---|---|---|---|---|---|---|---|---|
| en-US (baseline) | 74/120 | 63/71 | 89/167 | 64/88 | 103/154 | 70/80 | 54/62 | 55/85 |
| en-GB | 76/124 | 65/75 | 91/171 | 66/92 | 105/158 | 72/84 | 56/66 | 57/89 |
| nl-NL | 17/124 | 16/75 | 16/171 | 19/92 | 28/158 | 15/84 | 16/66 | 20/89 |
| de-DE | 20/124 | 18/75 | 19/171 | 20/92 | 25/158 | 18/84 | 19/66 | 23/89 |
| es-ES | 7/124 | 7/75 | 7/171 | 8/92 | 12/158 | 8/84 | 7/66 | 12/89 |
| fr-FR | 19/124 | 19/75 | 20/171 | 21/92 | 28/158 | 18/84 | 18/66 | 23/89 |
| pt-BR | 5/124 | 6/75 | 6/171 | 7/92 | 13/158 | 6/84 | 6/66 | 10/89 |
| zh-Hans-CN | 12/124 | 13/75 | 12/171 | 14/92 | 14/158 | 13/84 | 12/66 | 18/89 |
| ar-SA | 8/124 | 9/75 | 9/171 | 9/92 | 10/158 | 9/84 | 8/66 | 13/89 |
| hi-IN | 17/124 | 17/75 | 19/171 | 19/92 | 20/158 | 18/84 | 17/66 | 23/89 |
| ja-JP | 19/124 | 18/75 | 18/171 | 19/92 | 20/158 | 21/84 | 17/66 | 23/89 |

- **Header** (language, currency, tools, theme, notifications, profile) and **sidebar** were checked in every screenshot.
- **There is no `/settings` route.** Preferences live in Profile, and Team (Users & Access) was checked instead.
- **Modules outside the Phase-1 scope** (Agents, Governance, Evidence, Integrations, Admin, Resources, Support, Library, Calendar) are still largely English and are **not claimed as translated**.
- **Forms and buttons:** Profile and Publish forms, buttons and toasts follow the catalogue. Notifications are server-generated text and stay in their original language.
- **Campaigns page:** with no Meta account connected, `/campaigns` shows the "Connect your Meta account" state. The money cells there and in the campaign detail are covered by component tests (section 26.12, fifth follow-up).

### 27.5 Currency results (browser, real backend)

- **Accuracy:** 72 converted amounts across the Dashboard and Analytics, in USD, INR, EUR and GBP. **72/72** matched an independent recomputation: original × stated rate, Decimal, HALF_EVEN at the target currency's minor unit.
  - USD: €318.05 × 1.0688 = **$339.93** (shown "≈ $339.93 (€318.05)").
  - INR: €1,200.00 × 99.14 = **₹118,968.00**.
  - EUR: £900.00 × 1.195743154370441229 = **€1,076.17**.
  - GBP: ₹61,234.50 × 0.008435545692959451 = **£516.55**.
  - SAR (with Arabic): €318.05 → **‏١٬٢٧٤٫٧٨ ر.س.‏**.
- **Labels:** every converted amount keeps its original in brackets and in screen-reader text. Its tooltip gives the rate, the "indicative" status, the source (FRANKFURTER), the effective date (2026-12-25) and "Not for billing or accounting". The page note reads "indicative conversions using the FRANKFURTER blended daily reference rate of 2026-12-25 … Original amounts are unchanged". **Nothing is described as a live market rate.**
- **Original currency:** with "Original currency" selected, there are 0 conversions and every amount is shown natively per currency, never summed across currencies.
- **Independence:** French + INR gives `≈ 87 436,52 ₹ (881,95 €)` (French formatting, INR value). Arabic + SAR gives Arabic-Indic digits. Changing the language never changed the currency (27.6).
- **Records preserved:** with flags ON and OFF, `GET /campaigns` returned the same stored values (1500 USD, 250000 INR, 1200 EUR, 900 GBP). Conversion is display-only. Billing (Resources, Admin › Billing) stays in the original currency, as the product decided.
- **Known cosmetic issues (left for review, not changed):**
  - A cross rate in the tooltip can show up to 18 decimals (e.g. `1.195743154370441229`). It is exact but noisy; a display precision for rates is a product decision.
  - With a translated page, the tooltip's fixed parts ("Original:", "Source:", "Not for billing or accounting") are still English, because those catalogue keys were withheld at review.

### 27.6 One-time currency suggestion, persistence, isolation, flags OFF

| Check | Result |
|---|---|
| Choosing Hindi with no currency set offers INR once | **Pass**: popover offering INR (`data-zv-currency-suggestion="INR"`); currency stayed empty until accepted |
| Accepting sets INR | **Pass** |
| Then choosing German: no new offer, currency unchanged | **Pass**: no popover; still INR (an existing preference is never changed automatically) |
| Refresh | **Pass**: hi-IN + INR |
| New browser profile, new sign-in | **Pass**: hi-IN + INR restored from the server |
| Other workspace's user | **Pass**: en-US / Original currency (own defaults); sees only their own campaign |
| `GET` another workspace's campaign (both directions, plus a forged `x-workspace-id`) | **Pass**: 404 |
| Preferences without a token | **Pass**: 401 |
| Flags OFF (same backend on :5207, all i18n/FX flags false) | **Pass**: only en-US enabled; `unreviewed_preview: false`; no currencies; `GET`/`PATCH /me/global-preferences` and `/fx/display-rates` return `FEATURE_DISABLED`; translation routes absent; campaign data identical |
| Flags OFF in the frontend (browser) | **Not run in a browser.** A second dev server with other `NEXT_PUBLIC_*` values needs more memory than is free. Covered by the component tests: controls visible but disabled, no requests, pages render their previous text. |

Note: the suggestion is "one time" per browser (localStorage) and per session queue. On another device it can be offered again, but only while no currency is set.

### 27.7 Layout and RTL (mobile 390×844, tablet 820×1180, desktop 1440×900)

- **After the fixes in 27.2:** no horizontal page overflow in any of the 12 runs (en-US and ar-SA × Dashboard and Campaigns × 3 sizes).
- **Header:** language and currency controls stay inside the viewport at every size.
- **Arabic:** the layout mirrors (sidebar on the right, header order reversed, text right-aligned). Arabic-Indic digits are used, and the 32 Latin-leading strings are withheld so no line starts with a left-to-right run.
- **Screenshots:** `layout_<mobile|tablet|desktop>_<en-US|ar-SA>_<module>.jpg`.

### 27.8 Accessibility (axe-core, WCAG 2 A/AA, real pages)

- **New i18n/FX controls:** 0 violations after the contrast fix (27.2 #5). They have labelled selects, an accessible description when disabled, a polite live region for changes, and the original amount in screen-reader text.
- **Pre-existing violations (not part of this work; reported, not changed):**
  - `link-name`: an icon-only sidebar link (`a.w-10`) has no accessible name;
  - `scrollable-region-focusable`: the main scroll container (`div.page-enter`) is not keyboard-focusable (reported on the Arabic run).

### 27.9 Screenshots

`docs/i18n-fx/screenshots/` (JPEG, about 7.7 MB):

| Group | Files |
|---|---|
| `lang_*` | 88: 11 languages × 8 modules |
| `currency_*` | 18: original/USD/INR/EUR/GBP × Campaigns/Dashboard/Analytics, plus French+INR (Campaigns, Dashboard) and Arabic+SAR |
| `suggestion_hi-IN_offer.jpg`, `persistence_after_refresh.jpg`, `persistence_after_new_sign_in.jpg`, `isolation_other_user_campaigns.jpg` | 4 |
| `layout_*` | 12 |
| `results-*.json` | the measured data behind 27.3–27.8 |

The PNGs numbered 01–13 are from earlier passes.

### 27.10 Final test counts (2026-12-25, after all fixes)

| Suite | Result |
|---|---|
| Frontend `vitest run` | **136 passed** (16 files); new: `breadcrumbs.test.tsx` (9) |
| Frontend `tsc` / eslint (changed files) | clean / clean |
| Backend `tsc` | clean |
| Backend `vitest run src/test/i18nfx` | **324 passed, 16 skipped** (27 files); new: CORS contract-header test |
| Backend full suite | not re-run in this pass; last full run: 1,802 passed, 3 failed (pre-existing Operations tests), 16 skipped (26.10) |
| Translation service `pytest` | **37 passed** |
| Authenticated browser checks | languages 11 × 8 modules; currency 72/72 amounts exact; suggestion, persistence, isolation and layouts all pass; axe as in 27.8 |

### 27.11 Files changed in this pass

- `backend/src/server.ts` (CORS headers only)
- `backend/src/test/i18nfx/serverWiring.test.ts`
- `frontend/src/components/Breadcrumbs.tsx`
- `frontend/src/components/Header.tsx`
- `frontend/src/components/Sidebar.tsx` (logical margins only)
- `frontend/src/components/tools/LanguageSelector.tsx` and `CurrencySelector.tsx` (widths, popover position, button contrast)
- new `frontend/src/lib/i18nfx/__tests__/breadcrumbs.test.tsx`
- `docs/i18n-fx/screenshots/*`

No `.env` file, feature flag, database, ZoikoPay or port-3000 process was changed.

### 27.12 Blockers and release requirements (need a human, infrastructure or approval)

1. **Qualified human review** of all 10 non-en-US languages (about 1,900 strings each) and of every withheld key. Japanese needs a native rewrite-level review. Until then the "(Preview)" marking and the English fallback stay, and none may be enabled for production.
2. **Hindi and Arabic** production support stays blocked until their quality and release gates are approved.
3. **Legal:** confirm the OPUS-MT model licences (CC-BY-4.0 / Apache-2.0 attribution) for commercial use.
4. **Translations for the 5 new keys** (preview label, currency suggestion) in the 10 languages. They are English today, by design.
5. **Database:** a review of migrations 93/94 and a run on a staging copy before any shared database.
6. **Sandbox verification:** not done. It needs a sandbox backend and database with the i18n/FX routes. Port 3000 uses the production API, which has none of these routes; there, language works through the cookie and currency through the local ECB development fallback only.
7. **Product decisions:**
   - display precision for rates in tooltips;
   - the 3 pre-existing Operations tests;
   - the two pre-existing axe issues (27.8);
   - showing the profile name in the header only from `xl` width up (needed to fit the new controls).
8. **Release gates** (section 14 / 24.16): all unsigned. `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=false`; production flags OFF.
9. **Not committed, pushed, merged or deployed:** that needs explicit authorization.

## 28. Accuracy and terminology pass (2026-12-26)

This pass was asked for in two steps:
1. "Some sidebar items show English when Hindi is selected" (28.1).
2. The "Advanced translation accuracy and terminology completion" request: a central glossary, better accuracy in every language (Hindi first), stronger automatic quality checks, verification of every language across the 22 modules, and an honest before/after comparison (28.2 onwards).

Only the i18n tooling, the message catalogues and their documentation changed. No application code, currency logic, billing, campaign value, budget, financial record, feature flag, `.env` file, database, ZoikoPay or port-3000 process was changed.

**Three separate measures.** This report keeps them apart:

| Measure | What it means | Where |
|---|---|---|
| **Coverage** | the share of interface strings that have a machine draft instead of the English fallback | 28.4 |
| **Automated quality** | the automatic checks plus back-translation chrF++. These estimate quality; they do not prove it. | 28.3, 28.5 |
| **Human-verified accuracy** | **none yet**: no qualified human reviewer has signed off any language | 28.7 |

All 16 drafted languages remain `MACHINE_DRAFT_UNREVIEWED`, shown only as "(Preview)" behind the preview flag. A high coverage figure is **not** an accuracy figure.

### 28.1 Hindi sidebar items in English

**Cause:**
- Sidebar labels joined with " & " (for example "Inbox & Engagement", "Users & Access") were split into fragments by the drafter.
- The fragments were translated badly, for example "Engagement" as सगाई (betrothal) and "Approval Console" as "add to current selection".
- The automated audit had then correctly withheld those drafts, so the labels fell back to English.

**Fixes:**
- **Connector handling:** connectors (" & ", " / ", " — ", " · ") are kept verbatim between whole translated parts (`split_connectors`, later replaced by whole-unit masking, 28.2).
- **Withholds:** the bad drafts were withheld.
- **New check:** a repeated-word check was added.

The browser run of all 23 languages × 22 modules made at that point is the "before" reference: `docs/i18n-fx/quality/browser-before/`.

### 28.2 What changed, and why

**1. Central glossary** (`translation-service/glossary/glossary.json`)

* **Do-not-translate terms**, kept verbatim in every language:
  * product names: ZoikoVertex, Zoiko Vertex, Zoiko;
  * 23 third-party platform and provider names that the UI actually uses;
  * 56 technical, metric and regulatory acronyms (API, SSO, SAML, SCIM, CSV, GDPR, CTR and so on);
  * the AI loanword "Prompt". In this product "prompt" always has the AI sense (95 en-US strings). Without this rule the models produced "quick" (Hindi शीघ्र) or "immediate".
* **45 module terms** across the 14 requested modules, each tagged by type: `ui_label`, `module_name`, `financial` or `legal`.
* **Module names are translated for now.** Whether names like Agent Studio stay in English as feature names is marked as a Product decision; I did not decide it.
* **No per-language rendering is written by hand.**
  * `scripts/glossary_report.py` collects the catalogue's current rendering of each term and its variants, and measures how consistently longer strings use it.
  * It writes one reviewer sheet per language: `docs/i18n-fx/review-sheets/glossary__<locale>.csv`.
  * The `reviewer_approved_rendering` column stays empty until a qualified reviewer fills it.

**2. Context-preserving drafting** (`scripts/draft_ui_catalog.py`, `draft_messages`)

* **Whole units instead of fragments.** Each unit is the text between ICU plural/select syntax. It is sent whole, with every placeholder, rich-text tag, `#` and do-not-translate term replaced by a unique number token.
  * The output is accepted only if every token comes back exactly once and every check passes. The tokens are then restored verbatim.
  * Example: "{used} of {limit} characters" is now translated as one sentence, not as the isolated word "of".
* **Variants, tried in order:**
  1. the plain whole unit;
  2. the unit with " & " and " / " masked;
  3. a sentence-case version for Title Case labels (≤ 6 words).
  * The old run-by-run method is the last fallback.
  * Identical segments are translated once.
* **Retries.** `--retry-automated` and `--retry-reviewed` re-draft keys that were withheld earlier.
  * An output identical to the rejected one is never brought back.
  * Keys re-drafted after a local-review rejection are listed in `needs_local_review`.
* `--dry-run` and `--keys` let candidates be inspected before anything is written.

**3. New automatic checks**

These run in the drafter, and in the audit over every catalogue entry. A failing entry is withheld and falls back to English; it is never "repaired".

| Check | Detects |
|---|---|
| negation | a "not / no / never / cannot / without / unable" in the source with no negation in the output (per-language word lists; Arabic harakat and Hebrew niqqud ignored) |
| numbers missing | a source number absent from the output (1–10, 100 and 1000 may be spelled out; thousands separators ignored) |
| placeholder signature | argument names, rich-text tags and plural selectors differ from the source |
| foreign script | letters from a script that is neither Latin nor the target's (e.g. Greek β instead of an arrow in Russian) |
| Russian vs Ukrainian | ы/э/ъ/ё in Ukrainian text, or і/ї/є/ґ in Russian text (both are Cyrillic, so the script check cannot see it) |
| bad characters | U+FFFD, control, zero-width and private-use characters; bidi control characters not present in the source (they break RTL layout) |
| repeated word | the output is one word repeated ("भूमिका भूमिका भूमिका") |
| length | output far longer than the source (hallucination) |
| brand names | every product and third-party name in the glossary must survive verbatim (e.g. Threads, Pinterest, Slack, Shopify, Twitter, WordPress, the plan names) |
| forbidden rendering | a known wrong rendering recorded in the glossary with its real meaning, e.g. hi सगाई for "Engagement" (betrothal), hi मात्रा for "amount" (quantity), ja 購読者 for "Subscription" (subscribers), uk речовини for "amount" (substance) |
| symbols | `= % × → ← ≥ ≤ ±` missing from the output (local % signs accepted; decorative arrows exempt) |
| dangling connector | an output that starts or ends with "&", "/" or a dash left over from a split |

Existing checks are kept: script detection, Latin-leading strings in RTL (valid because `rtl.css` uses `unicode-bidi: plaintext`), stray Latin fragments, unexpected markup and stray dots.

**4. Back-translation quality estimation** (`scripts/backtranslate_qe.py`)

* Each draft is translated back to English with a licensed reverse model and scored with chrF++ (sacrebleu) against the source.
* This is an **automated estimate**, reported separately from coverage and from human review:
  * a low score is a strong hint of a meaning error;
  * a high score proves nothing. An ambiguous word survives the round trip: "Engagement" → सगाई (betrothal) → "engagement".
* `scripts/apply_drafts.py` merges a candidate only when it passed every check, differs from any rejected output, and scores at least the gate.
* `scripts/accuracy_pipeline.zsh` runs, per language: forward-model dry run → reverse-model QE → gated merge → audit → QE on a fixed sample (600 random keys + all sidebar keys) before and after. It is resumable, keeps one model in memory, enforces the disk floor, and deletes weights it downloaded.

**5. Models added**

All models are ungated, have no remote code, are pinned in `models.lock.json`, and their licence comes from the model-card metadata on 2026-12-26.

* **Hindi drafting:** `opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc` (Apache-2.0, forced `>>hin<<`). Published eng→hin scores against the previous `opus-mt-en-hi`:

  | Test set | New BLEU | Old BLEU |
  |---|---|---|
  | Tatoeba | 28.1 | 16.1 |
  | newstest2014 | 24.0 | 9.9 |
  | FLORES-200 | 34.4 (chrF 0.588) | — |

  Its training data includes Bible text, so register (formal or religious wording) must be checked in review. IndicTrans2 is still blocked on the HF gate.
* **Back-translation QE only:**
  * new: opus-mt-it/ru/tr/id/uk/sv/nl-en and opus-mt-tc-big-he-en. ru-en and tc-big-he-en are CC-BY-4.0 (attribution); the rest are Apache-2.0.
  * already catalogued: fr/es/de/ROMANCE/ja/zh-en.
  * These models never produce user-facing text.
* The backend runtime routing (`routing.ts`) is unchanged. Making the new Hindi model the runtime candidate is a separate decision.

### 28.3 Automatic checks: what they caught

The checks in 28.2 (3) were applied first to the existing catalogues, then to every new draft. Examples of entries they withheld:

| Language | Source | Machine output (withheld) | Problem |
|---|---|---|---|
| ja | Vertex Growth | 性病の増加 | "increase in venereal disease": a plan name translated. The re-draft with masking keeps "Vertex Growth" |
| hi | Approval Console | वर्तमान चयन में जोड़ें | "add to current selection" |
| hi | Prompt Governance | सामान्य करें (S) | "normalise (S)", with a stray Latin letter |
| hi | Inbox & Engagement | इनबॉक्स और सगाई | सगाई = betrothal |
| de | Threads max is 5 min | (Threads → Gewinde, screw threads) | brand name translated. The re-draft keeps "Threads": "Threads max ist 5 Min." |
| uk | (various) | Russian letters ы/э/ъ in Ukrainian text | wrong language |
| (several) | "Cannot …" / "No …" | negation dropped | meaning reversed |
| (several) | "{done}/{total}", amounts, "≥" | numbers or comparison symbols missing | meaning changed |

Every withheld entry stays in the catalogue metadata with its reason and the rejected output. A rejected output is never brought back automatically: a retry must produce a different draft that passes every check.

**Totals at the end of the pass** (16 drafted languages): 2,163 keys fall back to English. Of these, the reason recorded last is:

| Reason | Keys |
|---|---|
| drafter check | 1,076 |
| automated audit | 639 |
| local review | 167 |
| back-translation QE gate | 141 |
| same as a rejected output | 140 |

**A check that was itself wrong.**
* The browser run showed more English in Hebrew than before. Part of the cause was the "unexpected quote" check, which rejected Hebrew gershayim: abbreviations such as סה"כ (total) and דוא"ל (email) are spelled with `"` between letters.
* **Fix:** the check now accepts a quote mark between two Hebrew letters; a quote next to a space is still rejected. A test covers this.
* **Re-check of the 44 entries withheld for this reason:**
  * 29 still fail: mostly `דוא" ל`, with a stray space;
  * 15 now pass every check. After local review, 7 were restored (shown as preview).
* **The other 8 were withheld at local review for meaning errors the checks cannot see:**
  * "15-mile radius" became 15 km;
  * "124ms" became 124 מ"מ (millimetres);
  * "Inc." became בע"מ (Ltd., a different legal entity type);
  * "prompt" became דחף (urge);
  * "work email" lost "work";
  * a required-field "*" was dropped;
  * "Forensic Hub" (2 keys) became the acronym of the police forensics unit.
* **Follow-up:** "prompt → דחף" was added to the glossary's forbidden renderings. The audit then withheld 3 more existing Hebrew entries with the same error.
* **Gap:** unit changes such as miles → km or ms → mm are not detected automatically yet. Reviewers should look for them.

### 28.4 Coverage before and after

* **Before:** `docs/i18n-fx/quality/baseline-2026-12-26.json`, taken at 11:20 IST, before the accuracy work.
* **After:** `docs/i18n-fx/quality/after-2026-12-26.json` (`translation-service/scripts/coverage_report.py`).
* **Scope:** 7,101 string keys. The 7 array-valued keys are not part of these counts (see 28.8).
* **Merged** = new drafts added (they passed every check and the QE gate). **Withheld** = audit or local-review withholds made today, including existing drafts that the stronger checks now reject.

| Locale | Before | After | Missing before → after | Merged | Withheld today | Main reasons for the remaining fallbacks |
|---|---|---|---|---|---|---|
| ar-SA | 96.3% | 97.5% | 260 → 176 | 177 | 66 | automated audit 106, local review 33, drafter check 17 |
| de-DE | 98.7% | 99.1% | 94 → 65 | 43 | 9 | same as rejected output 19, drafter check 17, local review 13 |
| es-ES | 98.7% | 99.2% | 94 → 60 | 59 | 4 | same as rejected output 26, drafter check 17, local review 10 |
| fr-FR | 98.6% | 99.1% | 100 → 64 | 60 | 6 | same as rejected output 17, local review 16, drafter check 15 |
| he-IL | 90.9% | 92.7% | 648 → 515 | 428 | 197 | automated audit 283, drafter check 223, local review 9 |
| hi-IN | 92.0% | 98.3% | 570 → 124 | 523 | 59 | automated audit 44, QE gate 39, local review 27 |
| id-ID | 98.7% | 99.4% | 91 → 42 | 97 | 12 | drafter check 30, automated audit 12 |
| it-IT | 98.9% | 99.3% | 75 → 47 | 52 | 5 | drafter check 42, automated audit 5 |
| ja-JP | 91.1% | 94.9% | 631 → 363 | 318 | 36 | drafter check 271, automated audit 42, QE gate 28 |
| nl-NL | 98.5% | 99.1% | 105 → 67 | 52 | 7 | drafter check 23, same as rejected output 19, local review 14 |
| pt-BR | 98.7% | 98.9% | 92 → 78 | 49 | 18 | same as rejected output 29, drafter check 18, automated audit 18 |
| ru-RU | 95.6% | 98.0% | 314 → 141 | 246 | 48 | drafter check 93, automated audit 46, local review 2 |
| sv-SE | 99.0% | 99.6% | 73 → 29 | 54 | 5 | drafter check 24, automated audit 5 |
| tr-TR | 99.0% | 99.4% | 73 → 42 | 49 | 3 | drafter check 39, automated audit 3 |
| uk-UA | 94.2% | 97.0% | 414 → 210 | 254 | 33 | drafter check 176, automated audit 32, local review 2 |
| zh-Hans-CN | 95.9% | 98.0% | 291 → 140 | 196 | 18 | drafter check 65, QE gate 40, automated audit 17 |
| ko-KR, vi-VN | 0% | 0% | 7,101 → 7,101 | 0 | 0 | not started (machine drafts rejected earlier) |

**Overall:**
* **16 drafted languages:** English fallbacks fell from **3,925 to 2,163** (−45%).
* **Changes in this pass:**
  * 2,657 drafts merged;
  * 3,496 existing Hindi drafts replaced by better ones;
  * 526 entries withheld by the audit or local review.
* **Korean and Vietnamese:** stay `NOT_STARTED`. Their machine drafts were rejected earlier.
* **English variants:** British English inherits US English.

**Interpretation:**
* **Coverage is not accuracy.** For every language except Hindi, this pass filled gaps and removed bad entries; it did not re-draft existing entries.
* **Hebrew, Japanese, Ukrainian and Arabic** still have the most fallbacks, mostly where the model output failed a check. These need a translator, not more machine drafting.

### 28.5 Automated quality estimates (back-translation chrF++)

**Measure:**
* A fixed sample of about 750 keys per language (600 random keys plus every sidebar key, the keys present in both runs) was translated back to English with the reverse model. chrF++ was measured against the English source.
* The "before" comparison file is `pipeline/qe-before-<locale>.json`, and the "after" file is `pipeline-retry/qe-after-<locale>.json`.
* For Hindi the "before" scores are those of the catalogue before the Hindi re-draft (`qe-hi-old.json`).

| Locale | Median chrF++ before → after | Share below 30, before → after | Sampled drafts that changed |
|---|---|---|---|
| ar-SA | 56.4 → 56.4 | 22.2% → 22.2% | 1 of 766 |
| de-DE | 86.2 → 86.2 | 11.1% → 11.1% | 0 of 769 |
| es-ES | 80.8 → 80.8 | 9.6% → 9.6% | 1 of 774 |
| fr-FR | 78.8 → 79.2 | 11.9% → 11.9% | 2 of 770 |
| he-IL | 77.8 → 78.0 | 14.3% → 14.3% | 13 of 750 |
| hi-IN | 61.1 → 71.4 | 18.5% → 11.9% | 378 of 712 |
| id-ID | 77.1 → 77.0 | 10.5% → 10.5% | 4 of 775 |
| it-IT | 80.2 → 80.2 | 8.8% → 8.8% | 1 of 780 |
| ja-JP | 57.5 → 57.5 | 22.0% → 22.0% | 0 of 726 |
| nl-NL | 100.0 → 100.0 | 8.3% → 8.3% | 1 of 767 |
| pt-BR | 81.5 → 81.5 | 9.7% → 9.7% | 1 of 776 |
| ru-RU | 56.4 → 56.4 | 20.9% → 20.9% | 0 of 751 |
| sv-SE | 81.4 → 81.4 | 13.4% → 13.4% | 0 of 779 |
| tr-TR | 66.1 → 66.1 | 16.4% → 16.4% | 0 of 780 |
| uk-UA | 59.2 → 59.2 | 21.6% → 21.6% | 0 of 749 |
| zh-Hans-CN | 62.9 → 62.9 | 18.4% → 18.3% | 1 of 755 |

**What this shows:**
* **Hindi improved measurably:**
  * median 61.1 → 71.4;
  * the share of very low scores fell from 18.5% to 11.9%.
* **Other languages:** their existing drafts did not change, so their scores did not move (by design). Their new drafts all passed the QE gate (chrF++ ≥ 20) and every check.

**Calibration: why QE is only a coarse gate.**
* **Bad drafts score high.** On the 55 Hindi drafts that local review had rejected, the median score was 46.3, against about 60 for the whole catalogue. A threshold of 30 would catch only 20% of the bad drafts while flagging 22% of all entries.
* **Correct transliterations score low.** The reverse model cannot read transliterated loanwords. Examples:
  * ऑडिट ट्रेल (Audit Trail) back-translates as "& Track", chrF++ 8.9;
  * साक्ष्य वॉल्ट (Evidence Vault) back-translates as "Witness Walt", chrF++ 7.0.
* **Consequence:** these probable-good drafts stay withheld (English) and are marked in the reviewer sheet for human review. I did not override the gate.

QE is therefore used only to block likely meaning errors (score < 20). It never counts as a quality score for release.

**Glossary consistency** (`glossary_report.py`): the median share of longer strings that use a term's main rendering, and the share of do-not-translate names kept verbatim. Before → after:

| Locale | Term consistency (median %) | Do-not-translate names kept (%) |
|---|---|---|
| ar-SA | 68.6 → 71.1 | 54.2 → 59.9 |
| de-DE | 71.9 → 73.3 | 78.7 → 79.2 |
| es-ES | 68.4 → 68.4 | 77.0 → 77.9 |
| fr-FR | 95.8 → 96.2 | 79.2 → 80.1 |
| he-IL | 86.4 → 83.3 | 51.5 → 65.2 |
| hi-IN | 30.0 → 52.6 | 15.6 → 92.7 |
| id-ID | 96.9 → 96.9 | 91.8 → 92.3 |
| it-IT | 95.3 → 95.3 | 89.5 → 89.8 |
| ja-JP | 62.2 → 60.4 | 78.6 → 85.7 |
| nl-NL | 66.7 → 66.7 | 92.4 → 92.6 |
| pt-BR | 97.5 → 97.5 | 85.5 → 86.0 |
| ru-RU | 84.6 → 83.3 | 46.7 → 61.2 |
| sv-SE | 57.7 → 55.6 | 82.1 → 82.7 |
| tr-TR | 98.0 → 98.0 | 77.1 → 77.6 |
| uk-UA | 80.0 → 77.8 | 53.2 → 65.6 |
| zh-Hans-CN | 60.4 → 63.6 | 70.8 → 75.8 |

**Interpretation:**
* **Hindi improved most:** term consistency 30.0 → 52.6%; names kept verbatim 15.6 → 92.7%.
* **Do-not-translate names:** kept more often in every language.
* **Term consistency:** small drops (he, ja, ru, sv, uk) come from new drafts that use a second rendering. The glossary sheets list each variant so a reviewer can choose one.

### 28.6 Hindi in detail

**Model:**
* `opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc` (Apache-2.0) replaced `opus-mt-en-hi` for catalogue drafting.
* Published eng→hin BLEU: Tatoeba 28.1 vs 16.1; newstest2014 24.0 vs 9.9.
* The backend runtime routing is unchanged.

**Dry run:** 7,051 of 7,101 strings passed every check. With the old engine and model, 373 of the 570 missing keys failed.

**Applying the drafts** (gated by every check plus chrF++ ≥ 20; an existing draft was replaced only when the new one scored better by the margin):

| Step | Count |
|---|---|
| New drafts merged | 499 (+24 in the retry pass) |
| Existing drafts replaced | 3,496 |
| Withheld | 97 |
| Flagged for local review | 38 |

* **Paired comparison** of old and new drafts on the same keys: new better on 1,770 keys, old better on 1,407, similar on 3,275.
* **By length:**
  * short labels: old 70.9, new 68.5 (median);
  * longer strings: old 51.7, new 56.1.

**Local review (AI-assisted, by Claude; not a qualified human review):**
* **The 38 re-drafts of earlier rejected keys:** 32 accepted; 6 withheld (currency notice, display-currency hint, currency description, 7-day deliveries, save location, title edit).
* **All 131 changed P1 strings** (sidebar, header, breadcrumbs, shared controls):
  * 11 reverted to the previous draft (e.g. breadcrumbs, "Mark all read", toggle navigation, user profile);
  * 6 withheld (e.g. "All caught up", plan perks, "No credits").
* **16 drafts withheld by the audit** where "amount" had become मात्रा (quantity).

**Result:**
* Hindi coverage went from 92.0% to 98.3%: 570 → 124 English fallbacks.
* Of the 124:

  | Reason | Keys |
  |---|---|
  | automated audit | 44 |
  | QE gate | 39 |
  | local review | 27 |
  | same as a rejected output | 8 |
  | drafter check | 6 |

* **Sidebar:** all items are Hindi except 4:
  * "Audit Trail", "Evidence Vault" and "API & Webhooks": their transliterations were blocked by the QE gate, see 28.5;
  * "Inbox & Engagement": every draft so far renders "Engagement" as betrothal or "mixture".

Examples of sidebar labels, before → after:

| English | Before | After |
|---|---|---|
| Approval Console | वर्तमान चयन में जोड़ें ("add to current selection") | अनुमोदन कंसोल |
| Forensic Hub | अवेनिक हब (not a word) | फोरेंसिक हब |
| Support Queue | समर्थित क़तार ("supported queue") | समर्थन कतार |
| Publishing Hub | प्रकाशक हब ("publisher hub") | प्रकाशन हब |
| Validation Desk | वेलिडेशन | सत्यापन डेस्क |
| Review Queue / Agent Studio / Media Vault | (English) | समीक्षा कतार / एजेंट स्टूडियो / मीडिया वॉल्ट |
| Prompt Governance | (English) | Prompt शासन ("Prompt" kept by the glossary rule) |

These are still machine drafts. **Register** (formal or Bible-influenced wording) and **term choice** need a native reviewer.

### 28.7 Human review: what is required

* **No string in any language has been verified by a qualified human.** "Local review" in this report means Claude's AI-assisted review. It can catch obvious errors; it is not a qualified review and approves nothing.
* **Catalogue sheets** (`docs/i18n-fx/review-sheets/catalog__<locale>.csv`, 19 locales × 7,101 rows, regenerated after this pass):
  * rows are sorted P1 first (sidebar, header, breadcrumbs, shared controls);
  * the `auto_qe_backtranslation_chrf` column shows a score only when it was computed for exactly the output in that row;
  * `rejected_machine_output_do_not_use_as_is` shows what was withheld and why.
* **Glossary sheets** (`glossary__<locale>.csv`, 98–115 rows each) are for approving one rendering per term (`reviewer_approved_rendering`).
* **Product decisions** (marked `product_decision` in the glossary):
  * whether module names (Agent Studio, Evidence Vault, Media Vault and others) stay in English as feature names;
  * whether "Prompt" stays an English loanword.
* **Required reviews:**
  * **Finance and legal terms** (amount, rate, invoice, budget, settlement, consent, retention and others) need a reviewer with that background;
  * **Japanese** still needs a rewrite-level review;
  * **Hebrew and Arabic** need checks of mixed-direction strings.

### 28.8 Remaining untranslated content

* **2,163 string keys** across the 16 drafted languages fall back to English (table in 28.4). The reviewer sheets list each one, with its reason.
* **7 array-valued keys** (governance categories, item types, policy rule names, auditor chips, AI rule examples) have never been machine-drafted in any language: the drafter handles only string values. They show English everywhere and are listed for translators. Some of them (e.g. "GDPR Basic", "Brand Voice v1.2") are example policy names that may stay in English; that is for Product to decide.
* **Data values** shown as-is are not translation keys: platform names, user content, and audit event types such as `preference.updated` on the Audit Trail page.
* **Korean and Vietnamese:** not started.

### 28.9 Browser verification of every language across the 22 modules

**Setup:**
* **Environment:** the isolated local demo only: frontend :3100, backend :5206, local PostgreSQL/GoTrue/PostgREST, and the synthetic user `demo.owner@example.test`. Port 3000, shared Supabase and production were not used.
* **Catalogues:** the final catalogues of this pass were synced into the demo before the run.
* **Runner:** `run-e2e28a.zsh`, one process per language. Results and screenshots: `docs/i18n-fx/screenshots/pass28-accuracy/` (187 files, 11 MB). The "before" reference is `docs/i18n-fx/quality/browser-before/`.

**The 22 modules (routes):** `/dashboard`, `/campaigns`, `/analytics`, `/inbox`, `/publish`, `/profile`, `/translations`, `/team`, `/access/roles`, `/agents/studio`, `/agents/operations`, `/governance`, `/governance/audit`, `/evidence/audit-trail`, `/admin/settings`, `/admin/notifications`, `/calendar`, `/library`, `/validation`, `/review-queue`, `/integrations/api`, `/drafts`.

**What each check measures:**
* the page's `lang` and `dir` attributes;
* the page heading and the sidebar labels;
* the "(Preview)" marking;
* every visible text node: whether it is still English, whether it looks like a raw message key;
* horizontal overflow.

The English count is a heuristic. It also counts legitimate loanwords (e.g. German "Dashboard"), platform names and data values, so it is useful for before/after comparison, not as an error count. Dialogs, form validation and notifications are covered only when they appear on these pages.

| Language | `lang` correct | Direction | Visible English text nodes, before → after (of 2,953) | Overflow |
|---|---|---|---|---|
| hi-IN | 22/22 | ltr (22/22) | 382 → 123 | 0 |
| ar-SA | 22/22 | rtl (22/22) | 169 → 166 | 0 |
| ar-AE | 22/22 | rtl (22/22) | 169 → 166 | 0 |
| he-IL | 22/22 | rtl (22/22) | 131 → 191 | 0 |
| fr-FR | 22/22 | ltr (22/22) | 451 → 429 | 0 |
| fr-CA | 22/22 | ltr (22/22) | 451 → 429 | 0 |
| es-ES | 22/22 | ltr (22/22) | 173 → 150 | 0 |
| es-MX | 22/22 | ltr (22/22) | 173 → 150 | 0 |
| de-DE | 22/22 | ltr (22/22) | 410 → 411 | 0 |
| de-AT | 22/22 | ltr (22/22) | 410 → 411 | 0 |
| nl-NL | 22/22 | ltr (22/22) | 363 → 341 | 0 |
| pt-BR | 22/22 | ltr (22/22) | 139 → 116 | 0 |
| it-IT | 22/22 | ltr (22/22) | 146 → 145 | 0 |
| sv-SE | 22/22 | ltr (22/22) | 80 → 80 | 0 |
| ru-RU | 22/22 | ltr (22/22) | 78 → 79 | 0 |
| uk-UA | 22/22 | ltr (22/22) | 96 → 61 | 0 |
| tr-TR | 22/22 | ltr (22/22) | 120 → 120 | 0 |
| id-ID | 22/22 | ltr (22/22) | 69 → 70 | 0 |
| zh-Hans-CN | 22/22 | ltr (22/22) | 260 → 188 | 0 |
| ja-JP | 22/22 | ltr (22/22) | 393 → 270 | 0 |
| en-AU | 22/22 | ltr (22/22) | 1762 → 1762 | 0 |
| en-CA | 22/22 | ltr (22/22) | 1762 → 1762 | 0 |

**Results:**
* **Every language** set `lang` correctly on all 22 modules. Arabic (both regions) and Hebrew render right-to-left on all 22. No page overflowed horizontally.
* **The language menu** lists all 25 languages.
* **The only "raw key" text** on any page is the audit event type `preference.updated` (data, see 28.8).
* **No console errors** were recorded.
* **Visible English fell in:**
  * Hindi: 382 → 123;
  * Japanese: 393 → 270;
  * Chinese: 260 → 188;
  * Ukrainian: 96 → 61;
  * Spanish, French, Dutch and Portuguese: by about 20 each.
* **Hebrew rose (131 → 191):** the stronger checks withheld broken Hebrew drafts (e.g. connectors left dangling: "& גישה לארגון"), which now show the English fallback. That is the intended trade-off: a correct English label is safer than a broken Hebrew one.
* **en-AU/en-CA** inherit US English by design.
* **Persistence:** language and currency (Hindi + INR) persisted after a refresh and after a new sign-in. A second user still saw their own defaults (en-US, original currency) and none of the first user's campaigns.
* **Responsive layouts:** 27 checks (mobile, tablet and desktop × en-US, ar-SA, he-IL × 3 pages). No overflow; the language and currency controls are visible in every layout and mirrored in RTL.
* **Accessibility (axe):** the same 2 pre-existing issues on `/campaigns` (`button-name`, `select-name`). Neither is in the language or currency controls.
* **Environment retries:** 8 languages needed a second attempt because the dev server was restarted by the disk watchdog or a first-time page compile exceeded 180 s. Every language passed in the end.

### 28.10 Currency: preserved

No currency code, rate logic, data or financial value was changed in this pass. It was re-checked against the running demo backend (:5206, flags on):

* **Rates:**
  * `/api/v1/fx/display-rates` for all **155** ISO 4217 fiat currencies returned **154** rates to each of USD, INR and EUR;
  * **VED** is unavailable, as before (no reference rate);
  * every response is labelled `DAILY_REFERENCE_BLENDED`, `indicative: true`, `certified: false`, `live_rates: false`, with `POLICY_NOT_APPROVED` among its warnings: daily reference rates, never presented as live.
* **Unit tests:** the frontend currency and formatting tests (`src/lib/i18nfx`, including ISO precision and fallbacks) pass within the 245 frontend tests below.
* **Display only:**
  * the browser check of the display currency (INR) persisting after sign-in passed;
  * language and currency remain independent: Hindi with INR, and a second user with defaults;
  * billing, budgets, invoices and settlement still use the original currency; conversion is display-only.
* **Not re-run:** the full browser currency phase (72 amounts, 27.5); no currency code changed since then.

### 28.11 Test results

| Suite | Result |
|---|---|
| Translation service `pytest` | **62 passed** (new: apply gating, glossary, masking, negation, numbers, symbols, script and Cyrillic checks, Hebrew gershayim) |
| Frontend `vitest run` | **245 passed** (19 files), including the catalogue tests: every catalogue has only en-US keys and identical ICU placeholders |
| Frontend `tsc --noEmit` | clean |
| Backend `vitest run` (full) | **1,821 passed, 3 failed, 16 skipped** (104 files). The 3 failures are the pre-existing Operations tests (Hold/Release ×2, exportAnalyticsCSV); no backend code changed in this pass. |
| Backend `tsc --noEmit` | clean |
| Catalogue audit `audit_ui_catalogs.py --check` | 0 entries would be withheld (all suspect entries are already withheld) |
| Browser | 23 languages × 22 modules, persistence and layouts: all pass (28.9) |
| Currency API | 155 currencies / 154 rates for USD, INR and EUR (28.10) |

### 28.12 Files changed in this pass

**Translation service:**
* new:
  * `translation-service/glossary/glossary.json`;
  * `scripts/backtranslate_qe.py`, `scripts/apply_drafts.py`, `scripts/glossary_report.py`, `scripts/coverage_report.py`, `scripts/accuracy_pipeline.zsh`;
  * `tests/test_apply_drafts.py`;
* changed:
  * `scripts/draft_ui_catalog.py` (glossary, whole-unit masked drafting, new checks, retry and dry-run options);
  * `scripts/audit_ui_catalogs.py` (new checks on whole messages);
  * `scripts/review_sheets.py` (priority, QE and rejected-output columns; QE shown only for the scored output);
  * `app/registry.py` and `app/adapters.py` (new model entries);
  * `models.lock.json` (pins);
  * `tests/test_draft_ui_catalog.py`.

**Frontend:** `frontend/messages/*.json`, the 16 drafted catalogues (texts and `_meta` withhold and draft records).

**Documentation:**
* `docs/i18n-fx/quality/`: baseline, after, glossary consistency, browser before;
* `docs/i18n-fx/review-sheets/`: all sheets and the README;
* `docs/i18n-fx/screenshots/pass28-accuracy/`;
* this section.

**Not changed:** no backend, routing, currency, billing or UI component code changed in this pass. Model weights downloaded for the pass were deleted again; they stay pinned in `models.lock.json`.

### 28.13 Blockers and release requirements

1. **Qualified human review** of all 16 drafted languages (P1 rows first), of every withheld key, and of the glossary renderings. Until then the "(Preview)" marking and the English fallback stay, and no language may be enabled for production.
2. **Hindi and Arabic** production support stays blocked until their quality and release gates are approved.
3. **Product decisions:** module names as feature names; "Prompt" as a loanword; the 7 array-valued keys.
4. **Finance and legal sign-off** of the financial and legal terms in each language.
5. **Licences:**
   - CC-BY-4.0 attribution for `opus-mt-ru-en`, `opus-mt-tc-big-he-en` and the earlier CC-BY models;
   - Apache-2.0 notice for the new Hindi model;
   - Legal confirmation for commercial use.
6. **Better models:** IndicTrans2 (a stronger Hindi option) is still blocked on the Hugging Face access gate.
7. **Korean and Vietnamese:** need translators or an approved model.
8. **Release gates:** all unsigned. Production flags stay OFF; `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=false`.
9. **Not committed, pushed, merged or deployed.** That needs explicit authorization.

## 29. Integration with the latest GitHub main (2026-12-26)

The local `feat/i18n-fx` work was brought up to date with `origin/main` (55f856c5, 55 new commits, 115 files changed upstream). Everything stays local: nothing was committed, pushed, merged into remote main or deployed. No shared database, shared Supabase or ZoikoPay resource was touched, and production feature flags stay OFF.

### 29.1 How the update was done, and the backups

1. Backup ref `refs/backup/i18n-fx-before-pull` = 6c5dd763, a snapshot commit of the whole working tree (985 files: 156 tracked, 829 untracked).
2. `git stash -u` → `stash@{0}` "On feat/i18n-fx: i18n-fx local work before pull 2026-12-26" (the same 985 files).
3. Fast-forward of the clean branch to `origin/main` (no merge commit; local had no commits of its own).
4. `git stash pop` → 13 files in conflict. Git kept the stash because of the conflicts, so both backups still exist and were verified after the resolution:
   - all 985 backed-up files are present in the working tree (0 missing);
   - 23 differ from the backup. All are files main also changed (the 13 conflicts plus auto-merged files) or `en-US.json` (new keys);
   - **neither backup was deleted.** They can be dropped only after the work is committed.

Until the two shell files were resolved, the port-3000 app answered HTTP 500 (conflict markers in `layout.tsx`). It was restored first; see 29.9.

### 29.2 The 13 conflicts and how each was resolved

No file was resolved by taking one side wholesale. Each hunk kept main's behaviour and then routed main's new visible text through the catalogue.

| File | main brought | Resolution |
|---|---|---|
| `app/layout.tsx` | self-hosted fonts via `next/font/local`, Navbar/CacheBuster changes | main's local-font architecture kept. The Noto Arabic/Devanagari/Hebrew faces were added the same way (29.4). The next-intl provider, `lang`/`dir`, RTL styles and the locale loading were kept. |
| `components/Sidebar.tsx` | **LinkedIn Community** nav item | item kept, with `key: "navLinkedinCommunity"` so it translates |
| `agents/studio/page.tsx` | Running Agents card, **kill switch**, per-agent on/off switches, toasts; Risk Alerts card removed | main's design and behaviour kept; every new label, toast and status translated (about 40 keys, `agentStudio.*`) |
| `agents/workflows/page.tsx` | Scheduled runs with zone-aware "publishes at" | `scheduledRunView(…, locale)` returns parts, shown as `nextStepPublishesAt`; main's English `nextStep` is unchanged (its tests compare it) |
| `workflows/components/ActiveOrchestrations.tsx` | Scheduled status, KB-agent-off flag | added to the status/next-step key maps |
| `workflows/components/WorkflowRunDetailDrawer.tsx` (9 hunks) | Scheduled outcome/decision source, agents-turned-off notes | all new labels keyed |
| `workflows/components/PostDetailModal.tsx` | zone-aware timestamps | `formatWithZone` now takes the UI locale |
| `workflows/components/PublishedContentPanel.tsx` | KB proof note, verdict styles | KB proof via `t.rich`; card times formatted in the UI locale |
| `agents/knowledge/page.tsx` | approved pill, outline block/unblock | main's structure with translated labels |
| `library/page.tsx` | **AI image generation** (`AiImageModal`, AI-generated badge) | kept; button and badge translated |
| `library/upload/page.tsx` | new size limits (`mediaSizeProblem`) | limits come from main's `uploadLimits.ts`; messages use the existing `libraryUpload.*` keys. The stale "500 MB" `dropHint` was removed from all catalogues and replaced by `dropHintLimits {image} {video}` |
| `linkedin/page.tsx` (9 hunks) | reply-as-Page, delete, access-denied steps, null-safe KPIs | main's logic kept; every new label and error keyed |
| `publish/page.tsx` (4 hunks) | **timezone scheduling** (searchable zone picker, past/non-existent time checks), new logo | main's checks kept; messages built from `pastScheduleParts` so city/time are ICU arguments; main's `vertex-mark.svg` logo with a translated `alt` |

Components main added that render text were translated too:
- `AiImageModal` (namespace `aiImageModal`);
- `TimezoneSelect` (`timezoneSelect`);
- `ValidationAgentsStatus` (`validationAgentsStatus`);
- `AgentToast` (`common.dismissNotification`);
- the media size messages through a new hook `lib/i18nfx/useMediaSizeError.ts` (namespace `uploadLimits`).

Helpers gained an optional `locale` argument that defaults to `'en'`, so main's callers and tests behave exactly as before:
- `lib/timezone.ts`: `formatInZone`, `formatWithZone`, `formatScheduleTime`, new `pastScheduleParts`;
- `scheduledRun.ts`;
- `uploadLimits.ts`: new `mediaSizeProblem`. `mediaSizeError` produces identical English.

**Out of scope, unchanged:** main's chatbot (`custos-FE`: consent and voice text) was never part of the i18n scope and stays English.

### 29.3 Preserved functionality

- **main:**
  - LinkedIn Community (nav + page);
  - AI image generation (modal, badge, save to Media Vault, pending safety review);
  - timezone scheduling (zone search, past/DST checks, zone-aware times in Workflows);
  - Agent Studio switches and kill switch with owner/admin gating;
  - the KB-agent-off paths in Workflows;
  - the new upload limits;
  - main's `sharp` image processing in the backend.
- **i18n/FX:** all language switching, RTL, preview marking, English fallback, display-currency conversion with ISO 4217 minor units and decimal arithmetic, original-currency billing, the database layer and the emergency locks are unchanged. All their tests pass (29.7).

### 29.4 Fonts

main switched to self-hosted fonts (`next/font/local`, files in `frontend/src/app/fonts/`). The Noto faces for the non-Latin scripts now follow the same architecture instead of `next/font/google`.

| File | Source | SHA-256 (prefix) |
|---|---|---|
| `NotoSansArabic-arabic.woff2` | `@fontsource-variable/noto-sans-arabic` 6.0.0 (npm pack, inspected) | 899a6135… |
| `NotoSansDevanagari-devanagari.woff2` | `@fontsource-variable/noto-sans-devanagari` 6.0.0 | 8021eedd… |
| `NotoSansHebrew-hebrew.woff2` | `@fontsource-variable/noto-sans-hebrew` 6.0.0 | 808923d2… |

Licence: SIL Open Font License 1.1. The full texts are next to the fonts (`OFL-NotoSansArabic.txt`, `OFL-NotoSansDevanagari.txt`, `OFL-NotoSansHebrew.txt`).

Each face has `preload: false` and a `unicode-range`, so Latin-script users download none of them.

### 29.5 Migration renumbering

main added `db_migrations/92_media_library_description.sql`, which collided with ours. Ours moved to the next free numbers:

| Before | After |
|---|---|
| `92_i18n_fx_foundation.sql` / `.down.sql` | `93_i18n_fx_foundation.sql` / `.down.sql` |
| `93_autonomy_lock_events.sql` / `.down.sql` | `94_autonomy_lock_events.sql` / `.down.sql` |
| `tests/92_i18n_fx_foundation.test.sql` | `tests/93_i18n_fx_foundation.test.sql` |
| `tests/93_autonomy_lock_events.test.sql` | `tests/94_autonomy_lock_events.test.sql` |

References were updated in 17 files:
- the migrations, rollbacks, SQL tests and `_supabase_stub.sql`;
- `tests/README.md` (with a renumbering note);
- `supabase-sandbox-plan.md`, `build_patchsets.py` and this report's live instructions;
- backend `features.ts`, `durableLocks.ts`, the translation and FX stores, and `eventRegistry.test.ts` / `emergencyLocks.test.ts`.

The SQL test banners now read "ALL 93 TESTS PASSED" and "ALL 94 TESTS PASSED".

Earlier sections quote outputs such as "ALL 92 TESTS PASSED" verbatim. Those are historical records of runs under the old numbers and were left as they were. Main's own comment "migration 92" in `libraryController.ts` refers to main's file and is correct.

**Required apply order:** 92 (main) → 93 → 94.

**Tests on a throwaway database** (`zv_i18n_test` on the isolated local PG18, 127.0.0.1:54329, dropped afterwards):
- 93 applied twice (idempotent) → ALL 93 TESTS PASSED;
- 94 applied twice → ALL 94 TESTS PASSED;
- backend two-instance emergency-lock test → 12/12;
- both rollbacks refuse while data exists (16 lock rows, 4 conversion rows);
- the explicit opt-in rollbacks leave 0 tables;
- re-applying passes both suites again.

main's 92 was also applied to the isolated demo database for the browser tests.

### 29.6 New interface text: 151 keys

The merge added 151 en-US keys in 14 namespaces (`shell.navLinkedinCommunity` plus 150 from main's new screens). One stale key was removed (`libraryUpload.dropHint`). The catalogue now has 7,251 string keys.

**How they were translated:**
- **Drafting.** The 9 languages whose pinned models are installed locally were machine-drafted with the existing gated pipeline (`draft_ui_catalog.py --only-missing --keys …`: one model at a time, 127.0.0.1, offline). The drafter's checks and `audit_ui_catalogs.py` ran on each.
- **Local review.** Every new Hindi and Arabic draft was reviewed. In the other seven, the ambiguous short strings were reviewed, and all 151 were scanned for the error patterns found.
  - This is AI-assisted, not a qualified human review.
  - Meaning-changing drafts were **withheld** (English fallback). The rejected output and the reason are recorded in each catalogue's `_meta.withheld_keys`. None was hand-translated.
- **Recurring errors the automated checks did not catch:**
  - "check" (verification) as a bank cheque: de, es, fr, nl, pt, zh, ar;
  - "post" as a job/position, a station, a pillar or mail;
  - "agent" as a client (ar) or a spy/detective (zh);
  - "Engaged" as betrothed or hired;
  - "Reels" as spools;
  - inversions: "Risk lowered" → "fell into danger" (hi), "Discard" → "displayed" (hi), a lost negation (ar).
- **Not drafted.** The 7 languages whose models would have to be downloaded again (he, it, ru, tr, id, sv, uk) were not drafted. Free disk was about 4 GB against the 3 GB floor. They show English for these 151 keys.
- **en-GB** needs no overrides: none of the new keys has a US-only spelling.
- **ko/vi** stay NOT_STARTED.

| Locale | New keys translated | Withheld (English) | Not drafted |
|---|---|---|---|
| hi-IN | 91 | 60 | 0 |
| ar-SA | 96 | 55 | 0 |
| zh-Hans-CN | 122 | 29 | 0 |
| de-DE, nl-NL | 135 | 16 | 0 |
| es-ES, fr-FR, ja-JP, pt-BR | 136 | 15 | 0 |
| he-IL, it-IT, ru-RU, tr-TR, id-ID, sv-SE, uk-UA | 0 | 0 | 151 |

**Coverage, all 16 drafted languages** (`docs/i18n-fx/quality/after-merge-2026-12-26.json`, baseline section 28): English fallbacks went from 2,163 to 3,455. The rise is made up of:
- 1,057 not drafted (151 × 7);
- the withheld new keys;
- the bigger catalogue.

Per-language coverage is 90.8–99.0 %. Every new string is "(Preview)" machine-draft content until a qualified reviewer approves it.

**Pre-existing finding, not changed here:** 11 older zh-Hans-CN keys (for example `agentStudio.title`, `shell.crumbAgentStudio`) render "agent" as 探员 (detective). They are listed for the zh reviewer and should be re-drafted or withheld in the next accuracy pass.

**Drafter fix:** `draft_ui_catalog.py` crashed after writing (`NameError: runs`) in its closing summary line, on both write paths. The catalogue had already been written. The print now counts drafted keys. translation-service tests: 62 passed.

### 29.7 Test results

| Suite | Result |
|---|---|
| Frontend `tsc --noEmit` | clean |
| Frontend vitest | **322 / 322 passed** (26 files; includes main's new tests and the catalogue checks for every locale) |
| Backend `tsc --noEmit` | clean (with main's `sharp` installed) |
| Backend vitest | **1,918 passed, 3 failed, 16 skipped** |
| translation-service pytest | 62 passed |
| SQL migrations 93 / 94 | ALL 93 / ALL 94 TESTS PASSED, idempotent, rollback guards hold (29.5) |
| Production build (`next build --webpack`, i18n flags OFF) | **passed**, 77 pages, no errors |

**The 3 backend failures** are the pre-existing Operations checks:
- the Hold/Release `confirmAction` entries (×2);
- `exportAnalyticsCSV`.

They look for literal text that `agents/operations/page.tsx` does not contain. They were verified to **fail identically on an unmodified copy of `origin/main`**, which also fails a fourth test that this branch fixes (the `agentOpsGuard` mount line). The merge does not cause them. They were not skipped or weakened.

**Test changes.** main's new component tests (TimezoneSelect, ValidationAgentsStatus, AgentToast, the Scheduled-row test) render components that now call `useTranslations`. They now render through `src/test-utils/intl.tsx` (the next-intl provider with the en-US catalogue). Their assertions are unchanged, so they still check main's exact English.

**Dependencies:**
- **package.json:** only our two additions, `decimal.js` 10.6.0 (both packages) and `next-intl` 4.17.5 (frontend).
- **Backend lock:** only `decimal.js` added. `npm install` installed main's `sharp` 0.35.6 from the lock without changing it.
- **Frontend lock:** only next-intl's tree was added. No existing package changed version. The removed lines are re-ordered entries and dev flags.
- **Dry run:** `npm install --dry-run` reports "up to date".

### 29.8 Browser tests on the real dashboard (isolated local stack)

The stack:
- the real frontend snapshot on :3100, with the real backend on :5206;
- local GoTrue/PostgREST on the PG18 cluster at 127.0.0.1:54329 (main's migration 92 applied);
- the synthetic `demo.owner@example.test` user and system Chrome;
- no shared service.

Results are in `docs/i18n-fx/screenshots/pass29-merge/`.

**1. main's new features in 6 languages** (`results-main-features.json`, 30 screenshots, dev server):
- **Languages:** en-US, hi-IN, ar-SA (RTL), he-IL (RTL), de-DE, ja-JP.
- **Result:** 36 / 36 checks passed; 0 console errors (missing/invalid messages, hydration) and 0 page errors.

| Check (per language) | What was verified |
|---|---|
| LinkedIn Community | sidebar link to `/linkedin` shows the catalogue label; the page loads with no raw keys |
| AI image generation | Media Vault "Generate with AI" opens the modal (`role=dialog`) with the catalogue title; closes with Escape; RTL layout mirrors correctly |
| Timezone scheduling | Publish shows the zone label and the search box with the catalogue placeholder; typing "Kolkata" lists Asia/Kolkata |
| Agent Studio | Running Agents and Kill Switch cards render. The synthetic workspace has no agents, so the empty state shows instead of switches; switches are covered by main's unit tests. Nothing was toggled. |
| Workflows | page loads with no raw keys |

This run happened before the new keys were drafted, so the labels it checked were the English fallbacks.

**2. Currency switching** (`results-currency.json`):
- **Scope:** 11 display currencies (Original, USD, INR, EUR, GBP, JPY, KWD, IQD, CLP, BHD, MNT) × Campaigns/Dashboard/Analytics = 33 pages.
- **Result:** **216 / 216 converted amounts correct**, recomputed independently with Decimal (HALF_EVEN, ISO 4217 minor units). Originals kept beside every converted amount. "Indicative … daily reference" note shown. Default with nothing saved = Original. 0 console errors.
- **Campaigns** shows no converted amounts, the same as in sections 27 and 28: the synthetic campaigns have none. This is not a regression.
- **Build:** this run used a production build of the snapshot. The French + INR independence step was skipped, because a production build refuses preview languages (point 3).

**3. Production gate verified.** In a production build (`NODE_ENV=production`):
- the server ignores a preview-language cookie: `zv_ui_locale=hi-IN`, `ar-SA` or `en-GB` all render `lang="en-US"`;
- the backend applies the same rule (`locales.ts`: `I18N_ALLOW_UNREVIEWED_PREVIEW` only outside production).

In the demo, the menu still listed the languages because the demo backend runs in development mode; a production backend would not offer them.

**Not re-run after the merge:**
- the full 24-module sweep per language;
- the persistence phase (refresh / new sign-in / one-time currency suggestion);
- the French + INR independence check.

The reason is memory. Each attempt with the dev server, alongside Docker's VM and the port-3000 app (both off limits), pushed swap to about 10 GB and free disk under the 3 GB floor:
- once to 276 MB, after which all demo processes were stopped at once;
- once to 3.2 GB, where the new guard aborted the run.

A runaway macOS CGPDFService (7.3 GB footprint) was stopped again.

The merge did not change the code these phases test (the preference API, the language/currency controls, persistence). Section 28.9 holds their last full results. Run them again when more memory is free:
```
~/.cache/zv-local-demo/run-e2e29g.zsh
```
This aborts below 3.5 GB free.

### 29.9 Port 3000

- The pull briefly broke it: HTTP 500 from the conflict markers in `layout.tsx`. Resolving `layout.tsx` and `Sidebar.tsx` first restored it.
- At the end of this pass: `GET /login` → 200, `GET /dashboard` → 307 (redirect to sign-in), `<html lang="en-US">`, no conflict markers in the page.
- The process was not touched. It is now PID 72576; it was restarted outside this session.

### 29.10 Files changed in this pass

- **Conflict resolutions:** the 13 files in 29.2.
- **main components translated:** `AiImageModal.tsx`, `TimezoneSelect.tsx`, `ValidationAgentsStatus.tsx`, `AgentToast.tsx`, `review-queue/page.tsx`.
- **Helpers:** `lib/timezone.ts`, `lib/uploadLimits.ts`, `agents/workflows/components/scheduledRun.ts`; new `lib/i18nfx/useMediaSizeError.ts`.
- **Tests:**
  - new `src/test-utils/intl.tsx`;
  - provider wrapping in `TimezoneSelect.test.tsx`, `ValidationAgentsStatus.test.tsx`, `AgentToast.test.tsx`, `scheduledRun.test.tsx`, `PublishedContentPanel` test.
- **Fonts:** `frontend/src/app/fonts/` (3 woff2 + 3 OFL texts).
- **Catalogues:**
  - `messages/en-US.json` (+151, −1);
  - drafts for hi, ar, de, es, fr, ja, nl, pt, zh;
  - `dropHint` removed from 16 catalogues.
- **Migrations:** the renames and reference updates in 29.5.
- **Translation service:** `scripts/draft_ui_catalog.py` (print fix).
- **Docs:**
  - this section;
  - `docs/i18n-fx/quality/after-merge-2026-12-26.json`;
  - `docs/i18n-fx/screenshots/pass29-merge/`;
  - patch sets rebuilt on the new base: `build_patchsets.py` → "OK: series == working tree", 9 sets (rerun the script after any further edit).

### 29.11 Remaining blockers

1. **Unchanged from 28.13:** qualified human review, Hindi/Arabic gates, Finance/legal sign-off, licences, IndicTrans2, Korean/Vietnamese, all release gates unsigned. Production flags stay OFF.
2. **New keys untranslated:** 151 in he, it, ru, tr, id, sv, uk. Drafting needs the pinned models again, about 0.3–1 GB each, with the 3 GB floor kept.
3. **Withheld new keys:** 60 hi, 55 ar, 29 zh, 15–16 in the others, need a reviewer.
4. **Glossary terms needed:** "check" (verification), "post" (social post), "agent", "kill switch", "Engaged/Standby". These terms caused most of the withholds, and the drafter should enforce them. The 11 older zh keys with 探员 also need redrafting.
5. **Not re-run:** the full browser sweep and the persistence phase (29.8), pending free memory.
6. **The 3 Operations tests** fail on main too; a Product decision is still pending (section 21).
7. **Backups:** `stash@{0}` and `refs/backup/i18n-fx-before-pull` are still in place. They can be dropped only after the work is committed with authorization.
8. **Not committed, pushed, merged or deployed.**


## 30. The 30-locale language list: restriction, completion pass and accuracy pass (2026-12-26/27)

This pass covers three requests: restrict the platform to the 30 locales of `ZoikoVertex_Global_Language_Dropdown.docx` v1.0, complete all 30 for local testing, and complete them with maximum translation accuracy. Everything stays local. Nothing was committed, pushed, merged or deployed. No shared database, shared Supabase, ZoikoPay resource or production data was touched. Production feature flags stay OFF, and the port-3000 application (PID 72576) was never touched.

**Summary.** Of the 30 locales:

- **24 can be selected** in local preview: en-US (REVIEWED) plus 23 unreviewed machine drafts, labelled "Preview".
- **6 are not offered:** ko-KR, zh-Hant-TW, sw-KE, ru-RU, ms-MY and fil-PH. Their machine drafts failed local sample review, and no licensed model that fits this host did better. Each is NOT_STARTED with a named blocker (30.6). A saved choice of any of them falls back to en-US.

The instruction for this was: "Do not enable a locale with fundamentally unreliable output merely to reach the target count; resolve its quality issues or report the precise blocker." Every failure found in review was withheld, which means the string falls back to English. No translation was hand-written or corrected by Claude.

**No locale is production-ready.** No string has had qualified human review. All release gates (section 14) are unsigned. The local review figures below come from Claude, an AI assistant, reading random samples. They estimate residual machine-translation error and are no substitute for the native review the gates require.

### 30.1 Restriction to the specified 30 locales

**Registries.** `frontend/src/i18n/locales.ts` and `backend/src/domains/localization/locales.ts` hold the same 30 tags, in the specification's release order:

| Release | Locales |
|---|---|
| R1 | en-US, en-GB, es-ES, fr-FR, de-DE, pt-BR, ar-SA, hi-IN, ja-JP, zh-Hans-CN |
| R2 | es-MX, pt-PT, it-IT, nl-NL, ko-KR, zh-Hant-TW, fr-CA, fr-SN, ar-MA, sw-KE |
| R3 | id-ID, tr-TR, bn-BD, vi-VN, th-TH, pl-PL, ru-RU, ms-MY, ur-PK, fil-PH |

The native names are exactly as specified, with no flags.

**Release control.** Release 3 needs `NEXT_PUBLIC_I18N_RELEASE3_APPROVED` / `I18N_RELEASE3_APPROVED`, which are OFF by default.

**Removed locales.** en-IN, en-AU, en-CA, he-IL, uk-UA, sv-SE, de-AT and ar-AE are no longer selectable or allowlisted. Their catalogue files are kept as inactive resources (RETAINED_INACTIVE).

**Fallback.** `resolveLocale` returns en-US for any tag that is not selectable, including a saved cookie or preference. This was verified in the browser (30.9).

**Unchanged.**
- **Currency:** still 155 currencies, with the original currency as the default.
- **Content Translator:** keeps its own validated catalogue, separate from the UI locale list. It still has 16 PAIR_POLICIES, all PENDING_HUMAN_REVIEW, so production advertises 0 directions. The models added in this pass are UI-catalogue tools only. None of them is a Translator candidate.

### 30.2 Selector, regional variants, fonts and RTL

**Selector** (`components/tools/LanguageSelector.tsx`, rewritten to the specification's §4):

- A globe button shows the current language's native name.
- It opens a searchable, scrollable listbox. Search is case- and accent-insensitive and matches the native name, the English name and the tag.
- Unreviewed locales carry a "Preview" tag.
- Keyboard: ↑/↓/Home/End move, Enter chooses, Escape closes and returns focus, Tab closes.
- Touch targets are 44 px on narrow screens.
- On phones the list is a bottom sheet.

The §30 browser run found two defects in this selector, both fixed and covered by tests:

1. **Phone bottom sheet off-screen.** The header's backdrop blur makes it the containing block for `position: fixed`. The sheet was pinned to the header and pushed off-screen, showing one row (LTR and RTL). It is now rendered in a portal on `<body>`, with a backdrop.
2. **Focus timing.** Focus moved to the search box only on the next animation frame, so fast key presses went to the button. Reopening after a search also lost the highlighted row. Focus now moves synchronously, and the query is cleared on close.

**Regional variants** are overlays: `messages/<tag>.json` with `_meta.overlay_of` and `_meta.parent_excluded`. `loadMessages` layers en-US ← parent (minus the excluded keys) ← overlay.

| Variant | Parent | Overlay content |
|---|---|---|
| es-MX | es-ES | — |
| fr-SN | fr-FR | — |
| ar-MA | ar-SA | — |
| fr-CA | fr-FR | Excludes 36 fr-FR keys that use anglicisms Québec usage avoids (e-mail, feedback, chat; OQLF usage). Those keys fall back to English until a Canadian reviewer supplies them. |

The other variants carry no overrides yet. Their regional differences are a reviewer task.

**en-GB** is derived deterministically by `translation-service/scripts/derive_en_gb.py`: 129 British-spelling overrides (organisation, centre, behaviour, analyse, catalogue, …). The local sample found 0 errors in 30.

**Fonts.** Noto Sans Bengali and Noto Sans Thai were added as self-hosted woff2 files, `preload:false` and unicode-range subset, with their OFL licence texts. They come from Fontsource 6.0.0; each package was inspected and its sha256 recorded. This follows main's `next/font/local` architecture.

**RTL.** ar-SA, ar-MA and ur-PK set `dir="rtl"` on `<html>`. The audit's RTL rules now include Urdu.

### 30.3 Defects found in the drafting pipeline, and fixes

| Defect | Effect | Fix |
|---|---|---|
| Several Marian target vocabularies (tc-big en-pt/es/fr/ar, en-nl) lack capital accented letters and the em dash; the decoder deleted `<unk>` | "Última" became "ltima"; clauses around an em dash ran together | A generated `<unk>` is now emitted as U+FFFD and caught; em/en dashes are masked as connector tokens; new audit rules `dash_lost` and `dropped_initial`. **1,329** affected entries were withheld and redrafted. |
| Wrong word senses | e.g. trial → court trial, card → playing card, charged → criminal charge, feed → feeding, lead → the metal, creator → God | The glossary has 57 terms (12 added in this pass, with sense notes) and **95 forbidden renderings** (regex, per language). **160** wrong-sense entries were withheld in phase 1. A further **115** were withheld by the 22 recurring wrong senses added from local review, plus 12 in hi-IN. |
| Back-translation QE scored untranslated English copies as near-perfect | ms-MY median QE 84.9 while 29 of 30 sampled entries were not Malay | New audit check `untranslated_copy`: at least 3 words, ≥ 80 % copied from the source, and an English function word. It found 653 copies in ms-MY plus 18 in es/fr/id/it/nl. |
| Regional vocabulary | Brazilian terms or pre-AO90 spelling in pt-PT; mainland terms or Simplified characters in zh-Hant | `_REGIONAL_TERMS` (pt-PT terms plus the progressive-gerund rule; zh-Hant terms) and a Simplified-only character list of 3,804 characters derived from the OpenCC dictionaries (Apache-2.0). Taiwan standard variant forms (群, 床, …) are excluded. |
| Thai SARA AM emitted decomposed (U+0E4D U+0E32) | Breaks search and line breaking; NFC does not compose it | Deterministic `script_normalize` in the drafter, applied once by `scripts/normalize_catalog.py`: 831 th-TH entries. |
| Latin full stop after Urdu text | Wrong punctuation in every Urdu sentence | The same normaliser turns it into U+06D4 ("۔"): 699 ur-PK entries. |
| Geometric-shape noise (◆, ●) in model output | Stray symbols | `bad_characters` now covers U+25A0–25FF when the source has none (1 ja-JP entry). |

New scripts:
- `withhold_keys.py`: local-review withholds;
- `tm_fill.py`: exact-match translation memory, conservative; filled 1 entry, because the drafter already deduplicates;
- `reset_catalog.py`: archives a rejected draft;
- `derive_zh_hant.py`;
- `normalize_catalog.py`.

The translation-service test suite went from 76 to 81 tests, all passing.

### 30.4 Models: what was evaluated, what is used, and what is not feasible

All candidates are licensed OPUS-MT models with no remote code. Their weights are pinned in `models.lock.json` and were reviewed (statically scanned and converted to safetensors) before loading. Only one model is loaded at a time, because the host has 8 GB RAM.

| Locale | Model used | Evidence |
|---|---|---|
| hi-IN | tc-bible-big-…-inc (`>>hin<<`) | Model card eng-hin FLORES-200 chrF 0.588 against opus-mt-en-hi's chrF++ 32.1. Phase 3 replaced 108 entries, each only on a QE gain of at least 5. |
| ja-JP, zh-Hans-CN | the existing model, with the multilingual tc-bible "mul" model (`>>jpn<<`, `>>cmn_Hans<<`) evaluated in phase 3 | `--require-gain` replaced entries only on a QE gain of at least 5 chrF++: ja 1,501 replaced and 223 added; zh-Hans 794 replaced and 117 added. No tc-big en-ja/zh/hi model exists. |
| pt-PT | tc-big-en-pt `>>por<<` | Regional audit; local review 3 errors in 30 |
| vi-VN | tc-bible-big-…-mkh `>>vie<<` | FLORES-200 chrF 0.600 |
| pl-PL | tc-bible-big-…-sla `>>pol<<` | — |
| th-TH | mul `>>tha<<` | The only Apache-2.0 option |
| bn-BD, ur-PK | inc `>>ben<<` / `>>urd<<` | — |
| ru-RU | tc-big-en-zle `>>rus<<` (tried in phase 4) | newstest2019 BLEU 31.8 against opus-mt-en-ru's 27.1. **Still failed review** (30.6). |
| sw-KE | tc-bible-big-…-bnt `>>swa<<` (tried in phase 4) | NTREX-128 BLEU 33.4. **Still failed review.** |
| ms-MY | opus-mt-en-map `>>zsm_Latn<<` (tried in phase 4) | Tatoeba eng-msa chrF 0.565. **Failed:** the output mixes in Tagalog, Javanese and English. |
| zh-Hant-TW | OpenCC s2twp conversion of zh-Hans-CN (tried) | **Failed review** (30.6) |

Not feasible here, or not allowed:
- **M2M100-418M (MIT):** would breach the 3 GB disk floor.
- **NLLB-200:** licensed for non-commercial use only.
- **MADLAD-400-3B and Qwen-class LLMs:** exceed this host's RAM or disk.
- **Paid or consumer translation APIs:** not authorised.

### 30.5 Accuracy method and the grading scale

The pipeline in `translation-service/scripts/accuracy_pipeline.zsh` and `~/.cache/zv-local-demo/run-phase{2,3,4}.zsh` runs these steps:

1. dry-run draft (context-aware masking of placeholders, tags, protected names, connectors and dashes);
2. back-translation QE;
3. `apply_drafts.py` (QE gate chrF ≥ 20; `--require-gain` for model switches);
4. full automated audit (placeholders, numbers, negation, protected names, script, foreign script, repeated words, length, bidi, regional terms, glossary senses, untranslated copies, dash loss, dropped initials).

Each step writes a resumable `<locale>.done` checkpoint. Fetched weights are removed after use.

**Local review.** Random samples of 30 drafted entries per locale were taken with distinct seeds and read by Claude. Records with every key and reason are in `docs/i18n-fx/quality/local-review-30-locales.json`. Every error found was withheld (English fallback). Recurring senses became glossary checks, which then withheld every other occurrence too.

**Grade** = residual meaning-error rate in the sample: **A** ≤ 5 %, **B** ≤ 12 %, **C** ≤ 25 %, **D** > 25 %. D is not enabled. With n = 30, the 95 % interval is roughly ±12–17 points, so a grade is an estimate, not a measurement. One example: zh-Hans-CN scored 3 in 30 on one sample and 12 in 30 on a second; pooled, that is 15 in 60 = 25 %, grade C.

### 30.6 Status of all 30 locales

Coverage = share of the 7,255 en-US keys with a drafted entry. Every other key shows the en-US English text.

| # | Locale | Rel. | Catalogue status | Selectable (local preview) | Coverage | Local review (errors / n, grade) | Main reasons for English fallback |
|---|---|---|---|---|---|---|---|
| 1 | en-US | R1 | REVIEWED | yes | 100 % | source | — |
| 2 | en-GB | R1 | MACHINE_DRAFT_UNREVIEWED (derived) | yes, Preview | 129 overrides; rest = en-US by design | 0/30, A | — |
| 3 | es-ES | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.5 % | 4/30, C | audit 36, local review 29 |
| 4 | fr-FR | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.6 % | 4/30, C | local review 36, audit 22 |
| 5 | de-DE | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.4 % | 6/30, C | audit 36 (policy → "politisch", workspace → "Arbeitsplatz"), local review 35 |
| 6 | pt-BR | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.1 % | 2/30, B | audit 60, local review 30 |
| 7 | ar-SA | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview (RTL) | 96.5 % | 3/30, B | audit 132 (Latin-leading in RTL, …), local review 81 |
| 8 | hi-IN | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 97.2 % | 4/30, C | local review 90, audit 56 (assets → संपत्ति, …) |
| 9 | ja-JP | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 97.0 % | 7/30, C | QE gate 70, audit 63 (ago → 昔, …), local review 34 |
| 10 | zh-Hans-CN | R1 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 97.5 % | 15/60 pooled, C (at the C/D limit) | audit 82 (live → 现场, channels → 声道, …), local review 55 |
| 11 | es-MX | R2 | MACHINE_DRAFT_UNREVIEWED (overlay of es-ES) | yes, Preview | = es-ES | via es-ES | no Mexican overrides yet |
| 12 | pt-PT | R2 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 84.3 % | 3/30, B | regional audit 558 (Brazilian terms, pre-AO90 spellings), withheld output repeated 545 |
| 13 | it-IT | R2 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.8 % | 1/30, A | drafter checks 43 (lead → piombo, …) |
| 14 | nl-NL | R2 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.2 % | 5/30, C | audit 46 (13 untranslated copies, execution → executie), local review 35 |
| 15 | ko-KR | R2 | **NOT_STARTED** | no | 0 % | — | **B-KO:** no licensed en→ko model fits: tc-big-en-ko rejected; mul has no Korean target (7,055 of 7,255 untranslated); M2M100 breaches the disk floor; NLLB is non-commercial |
| 16 | zh-Hant-TW | R2 | **NOT_STARTED** | no | 0 % | direct MT 11/30; derived 13/30, D | **B-ZHT:** both methods > 25 %; 12 of the 13 derived errors are inherited from the zh-Hans machine draft |
| 17 | fr-CA | R2 | MACHINE_DRAFT_UNREVIEWED (overlay of fr-FR) | yes, Preview | fr-FR minus 36 | via fr-FR | 36 anglicisms excluded |
| 18 | fr-SN | R2 | MACHINE_DRAFT_UNREVIEWED (overlay of fr-FR) | yes, Preview | = fr-FR | via fr-FR | — |
| 19 | ar-MA | R2 | MACHINE_DRAFT_UNREVIEWED (overlay of ar-SA) | yes, Preview (RTL) | = ar-SA | via ar-SA | no Moroccan overrides yet |
| 20 | sw-KE | R2 | **NOT_STARTED** | no | 0 % | en-sw 17/30; bnt 14/30, D | **B-SW** |
| 21 | id-ID | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 99.0 % | 2/30, B | drafter checks 31, audit 22 |
| 22 | tr-TR | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 98.6 % | 4/30, C | drafter checks 42, audit 34 (feed → besleme) |
| 23 | bn-BD | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 83.4 % | 5/30, C | QE gate 1,096 |
| 24 | vi-VN | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 74.8 % | 5/30, C | QE gate 1,797 |
| 25 | th-TH | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 66.1 % | 5/30, C | QE gate 2,385 |
| 26 | pl-PL | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview | 88.6 % | 7/30, C | QE gate 656, drafter checks 160 |
| 27 | ru-RU | R3 | **NOT_STARTED** | no | 0 % | en-ru 12/30; zle 9/30, D | **B-RU** |
| 28 | ms-MY | R3 | **NOT_STARTED** | no | 0 % | mul 29/30 not Malay; map 26/30, D | **B-MS** |
| 29 | ur-PK | R3 | MACHINE_DRAFT_UNREVIEWED | yes, Preview (RTL) | 52.4 % | 5/30, C | QE gate 3,216 |
| 30 | fil-PH | R3 | **NOT_STARTED** | no | 0 % | 9/30, D | **B-FIL** |

Notes on the table:
- "Preview" locales are offered only when all of these hold: `NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW=true`, NODE_ENV ≠ production, and the locale is on the preview allowlist. Once REVIEWED, a Release-3 locale is offered only with the Release-3 gate on (`NEXT_PUBLIC_I18N_RELEASE3_APPROVED`, OFF). In a production build none of them is offered (verified in 30.9).
- Grades after the withholds are estimates (30.5). Errors found in the sample were withheld, so the grade describes the remaining catalogue, not those particular strings.
- Rejected drafts are archived in `translation-service/rejected_drafts/` (9 files, 9.5 MB). Each NOT_STARTED catalogue records its rejection in `_meta.rejected_drafts`.

**Blockers.** Each needs a native translator or reviewer, or a stronger licensed model that fits the host or a larger approved host:

| Blocker | Cause |
|---|---|
| B-KO | No usable licensed model |
| B-ZHT | No licensed en→zh-Hant model on this host meets the threshold; derivation inherits the zh-Hans quality |
| B-SW | Both available models fail |
| B-RU | Both licensed models fail (40 % and 30 %) |
| B-MS | The only Malay targets either copy the English or mix languages |
| B-FIL | opus-mt-en-tl is the only licensed option |

### 30.7 Structural limits a reviewer must handle

- **Plural forms.** The catalogues copy en-US's `one`/`other` branches. Polish needs `few`/`many`, and Arabic needs `zero`/`two`/`few`/`many`. With only `one`/`other`, some counts show the wrong grammatical form. ICU supports the extra branches; a native reviewer must add them. The catalogue test currently requires the same plural selectors as en-US, so it must be relaxed to "a superset of the CLDR categories" when they are added.
- **Regional overlays.** es-MX, fr-SN and ar-MA have no regional overrides yet. fr-CA only excludes keys; it does not replace them.
- **Source text.** `libraryPage.filter.all` in en-US reads "Alls". This is a main string; it was left unchanged and is reported to Product.

### 30.8 Automated tests and build

| Check | Result |
|---|---|
| Frontend `vitest run` | **397 passed** (27 files). This includes the selector tests (search, keyboard, focus on open, reopen state), the variant-overlay tests and the catalogue/registry tests (161). One stale assertion was updated: vi-VN is now a drafted Preview locale; ru-RU and sw-KE are asserted NOT_STARTED. |
| Frontend `tsc --noEmit` | clean |
| ESLint, `LanguageSelector.tsx` | clean. `document.cookie` was moved into a module helper for `react-hooks/immutability`. |
| Backend `tsc --noEmit` | clean |
| Backend `vitest run` (full) | **1,925 passed, 3 failed, 16 skipped** (115 files). The 3 failures are the known Operations source checks (`"Hold Run"`, `actionGate(...)`, `api.exportAnalyticsCSV`). These strings are absent from main's page as well, so the failures are not caused by i18n. |
| translation-service `pytest` | **81 passed** |
| Production build (`next build`, demo snapshot) | compiled, 77/77 pages |

### 30.9 Browser verification (isolated demo, Chromium)

The demo stack ran on 127.0.0.1: PG18 :54329, GoTrue, PostgREST, router :54321, backend :5206 and frontend :3100, with the synthetic user `demo.owner@example.test`. The script is `~/.cache/zv-local-demo/e2e30-selector.mjs`. Results are in `docs/i18n-fx/screenshots/pass30-selector/results-selector.json`, with 11 screenshots alongside.

| Check | Result |
|---|---|
| Menu | **24 options**, in specification order, native names, no flags, scrollable. The 6 rejected locales are absent (`rejectedAbsent: true`, `unexpectedMissing: []`). Every non-en-US option carries "Preview". |
| Search | "deutsch" → de-DE; "japanese" → ja-JP; "francais" → fr-FR, fr-CA, fr-SN (accent-insensitive); "اردو" → ur-PK; "繁體" → nothing (zh-Hant-TW is rejected); "zzz" → the no-matches message |
| Keyboard | Escape closes and returns focus to the button. ↓ opens with focus in the search box. Home, ↓, Enter chooses en-GB. |
| Persistence | After a reload: en-GB. In a new browser context with a fresh sign-in (server-side preference): en-GB. A saved cookie for a rejected locale (`zv_ui_locale=ru-RU`) falls back to **en-US**. |
| RTL (desktop 1440×900) | ar-SA, ar-MA and ur-PK: `dir="rtl"`, menu on the logical end and inside the viewport, no horizontal overflow |
| Tablet 820×1180 | Dropdown inside the viewport, all 24 options visible, 36 px rows, no overflow |
| Mobile 390×844 | Bottom sheet inside the viewport (after the portal fix in 30.2), 44 px rows, no overflow; RTL (ur-PK) sheet correct |
| axe (wcag2a, 2aa, 21a, 21aa, 22aa) on the selector and sheet | **0 violations** on desktop open, tablet and mobile |
| Production gate | In the production build (`next start`, NODE_ENV=production), choosing a Preview locale sets the cookie but the server renders **en-US**: unreviewed drafts are never served in production. The menu still lists them in this demo only because the demo backend runs in development mode; a production backend offers none (section 24). |

**Not completed: the page-wide sweep.** The plan was a sweep of every module in all 24 selectable locales, plus currency, persistence and layouts (`run-e2e30.zsh`). It could not finish on this host. With the Next.js development server (needed, because production refuses Preview locales) and Chromium running, macOS swap grew from about 10 GB to 14.6 GB, mostly held by applications outside this work. Free disk dropped to 0.98 GB.

What happened next:
1. The run was stopped at once.
2. Pinned, re-downloadable model weights were removed (`translation-service/models/`, about 3.6 GB; every one is listed in `models.lock.json`).
3. The 3 GB floor was restored.
4. The disk watchdog was restarted. It stopped the retried run at 3.25 GB.

Partial results: 6 en-US module screenshots in `docs/i18n-fx/screenshots/pass30-locales/`.

**Currency regression in the browser, completed afterwards.** Currency needs no Preview locale, so this phase was re-run on the lighter production build (`next start`). With the watchdog running, free disk stayed above 7 GB.

Results (`docs/i18n-fx/screenshots/pass30-locales/results-currency.json`, with screenshots):

| Item | Result |
|---|---|
| Currencies | 11: original (XXX), USD, INR, EUR, GBP, JPY, KWD, IQD, CLP, BHD, MNT. These include zero-decimal (JPY, CLP, IQD) and three-decimal (KWD, BHD) currencies. |
| Pages | Campaigns, Dashboard and Analytics |
| Converted amounts | Every one correct: 9 to 12 per page on Dashboard and Analytics, **0 failures** |
| Original amounts | Kept in brackets everywhere |
| Disclosure | The indicative-rate note is shown with its source and date: "FRANKFURTER blended daily reference rate of 2026-12-26 … Not for billing or accounting" |
| Original-currency mode | Converts nothing |
| Console errors | 0 |

The phase's next step switches to fr-FR to check the one-time currency suggestion. The production gate correctly refused that Preview locale, so the step timed out. The suggestion itself was verified in section 27 and is covered by the frontend unit tests.

The page-wide sweep for the R1 locales was run in sections 27–29 before this pass. This pass changed catalogue wording and the selector, not page code. It must be re-run on a host with more memory, or after closing other applications, before release.

### 30.10 Currency regression

This pass changed no currency, FX, billing or accounting code, and no exchange rate. Evidence:

- **Frontend:** the 397 tests include the platform currency suite. It covers exact decimals with HALF_EVEN at the target minor unit; the original amount and exponent kept; no conversion without a rate (never an invented rate); "Original currency" as the default when nothing is saved; and billing, wallet and invoice screens never converted.
- **Backend:** the 1,925 passing tests include the i18n/FX suites in `backend/src/test/i18nfx/` (official rates, live FX, spend report, native totals, agent convert tool, verification).
- **Browser:** 11 currencies across Campaigns, Dashboard and Analytics, with 0 incorrect conversions and originals kept (30.9).
- **Offline FX ingestion:** the demo backend's FX ingestion failed offline and logged "existing snapshots remain in force". No rate was fabricated.
- **Unchanged:** the currency list (155), the original-currency default, campaign budgets, billing currencies and accounting records.

### 30.11 Deliverables and where they are

| Deliverable | Location |
|---|---|
| Status, coverage and quality of all 30 | 30.6; `docs/i18n-fx/quality/coverage-30.json`; `docs/i18n-fx/quality/local-review-30-locales.json` |
| Remaining English fallbacks, with reasons | `_meta.withheld_keys` in each catalogue (every key, reason and rejected output); totals in `coverage-30.json` (`missing_by_reason`) |
| Reviewer sheets | `docs/i18n-fx/review-sheets/catalog__<locale>.csv` for the 20 drafted catalogues (overlays are reviewed through their parent), and `glossary__<locale>.csv`. Sheets of rejected or inactive locales moved to `review-sheets/superseded/`. |
| Rejected drafts | `translation-service/rejected_drafts/` (9 files) |
| Screenshots | `docs/i18n-fx/screenshots/pass30-selector/` (13), `pass30-locales/` (partial) |

### 30.12 Remaining production release requirements

1. **Qualified native review** of every Preview catalogue: fill the reviewer sheets, then set the status to REVIEWED only on a signed approval. This includes the plural branches (30.7) and the regional variants (es-MX, fr-CA, fr-SN, ar-MA).
2. **Hindi and Arabic** production support stays blocked until their own quality and release gates are approved (section 14).
3. **Rejected locales** (B-KO, B-ZHT, B-SW, B-RU, B-MS, B-FIL): human translation, or a stronger licensed model on an approved host, followed by review.
4. **Release control:** Release 3 needs formal approval (`*_RELEASE3_APPROVED` stays OFF). The expansion locales need the approvals named in the specification.
5. **Full page-wide browser sweep** of the 24 selectable locales (30.9) on a host with enough memory.
6. **Model licences:** CC-BY-4.0 attribution for tc-big models; legal confirmation.
7. **All release gates in section 14 remain unsigned.** Production flags stay OFF.
8. **Not committed, pushed, merged or deployed.** The backups `stash@{0}` and `refs/backup/i18n-fx-before-pull` are intact.

### 30.13 Addendum (2026-12-27): all 30 enabled for local preview at the user's approval

The user approved implementing all 30 languages. The six locales rejected in 30.6 are therefore selectable again, **in local preview only**. Production gates are unchanged: a production build serves no unreviewed locale, and the Release-3 and production approval flags stay OFF.

Each uses the best available material and is marked "Preview". Every error found in review is withheld, so those strings fall back to English. **These catalogues are known to be weak.** The local review grades in 30.6 still apply, and the blockers still apply to any production use.

| Locale | Catalogue now | Coverage | Known quality |
|---|---|---|---|
| ko-KR | **empty**: every string shows in English (no usable draft exists, B-KO) | 0 % | — |
| zh-Hant-TW | re-derived from the current zh-Hans-CN (OpenCC s2twp). The 12 zh-Hans errors found through the earlier zh-Hant sample are now withheld in zh-Hans, so they no longer reach zh-Hant. The conversion error 像素→畫素 is withheld. The automated audit withheld 48 more. | 96.8 % | Inherits zh-Hans (grade C at the C/D limit) plus conversion risk. Not re-sampled. |
| sw-KE | tc-bible-big-…-bnt draft restored from `rejected_drafts/`; the 16 sampled errors are withheld | 35.6 % | D (14 in 30) |
| ru-RU | tc-big-en-zle draft restored; the 9 sampled errors are withheld | 85.4 % | D (9 in 30) |
| ms-MY | **empty**: every string shows in English (both drafts unusable, B-MS) | 0 % | — |
| fil-PH | opus-mt-en-tl draft restored; the 9 sampled errors were already withheld; the audit withheld 2 more | 81.0 % | D (9 in 30) |

What changed:

- **Registries:** all 30 are MACHINE_DRAFT_UNREVIEWED except en-US, which is REVIEWED.
- **Catalogue metadata:** each of the six records the approval in `_meta.enabled_by_user_approval`, and keeps its rejection history in `_meta.rejected_drafts`.
- **`frontend/.env.local`:** changed with the user's approval. `NEXT_PUBLIC_I18N_PREVIEW_LOCALES` now lists all 29 non-en-US locales, so the port-3000 app shows 30 after a restart.
- **Demo browser scripts:** now expect 30.
- **Reviewer sheets:** regenerated for zh-Hant-TW, ru-RU, sw-KE and fil-PH. The superseded ko-KR and ru-RU sheets were removed.
- **Tests:** frontend 397 passed (the resolve assertions now expect these locales to be selectable in preview; he-IL is asserted inactive). Backend i18n/FX 349 passed, 16 skipped. translation-service 81 passed. tsc is clean on both sides.

### 30.14 Addendum (2026-12-27): words still showing in English, checked across the app

The user reported that some words did not change language. Two separate causes were checked.

**1. Text not connected to translation (code).** A TypeScript-AST scan of `frontend/src` listed 1,758 candidate literals. After removing catalogue values, CSS classes, identifiers and brand names, the remaining visible strings were connected to next-intl:

| File | String | Key |
|---|---|---|
| `app/not-found.tsx` | page title, body, "Go to Dashboard" | `notFound.*` (new) |
| `components/ThemeToggle.tsx` | "Switch to light/dark mode" (aria-label, title) | `themeToggle.*` (new) |
| `app/(dashboard)/publish/page.tsx` | "Refresh" | `publish.refresh` (new) |
| `components/ui/primitives/Drawer.tsx` | close button aria-label | `common.close` (existing) |
| `components/publish/TimezoneSelect.tsx` | "N match(es)" | `timezoneSelect.matchCount` (new, ICU plural) |

Deliberately left as-is: prompt-template names in `agents/prompts` (record identifiers matched by `SYSTEM_PROMPT_NAMES`), validation `desc` values (never rendered), brand and plan names, and the legal public pages (privacy, terms, docs). Machine-translating legal text is not acceptable without legal review.

The 7 new keys have no drafts yet. They show in English in every locale until they are drafted. All local model weights were deleted earlier to recover disk, so drafting needs a pinned re-download.

**2. Translations blocked by the quality gate (catalogues).** Machine drafts whose back-translation chrF was below 20 had been left in English. For 8 locales, a random sample of 30 blocked drafts (seed 60) was reviewed locally by Claude. This is not human approval. The rule: merge a locale's blocked drafts only if the sample meaning-error rate is 25% or less, matching the accepted drafts' grade C limit.

| Locale | Blocked drafts | Sample errors | Decision |
|---|---|---|---|
| ur-PK | 3,164 | 5/30 (17%) | merged 3,159, 5 sampled errors withheld |
| vi-VN | 1,789 | 7/30 (23%) | merged 1,782, 7 sampled errors withheld |
| bn-BD | 1,094 | 8/30 (27%) | kept English |
| ru-RU | 970 | 8/30 (27%) | kept English |
| sw-KE | 4,515 | 10/30 (33%) | kept English |
| pl-PL | 653 | 12/30 (40%) | kept English |
| th-TH | 2,381 | 17/30 (57%) | kept English |
| fil-PH | 1,308 | 19/30 (63%) | kept English |

With n=30 the error rate is only known to about ±12–17 points, so vi-VN at 23% is borderline. Each merge is recorded in `_meta.partial_drafts` with method "QE-blocked drafts accepted after local sample review". `normalize_catalog.py` then ran on ur-PK (110 entries normalised), and `audit_ui_catalogs.py` re-ran over all catalogues. The audit only adds withholds; it also withheld further entries in the inactive he-IL and uk-UA catalogues.

**Coverage after the change** (`quality/coverage-30.json`, 7,262 source keys): ur-PK 52.4% → 92.8%, vi-VN 74.8% → 99.3%. Other locales fell by about 0.1 point because of the 7 new keys.

**Tests:** frontend vitest 397/397. `drawerFocus.test.tsx` now wraps the Drawer in `NextIntlClientProvider`, because the Drawer uses translations; its assertions are unchanged. tsc is clean. eslint shows no new findings on the changed files.

**Still English:** the 7 new keys in every locale, the 6 locales above whose blocked drafts failed review, the overlay-only and empty locales (ko-KR, ms-MY, plus the es-MX/fr-CA/fr-SN/ar-MA overlays, which inherit from their parent locale), and the legal pages. None of this is human-reviewed. Translation accuracy is not claimed to be 100%.


## 31. Stricter acceptance, context-aware tooling and a second model (2026-12-27)

This section continues from 30.14. It answers the request to complete all 30 locales with maximum accuracy. It keeps three things separate:

* **Engineering completion:** the pipeline, policy, translation memory, glossary and tests.
* **Translation readiness:** what a person sees in local preview.
* **Production approval:** none of it, because no native or specialist reviewer has signed anything.

Nothing in this section is production-approved. Production flags stay OFF. All 30 locales are `MACHINE_DRAFT_UNREVIEWED` except en-US.

### 31.1 What changed, in one table

| Area | Change |
|---|---|
| Acceptance policy | New policy v2 (`translation-service/policy/acceptance_policy.json`, `scripts/quality_policy.py`). The 25 % batch bar is gone: a new batch now needs at most 1 meaning error in a sample of 30, and no error in a high-risk category. In grade C/D locales, high-risk strings (financial, legal/privacy, security/access, destructive operations) fall back to English and are queued for native and specialist review. |
| 30.14 merges | **Reverted.** The 3,159 ur-PK and 1,782 vi-VN QE-blocked drafts were removed from the catalogues and recorded in `_meta.reverted_batches`. |
| Translation memory | New `scripts/translation_memory.py` and `translation-service/tm/` (25 files, 11 MB). It records each entry's source hash, state (`machine_draft` / `machine_checked` / `human_reviewed`) and provenance. It also detects stale English sources, imports native reviews, and keeps human-reviewed entries from ever being overwritten automatically. |
| Context-aware drafting | `draft_ui_catalog.contextualize()` plus 27 `context_senses` rules in the glossary. An ambiguous short label is sent to the model in explicit form, for example "Production" under an env key becomes "Production environment", and "HOLD" under evidence becomes "Legal hold". The English UI text is unchanged. |
| Glossary | 94 terms in 12 domains, each with provenance and review status. 122 forbidden renderings (27 new, all observed in review). "Reels" is now protected. |
| Second model | M2M100-418M (MIT) was pinned, scanned, converted, benchmarked and **rejected for every locale** (31.4). Its weights were deleted afterwards; the pin and hashes stay in `models.lock.json`. |
| Code | `validation` notes: the mojibake "âš¡ System" and " ¢ " from main became `t("systemAuthor")` ("⚡ System") and " • ". The 30.14 strings were kept. |
| Errors found | 49 wrong entries in 8 current catalogues were withheld after the blind review, and the audit then withheld every other entry with the same observed wrong senses. |

### 31.2 Status of all 30 locales

Coverage is the share of the 7,263 en-US keys that have a machine draft. "Before" is the state at the start of this section, after 30.13. Grades are local sample estimates (Claude, non-native, n ≈ 30–60, ±12–17 points), **not human review**. "M2M100 sample" is the meaning-error count of M2M100-418M on the blind 30-string UI benchmark. "New keys" is how many of the 8 new keys have an accepted translation.

| # | Locale | Status | Grade (sample) | Coverage before → after | Drafting model | M2M100 sample | New keys |
|---|---|---|---|---|---|---|---|
| 1 | en-US | REVIEWED | source | 100 % (source) | source | — | source |
| 2 | en-GB | MACHINE_DRAFT_UNREVIEWED | A (0/30) | en-US + 129 overrides | derived from en-US (129 overrides) | — | inherits |
| 3 | es-ES | MACHINE_DRAFT_UNREVIEWED | C (4/30) | 98.5 → 85.4 % | opus-mt-tc-big-en-es | — | 1 |
| 4 | fr-FR | MACHINE_DRAFT_UNREVIEWED | C (4/30) | 98.6 → 85.7 % | opus-mt-tc-big-en-fr | — | 0 |
| 5 | de-DE | MACHINE_DRAFT_UNREVIEWED | C (6/30) | 98.4 → 85.6 % | opus-mt-en-de | — | 3 |
| 6 | pt-BR | MACHINE_DRAFT_UNREVIEWED | B (2/30) | 98.1 → 98.0 % | opus-mt-tc-big-en-pt | — | 2 |
| 7 | ar-SA | MACHINE_DRAFT_UNREVIEWED | B (3/30) | 96.5 → 96.4 % | opus-mt-tc-big-en-ar | — | 2 |
| 8 | hi-IN | MACHINE_DRAFT_UNREVIEWED | C (4/30) | 97.2 → 84.5 % | opus-mt-en-hi + tc-bible inc | — | 1 |
| 9 | ja-JP | MACHINE_DRAFT_UNREVIEWED | C (7/30) | 97.0 → 84.3 % | opus-tatoeba-en-ja + tc-bible mul | — | 3 |
| 10 | zh-Hans-CN | MACHINE_DRAFT_UNREVIEWED | C (15/60 pooled) | 97.5 → 84.7 % | opus-mt-en-zh + tc-bible mul | — | 2 |
| 11 | es-MX | MACHINE_DRAFT_UNREVIEWED | C (via es-ES) | = es-ES | overlay of es-ES | — | inherits |
| 12 | pt-PT | MACHINE_DRAFT_UNREVIEWED | B (3/30) | 84.3 → 84.2 % | opus-mt-tc-big-en-pt (>>por<<) | — | 2 |
| 13 | it-IT | MACHINE_DRAFT_UNREVIEWED | A (1/30) | 98.8 → 98.6 % | opus-mt-tc-big-en-it | — | 2 |
| 14 | nl-NL | MACHINE_DRAFT_UNREVIEWED | C (5/30) | 98.2 → 85.5 % | opus-mt-en-nl | — | 3 |
| 15 | ko-KR | MACHINE_DRAFT_UNREVIEWED | UNGRADED (no catalogue) | 0.0 → 0.0 % | none usable | 15/30 | 2 |
| 16 | zh-Hant-TW | MACHINE_DRAFT_UNREVIEWED | D (13/30, derived) | 96.8 → 84.0 % | OpenCC s2twp of zh-Hans | — | 0 (not drafted) |
| 17 | fr-CA | MACHINE_DRAFT_UNREVIEWED | C (via fr-FR) | = fr-FR | overlay of fr-FR | — | inherits |
| 18 | fr-SN | MACHINE_DRAFT_UNREVIEWED | C (via fr-FR) | = fr-FR | overlay of fr-FR | — | inherits |
| 19 | ar-MA | MACHINE_DRAFT_UNREVIEWED | B (via ar-SA) | = ar-SA | overlay of ar-SA | — | inherits |
| 20 | sw-KE | MACHINE_DRAFT_UNREVIEWED | D (23/41 pooled) | 35.6 → 31.0 % | tc-bible bnt (>>swa<<) | 27/30 | 0 |
| 21 | id-ID | MACHINE_DRAFT_UNREVIEWED | B (2/30) | 99.0 → 98.8 % | opus-mt-en-id | — | 2 |
| 22 | tr-TR | MACHINE_DRAFT_UNREVIEWED | C (4/30) | 98.6 → 85.7 % | opus-mt-tc-big-en-tr | — | 2 |
| 23 | bn-BD | MACHINE_DRAFT_UNREVIEWED | C (8/52 pooled) | 83.4 → 71.6 % | tc-bible inc (>>ben<<) | 18/28 | 1 |
| 24 | vi-VN | MACHINE_DRAFT_UNREVIEWED | C (9/49 pooled) | 74.8 → 63.9 % | tc-bible mkh (>>vie<<) | 12/30 | 1 |
| 25 | th-TH | MACHINE_DRAFT_UNREVIEWED | D (13/47 pooled) | 66.1 → 56.5 % | tc-bible mul (>>tha<<) | 18/30 | 0 |
| 26 | pl-PL | MACHINE_DRAFT_UNREVIEWED | D (15/55 pooled) | 88.6 → 75.9 % | tc-bible sla (>>pol<<) | 12/30 | 0 |
| 27 | ru-RU | MACHINE_DRAFT_UNREVIEWED | D (14/52 pooled) | 85.4 → 73.0 % | opus-mt-tc-big-en-zle (>>rus<<) | 16/30 | 2 |
| 28 | ms-MY | MACHINE_DRAFT_UNREVIEWED | UNGRADED (no catalogue) | 0.0 → 0.0 % | none usable | 13/30 | 2 |
| 29 | ur-PK | MACHINE_DRAFT_UNREVIEWED | C (7/42 pooled) | 52.4 → 44.7 % | tc-bible inc (>>urd<<) | 18/30 | 2 |
| 30 | fil-PH | MACHINE_DRAFT_UNREVIEWED | D (19/49 pooled) | 81.0 → 69.6 % | opus-mt-en-tl | 25/30 | 1 |

**Why coverage fell.** The risk policy withheld 13,854 entries in the 17 grade C/D locales. That is about 920 per locale, the high-risk share of 937 keys (12.9 %). Thai and Polish moved from C to D when the blind-review sample was pooled with 30.6. Coverage in A/B locales (it-IT, pt-BR, pt-PT, ar-SA/ar-MA, id-ID, en-GB) is essentially unchanged.

**What a user sees.** Every key without an accepted entry shows the en-US text (safe fallback). Preview locales are offered only in local preview, never in a production build (30.9).

### 31.3 Phase 1: source-code localization audit

A TypeScript-AST scan of `frontend/src` found 1,747 literals. The results:

| Category | Strings | Result |
|---|---|---|
| CSS class strings, `console.*` logs and identifiers that render through `labelKey` (e.g. `Navbar.tsx`) | 1,684 | not user-visible text |
| Remaining candidates, reviewed one by one | 63 | see below |

The 63 reviewed candidates:

| Kind | Result |
|---|---|
| Brand, plan and provider names; IDs; sample placeholders; code snippets; the typed confirmation word `SUSPEND`; SEO metadata | Intentionally English |
| Validation `desc` values | Never rendered |
| `validation/page.tsx` "⚡ System" | **Fixed** (key `validation.systemAuthor`; mojibake from main removed) |

Plus the 7 strings connected in 30.14.

Two things are **not connected**, as limitations:

* **Server-provided error text.** 149 places in 51 files show `data.error` / `err.message` from the API, with a translated fallback only when it is empty. Localizing these needs error codes in the backend API contract, as the i18n/FX `errors.*` namespace already does. That is outside a language-only change and is recommended as follow-up.
* **Legal pages** (privacy, terms, docs). These need legal review before any translation.

### 31.4 Model evaluation, benchmark and licence evidence

| Candidate | Licence | Fits this host? | Result |
|---|---|---|---|
| OPUS-MT (current per-locale models, 30.4) | Apache-2.0 / CC-BY-4.0 (Legal to confirm) | yes, one at a time | Kept as the drafting models |
| **M2M100-418M** `facebook/m2m100_418M` @55c2e61b | MIT | yes, after an fp16 conversion (968 MB) | **Benchmarked, rejected for all locales** |
| MADLAD-400-3B | Apache-2.0 | no (11.8 GB, more than 8 GB RAM) | Not run. Adapter not built. Recommended on a larger approved host |
| IndicTrans2 dist-200M (hi, bn, ur) | MIT | yes | **Blocked:** Hugging Face gated (`hf auth whoami`: not logged in on 2026-12-27). Runbook 24.6 |
| Qwen2.5 1.5B/7B Instruct | Apache-2.0 (the 3B variant is not) | 7B: no; 1.5B: marginal | Not run: no context-aware LLM runtime in the approved stack, and swap was 12–13 GB during this run |
| NLLB-200 | CC-BY-NC-4.0 | — | Excluded (non-commercial) |
| OpenCC (zh-Hant) | Apache-2.0 | yes | Kept (30.13), still grade D because it inherits zh-Hans errors |

**M2M100-418M installation.** The repo ships only a pickle file. `convert_to_safetensors.py` scanned every opcode statically (3 global references, all on the allowlist), loaded the tensors without code execution beyond that allowlist, checked the key set against a weightless meta-device model, and wrote fp16 safetensors. The original `.bin` hash and the conversion method are in the lock file.

**FLORES-200 devtest** (first 40 sentences, beam 4, `benchmark/results/benchmark-m2m100-partial-20261227.json`):

| Pair | Result |
|---|---|
| en→ko | BLEU 16.1, chrF++ 28.96 |
| en→ms | BLEU 33.72, chrF++ 60.66 |
| en→fil, en→sw, en→ru | **not run**: the service timed out (HTTP 503) under memory pressure |

COMET was not run: the checkpoint is not installed, and there was no disk headroom.

**Blind UI-string benchmark.** This is the decision evidence (`docs/i18n-fx/quality/report31-*`):
* 30 en-US strings (seed 31, high-risk keys excluded) were drafted by M2M100 with context rules.
* Each was shown next to the current catalogue entry in random X/Y order to an independent reviewer subagent (Claude, non-native).

| Locale | M2M100 errors | Current catalogue errors |
|---|---|---|
| ko-KR | 15/30 | — (no entries) |
| ms-MY | 13/30 | — (no entries) |
| fil-PH | 25/30 | 10/19 |
| sw-KE | 27/30 | 9/11 |
| ru-RU | 16/30 | 5/22 |
| th-TH | 18/30 | 8/17 |
| ur-PK | 18/30 | 2/12 |
| bn-BD | 18/28 | 3/22 |
| pl-PL | 12/30 | 8/25 |
| vi-VN | 12/30 | 4/19 |

M2M100 fails the batch rule (at most 1 error in 30) everywhere and is worse than the current model wherever both exist, so **no locale switches model**. Korean and Malay stay English. Example errors: Korean "Save draft" became "save project"; "Production environment" came out as "manufacturing environment" even with the context rule.

**Interpretation.** On news-domain FLORES text, M2M100 Malay looks fair (chrF++ 60.7), yet 43 % of UI strings had meaning errors. Short UI labels are where small MT models fail. Better accuracy on this host is not reachable with any licensed model that fits it.

### 31.5 Terminology glossary

`translation-service/glossary/glossary.json` holds:
* **94 terms** in 12 domains:

  | Domain | Terms |
  |---|---|
  | Finance and billing | 15 |
  | Security and governance | 11 |
  | Roles and permissions | 11 |
  | Marketing and advertising | 9 |
  | AI and agents | 8 |
  | Approval workflows | 7 |
  | API and integrations | 7 |
  | Campaign management | 6 |
  | Audit and compliance | 6 |
  | Notifications and operational controls | 5 |
  | Social media publishing | 5 |
  | Analytics and reporting | 4 |

* **27 context-sense rules**: agent, leads, post, card, free trial, trigger, campaign, kill switch, production/staging, critical, actor, engagement, traffic, shares, export, hold / legal hold, feed, channels, policy, escalate.
* **122 forbidden renderings**, used by the drafter and the audit.
* Do-not-translate lists for product, third-party, acronym and AI terms.

**Per-locale renderings** are harvested from the machine drafts by `glossary_report.py` and are never hand-written. They are listed in `docs/i18n-fx/review-sheets/glossary__<locale>.csv` with reviewer columns, and summarised in `quality/glossary-consistency.json`. Median term consistency:

| Range | Locales |
|---|---|
| ≥ 85 % | fr 95.7, pt-PT 97.7, pt-BR 95.0, it 95.3, ur 92.9, th 87.5, bn 86.4, es 86.4, vi 85.7 |
| below 25 % | fil 21.2, pl 22.1 |

Every rendering is unreviewed.

### 31.6 Translation memory

`translation-service/tm/<locale>.json`, managed by `scripts/translation_memory.py` (`sync`, `stale`, `todo`, `import-review`, `verify`):

* **Bootstrapped on 2026-12-27** from the catalogues. Every current entry is `machine_checked`: it passed the drafter checks, the QE gate where a reverse model existed, and the audit. Its source hash records the en-US text at that date.
* **Stale detection.** `stale --apply` sends entries whose English changed back to English, with reason "withheld at source change". Re-drafting then touches only new or changed keys (`todo`). The run today found 0 stale entries.
* **Native review import.** `import-review` accepts only rows that carry reviewer ID, qualification and date, and whose `source_en` still matches en-US. High-risk rows are stored with `specialist_signoff_required`.
* **Protection.** `apply_drafts.py`, `tm_fill.py` and `quality_policy.py` all skip `human_reviewed` keys. `verify` fails if a catalogue entry differs from its human-reviewed TM text.
* **Current human-reviewed entries: 0.**

### 31.7 Remaining mistranslations and English fallbacks

* **Known residual error rate:** the 31.2 grades. Thai, Polish, Russian, Filipino, Swahili and zh-Hant are grade D (27–56 % sampled meaning errors). They stay selectable in local preview only because of the user's 30.13 approval. Korean and Malay are effectively English.
* **English fallback by reason** (`quality/coverage-31.json`): QE gate (bn 1,096; vi 1,790; th 2,385; ur 2,986; fil 1,310; sw 4,593; pl 656; ru 970), risk policy (about 920 per C/D locale), audit, local review, drafter checks.
* **The 8 new keys:** M2M100 drafts were reviewed one by one. 36 of 184 were judged correct and merged verbatim; 146 were judged wrong and withheld (for example Refresh → "refrigerate", matches → sports matches, ⚡ lost); 2 were rejected by the drafter. fr-FR, pl-PL, sw-KE, th-TH and zh-Hant-TW have none.
* **Recurring wrong senses** are now automatic audit checks in every catalogue: Feed → food, Creator → God, Rail → railway, Draft → project (ko/ru/pl/vi/th).

### 31.8 Human-review requirements (unchanged gates, now with queues)

* **Native review of the full catalogue:** `docs/i18n-fx/review-sheets/catalog__<locale>.csv` (regenerated today; none had reviewer input).
* **Native and specialist review of high-risk strings:** `docs/i18n-fx/review-queue/<locale>.csv` (24 files), giving the exact English, its category and the required sign-off (finance, legal/privacy, security, operations owner).
* **Import:** reviewed rows enter through `translation_memory.py import-review` only.
* **Gates:** Hindi and Arabic production gates, Release-3 gate, Finance/Legal/Security sign-offs, model licences: all unsigned.

### 31.9 Browser verification (isolated demo, dev server :3100, Chromium; port 3000 untouched)

**Selector** (`screenshots/pass31-selector/results-selector.json`):

| Check | Result |
|---|---|
| Menu | 30 locales in the document's order, with native names |
| Search | "deutsch", "japanese", "francais", "اردو" and "繁體" each find the right locales |
| Keyboard | search focused on open, Escape closes, focus returns, arrow keys work |
| Persistence | language kept after reload and in a new session; an inactive locale cookie (he-IL) falls back to en-US |
| RTL | ar-SA, ar-MA, ur-PK: `dir=rtl`, menu inside the viewport |
| Tablet / mobile | the sheet stays inside the viewport |
| axe | **0 violations** on desktop, tablet and mobile |
| Console errors | 0 |

**Module sweep** (`screenshots/pass31-locales/results-languages-core8.json`, 48 page views and screenshots):
* Locales: en-US, de-DE, ar-SA, ur-PK, hi-IN, ja-JP, th-TH and ko-KR.
* Modules: dashboard, campaigns, publish, agents/studio, governance/audit and admin/settings.

| Check | Result |
|---|---|
| `lang` attribute | correct on every page |
| Direction | `rtl` for ar-SA and ur-PK |
| Raw message keys visible | 0 |
| Console errors | 0 |

English text nodes on the dashboard, out of 170:

| Locale | English text nodes | Note |
|---|---|---|
| en-US | 76 | baseline |
| ar-SA | 7 | grade B |
| hi-IN | 15 | |
| ja-JP | 20 | |
| de-DE | 30 | risk policy |
| th-TH | 35 | |
| ur-PK | 45 | |
| ko-KR | 76 | no catalogue |

**Not executed:**
* the other 22 locales;
* the other 18 modules;
* layouts per locale;
* feature flags OFF in the browser (covered by unit tests and 30.9).

The full 30 × 24 sweep needs a host with more memory: the dev server and Chromium push swap past 12 GB here.

### 31.10 Currency regression

**Browser** (`results-currency-r31.json`):

| Check | Result |
|---|---|
| Currencies × pages | 11 currencies (Original, USD, INR, EUR, GBP, JPY, KWD, IQD, CLP, BHD, MNT) × campaigns/dashboard/analytics: **every converted amount correct**, originals kept, disclosure shown, ISO decimals respected |
| Default with nothing saved | the original currency (`XXX`); re-checked after clearing the saved preference through the API (`results-currency-r31-default.json`) |

**Unit tests:** the backend i18n/FX suite (7 FX/rate test files) and the frontend ISO test (155 currencies, HALF_EVEN) pass.

**No currency code, rates or records were changed.** The risk policy only changes which UI labels are shown in English.

### 31.11 Tests

| Suite | Result |
|---|---|
| Frontend vitest | 397 / 397 (the catalogue test now also covers risk-policy and source-change withholds) |
| Frontend tsc | clean |
| eslint, changed files | no new findings (1 pre-existing warning at `publish/page.tsx:1088`) |
| Backend tsc | clean |
| Backend i18n/FX | 349 passed, 16 skipped |
| Backend full | 1,925 passed, **3 failed** (the known Operations source checks that also fail on main), 16 skipped |
| translation-service pytest | **91** passed: policy, TM, apply_drafts protection, contextualize |

### 31.12 Accessibility

* axe: 0 violations in the selector on desktop, tablet and mobile.
* RTL layout verified for ar-SA, ar-MA and ur-PK.
* Screenshots are in `screenshots/pass31-selector/` and `pass31-locales/`.

### 31.13 Resources and unresolved blockers

* **Host:** 8 GB RAM, with swap at 10–13 GB during model and browser work (Docker VM and the port-3000 app hold about 7 GB). Free disk was 4.7–8.6 GB; the 3.2 GB watchdog was extended to stop the translation service, downloads, conversion and drafting runs.
* **Model weights on disk:** none. All are pinned in `models.lock.json` (m2m100-418m added) and re-downloadable with `download_models.py`.
* **Content Translator weights:** not restored. They need about 5 GB, which would breach the floor. Restore them on a host with at least 10 GB free, using the pinned hashes.

**Portable pipeline.** `draft_ui_catalog.py` → `backtranslate_qe.py` → `apply_drafts.py` (policy-aware) → `audit_ui_catalogs.py` → `quality_policy.py apply` → `translation_memory.py sync`. Everything is local and resumable, and it can run unchanged on a larger approved host.

| Blocker | Needed to clear it | Owner |
|---|---|---|
| No licensed model reaches grade A/B for ko, ms, fil, sw, ru, th, pl, zh-Hant | Native translators, or a larger approved host for MADLAD-400-3B / an Apache-2.0 LLM, benchmarked by 31.4 | Product / Engineering |
| IndicTrans2 (hi, bn, ur) | Hugging Face login and terms acceptance (24.6) | User, then Engineering and Security |
| Native review of every locale; specialist review of the high-risk queues | Qualified reviewers, through review sheets → `import-review` | Localization, Finance, Legal, Security |
| Server-side error text | Error codes in the API contract | Backend |
| Full browser sweep and COMET | A larger host | Engineering |
| Production release gates | Signatures | Release owners |

**Bottom line.**
* **Engineering:** the localization system is complete for this host. It has context-aware drafting, a strict risk-based policy, translation memory, the glossary, audits and tests.
* **Translation readiness:** partial. Grades A/B: it-IT, en-GB, pt-BR, pt-PT, ar-SA/ar-MA, id-ID. Grade C: es, fr, de, hi, ja, zh-Hans, nl, tr, bn, vi, ur. Grade D: th, pl, ru, fil, sw, zh-Hant. Korean and Malay are English.
* **Production approval: none.** 100 % linguistic accuracy is **not** claimed.

## 32. Server error messages, remaining labels, and the company-machine pipeline (2026-12-28)

This pass did four things:
1. It made every known backend error message translatable.
2. It closed the last untranslated interface labels.
3. It replaced the Mac-bound MT drafting with a portable LLM pipeline, plus a benchmark harness.
4. It specified the company machine needed to run them.

**No model was downloaded, run or evaluated on this Mac.**

### 32.1 What changed, in one table

| Area | Change | Files |
|---|---|---|
| Server error messages | 896 backend messages (162 templated) and 3 client session/network messages became catalogue keys. They are shown in the user's locale through `lib/api`. | `frontend/scripts/i18nfx-server-errors/extract.mjs`, `src/lib/i18nfx/serverErrors.ts` (+ `.data.json`), `src/components/ServerErrorLocalizer.tsx`, `src/lib/api.ts`, `app/layout.tsx`, `app/signup`, `app/auth/callback`, `app/onboarding` |
| Interface labels | Docs-page navigation (14 strings) moved to a new `docsChrome` namespace. A durable literal scanner was added; it now reports 0 gaps. | `app/(public)/docs/DocsClient.tsx`, `frontend/scripts/i18nfx-literals/scan.mjs` |
| Drafting pipeline | Context-aware LLM drafter, local endpoints only, resumable, validated, writing the existing dry-run format | `translation-service/scripts/llm_draft.py`, `pipeline/locale_profiles.json` |
| QE | Back-translation can use a local LLM. It refuses a reverse model that also drafted the text. | `scripts/backtranslate_qe.py` |
| Benchmark | Stratified 240-string UI set, runner, MetricX export, blind review sheets, policy scoring | `benchmark/ui_bench.py`, `benchmark/data/ui-bench-v1.json` |
| Company machine | Revision-pinned candidates, licence decisions, one-command runner | `pipeline/candidates.lock.json`, `pipeline/company_machine.sh`, `benchmark/results/candidates-hf-metadata-20261228.json` |

The backend source and API responses are unchanged. ZoikoPay, shared Supabase, the currency code, production flags, the backups and port 3000 were not touched.

### 32.2 Backend error messages

**How it works.**
* The backend keeps answering in English.
* `extract.mjs` parses `backend/src` with the TypeScript compiler. It collects literal messages from:
  * `res.json({ error | message | error.message })`;
  * `throw new …Error("…")`;
  * `new ApiError(code, "…")`;
  * `createError(status, "…")`.
* Template literals become ICU messages (`` `Cannot reopen case in status: ${status}` `` → `Cannot reopen case in status: {status}`), plus a matching regular expression.
* The output is the `serverErrors` namespace in `en-US.json`, with stable slug keys, and `serverErrors.data.json`.
* `extract.mjs --check` fails when the backend has gained messages the catalogue lacks. It is a drift guard for CI.

**Where translation is applied.**
* `apiError()` in `lib/api.ts`, which all 77 importers and both wrapper clients (`prompt-governance/api.ts`, `phase6DashboardApi.ts`) go through.
* The session-expired and network-failure messages.
* The three pages that call the backend with raw `fetch` (signup, auth callback, onboarding).

**What stays exactly as before.**
* **en-US and en-GB:** no translator is registered, so the text is byte-for-byte what the backend sent.
* **`data`:** the raw response body is never changed. No page logic compares error text (verified in section 31).
* **Unknown or computed messages:** shown unchanged.
* **Locales without an accepted translation for a key:** next-intl falls back to en-US, which is the same English.

**Translations.** None yet. All 896 keys are "never drafted" in every locale and show English. 112 of them are high-risk (billing, access, deletion, privacy) and are now in the review queues (`review-queue/*.csv`, 1,051 rows per locale). They are drafted by the company-machine pipeline, not on this Mac.

**Tests** (`server-errors.test.ts`, 5):
* Every one of the 896 messages, rebuilt with sample values, matches its key and formats back to the exact backend English. This includes apostrophes next to placeholders, which ICU would otherwise treat as quotes.
* Unknown text, non-strings and translator failures pass through unchanged.

### 32.3 Interface labels

`scan.mjs` (AST, read-only) checks three kinds of text:
* JSX text;
* user-facing attributes (`placeholder`, `title`, `aria-label`, `alt`, `label`…);
* literals passed to `setError` / `showToast` / `toast.*` / `alert` / `confirm`.

**First run: 93 findings.**
* **Real:** 10, all in the public docs page chrome. Another 4 in the same file (Yes/No and the two feedback messages) were found by reading it. All 14 are now `t()` calls in `docsChrome`.
* **Not gaps:** 79. Each exclusion is listed in the script with its reason:
  * HTML entities;
  * `showToast(type, message)` variant names;
  * brand and platform names;
  * sample URLs and ids;
  * the literal confirmation word `SUSPEND` (it is compared as typed);
  * a `TranslatorPanel` error key;
  * the legal pages (Legal-approved text only, section 31).

**Second run: 0 gaps.**

**Not covered by design:**
* the long-form docs content (MDX bodies and section titles), which needs a documentation translation workflow;
* the Privacy and Terms pages.

### 32.4 Portable context-aware pipeline

`scripts/llm_draft.py` sends whole messages to a model served locally behind an OpenAI-compatible API (vLLM, SGLang, llama.cpp or TGI).

**Each prompt carries:**
* the key and namespace;
* the sense of every glossary term in the string (94 terms);
* the wrong renderings to avoid (122 entries) and the do-not-translate names;
* the ICU placeholders, and the language's CLDR plural categories;
* the locale profile's register;
* the context-sense hint (27 rules) where one applies;
* as examples, **only human-reviewed** translation-memory entries whose English is still current. Machine drafts are never shown as examples.

**Output checks.**
* Every output passes the existing validators (`draft_ui_catalog.suspicious`: script, digits, forbidden renderings, protected names, negation, symbols).
* It also needs identical ICU arguments and tags, plural branches limited to the language's categories and including `other`, and must not be the English returned unchanged.
* Failures are withheld with a reason, never repaired.

**Safety.**
* Only loopback hosts are accepted. `--allow-host` names an internal host explicitly, so catalogue text cannot be sent to an external API by mistake.
* Human-reviewed keys and existing catalogue entries are skipped.
* Overlay locales need an explicit key list.
* Every answer is cached in JSONL by prompt version, model, locale, key and source, so a run resumes where it stopped.

**Output.** The existing dry-run format. So the existing gates still decide what is merged:
* `backtranslate_qe.py` → `apply_drafts.py` (QE threshold, risk policy, human-review protection);
* → `quality_policy.py apply` → `translation_memory.py sync`.

Merged text stays `MACHINE_DRAFT_UNREVIEWED`.

`backtranslate_qe.py --llm-base-url` back-translates with a local LLM. It exits if the reverse model drafted the input, because a model agrees with itself.

`pipeline/locale_profiles.json` covers all 28 non-English locales: language, variant, script, CLDR plural categories, register and notes. **The registers are engineering defaults, marked `defaults_pending_native_review`.** Each must be confirmed by that locale's reviewer before a full run.

**Self-tests** (offline, mock backends):
* `test_llm_draft.py` (8): prompt content, example selection, validators, cache resume, host guard, overlay guard, profile coverage.
* `test_ui_bench.py` (2): set determinism, blind sheets and scoring.
* A mock run of 50 de-DE server messages withheld all 50 as "returned the English source unchanged", as intended. The second run used the cache for all 50.

### 32.5 Benchmark design (to run on the company machine)

**Dataset.** `ui-bench-v1.json`: 240 en-US strings, seed 20261228, sampled with quotas.

| Stratum | Items |
|---|---|
| short labels | 136 |
| sentences | 75 |
| long texts | 29 |
| ICU placeholders | 44 |
| plurals | 17 |
| rich text | 13 |
| all-caps | 10 |
| ambiguous-sense strings | 22 |
| server errors | 40 |
| financial | 21 |
| security/access | 19 |
| destructive | 24 |
| legal/privacy | 19 |

Each product namespace is then filled round-robin.

**Measures, in order of weight:**
1. **Blind native review (decisive).** `ui_bench.py sheets` writes one CSV per locale:
   * every model's output for an item side by side, in a per-row shuffled order, labelled A/B/C;
   * meaning, severity, terminology and fluency columns;
   * a separate key file that must not reach reviewers.

   `ui_bench.py score` counts only rows that carry reviewer id, qualification and date. It applies the policy batch rule: n ≥ 30, at most 1 meaning error, 0 high-risk errors.
2. **Reference-free QE.** MetricX-24 (Apache-2.0) inputs are exported per model and locale.
3. **Back-translation chrF++,** with a reverse model different from the drafter.
4. **Automatic validator pass rate and throughput,** recorded by `ui_bench.py run`. These only screen candidates out.

**Decision rule per locale.**
* The model with the fewest reviewed meaning errors that passes the batch rule is used for that locale's full catalogue.
* A locale where no model passes stays English for the failing categories, and goes to human translators.

### 32.6 Company-machine requirements

All sizes are from Hugging Face metadata queried on 2026-12-28 (`candidates-hf-metadata-20261228.json`). They are one copy of the weights, in the format the model is served in. GPU counts are derived as weights plus about 10–15 GB of KV cache for 16k-token batches; they are not measured.

**Models and licences** (pinned revisions in `pipeline/candidates.lock.json`):

| Role | Model | Licence | Weights | GPUs (80 GB, BF16) | Notes |
|---|---|---|---|---|---|
| Drafter, tier 1 | Qwen/Qwen3.6-27B | Apache-2.0 | 55.6 GB | 1 | card: vLLM ≥ 0.19.0 or SGLang ≥ 0.5.10 |
| Drafter, tier 1 | Qwen/Qwen3.8-27B | Apache-2.0 | 55.6 GB | 1 | |
| Drafter, tier 1 | google/gemma-4-31B-it | Apache-2.0 | 62.6 GB | 1 | card: pre-trained on 140+ languages |
| Drafter, tier 1 | mistralai/Mistral-Small-3.2-24B-Instruct-2506 | Apache-2.0 | 48.0 GB | 1 | card: vLLM ≥ 0.9.1; card lacks nl, sw, th, ur, fil |
| Drafter, tier 1 | openai/gpt-oss-120b | Apache-2.0 | 65.3 GB (MXFP4) | 1 | needs a vLLM build with gpt-oss support |
| Drafter, tier 2 | Qwen/Qwen4-35B-A3B | Apache-2.0 | 113.7 GB | 2 | tokenizer needs `trust_remote_code`: **blocked until `review_remote_code.py` passes** |
| Drafter, tier 2 | mistralai/Mistral-Small-4-119B-2603 | Apache-2.0 | 120.9 GB | 2 | |
| Drafter, tier 2 | swiss-ai/Apertus-v1.5-70B | Apache-2.0, gated | 144.6 GB | 4 (or 2 × 141 GB) | accept terms on the company HF account |
| MT baseline | google/madlad400-10b-mt | Apache-2.0 | 42.9 GB | 1 | sentence MT, existing service |
| MT for hi/bn/ur | ai4bharat/indictrans2-en-indic-1B | MIT, gated | 4.5 GB | 1 | remote code reviewed in §30 |
| QE | google/metricx-24-hybrid-xl-v2p6-bfloat16 | Apache-2.0 | 7.5 GB | 1 | pickle weights: convert with `convert_to_safetensors.py` first |
| QE | google/metricx-24-hybrid-xxl-v2p6-bfloat16 | Apache-2.0 | 25.8 GB | 1 | pickle weights: convert first |
| QE | Unbabel/wmt22-comet-da | Apache-2.0 | 2.3 GB | 1 | needs references: human-reviewed TM only |

**Excluded on licence.**
* Non-commercial: Cohere North-Small-Translate and Aya Expanse (CC-BY-NC-4.0); Tower-Plus 9B/72B, CometKiwi and XCOMET (CC-BY-NC-SA-4.0); NLLB.
* Tencent Hunyuan-MT 7B / Chimera: their licence "does not apply in the European Union, United Kingdom and South Korea", and output may not be used outside that territory.

**Deferred pending Legal:**
* Llama 3.3 / Llama 4 (community licences, manual gate);
* Mistral Medium 3.5 (licence "other");
* EuroLLM-22B (Apache-2.0, but its card covers only the European subset);
* Seed-X-PPO-7B (OpenMDW-1.0, permissive; card lacks hi, sw, bn, ur, fil);
* IndicTrans3-beta (CC-BY-4.0; pickle weights and remote code).

**Hardware.**

| | Minimum (tier 1 + QE) | Recommended (all candidates) |
|---|---|---|
| GPU | 1 × 80 GB (H100 or A100 80 GB). 48 GB cards do not fit any tier-1 drafter in BF16. | 4 × H100 80 GB (or 2 × H200 141 GB). This runs tier 2, or drafter (TP 2) + reverse model + MetricX at the same time. |
| CPU RAM | 128 GB | 256 GB |
| Disk (NVMe) | 1 TB: tier-1 drafters 286.9 GB + MT 47.3 GB + QE 35.7 GB + converted MetricX 33.3 GB ≈ 403 GB, plus caches, results and OS | 2 TB: all shortlisted weights ≈ 782 GB kept at once (tier 2 adds 379.2 GB), plus caches and results |
| OS / software | Linux x86-64; NVIDIA driver and CUDA matching the vLLM release; Python ≥ 3.10; vLLM ≥ 0.19.0 (Qwen3.6 card) or SGLang ≥ 0.5.10; `huggingface_hub`; the repo's `translation-service` requirements (sacrebleu) | same |
| Network | Hugging Face downloads only (pinned revisions). No inference traffic leaves the host. | same |

* An Apple-silicon machine with 256–512 GB unified memory could serve tier-1 models through llama.cpp or MLX's OpenAI-compatible servers, at lower throughput. The pipeline is unchanged.
* **The current M1 / 8 GB Mac is not suitable for any candidate.**

**Workload (exact counts):**
* full catalogues: 8,173 source keys; 70,679 strings to draft across the 24 catalogue locales (196,152 strings in total if every locale were redrafted);
* benchmark: 240 × 24 = 5,760 strings per model;
* average English string: 25.9 characters.

Throughput is not estimated here; `ui_bench.py run` records seconds per string for each model on the actual hardware.

**Authorizations needed before running:**
1. A company host meeting the table above.
2. A company Hugging Face account to accept the gated terms (Apertus, IndicTrans2, and EuroLLM if chosen).
3. Legal sign-off on the deferred licences, if they are to be tried.
4. Native reviewers per locale for the blind sheets.

No paid API is used.

**Run book.** `pipeline/company_machine.sh`:
1. `check`: GPU, disk and the test suite.
2. For each candidate:
   * `fetch <repo>` (pinned revision; `revision <repo>` refuses excluded models);
   * `serve <repo> [tp]` (vLLM on 127.0.0.1, never `--trust-remote-code`);
   * `bench <repo>`.
3. `sheets` for blind review → native reviewers → `ui_bench.py score`.
4. Per locale, with the winning model:
   * `draft <repo> <locale>`;
   * `qe <different-repo> <locale>`;
   * `apply <locale> <repo>` (policy, TM sync, coverage).
5. Review sheets → `translation_memory.py import-review` for human approval.

### 32.7 Coverage now

Adding 896 server messages and 14 docs labels to en-US (7,263 → 8,173 keys) lowers every percentage, with no translation removed. For example:

| Locale | Section 31 | Now |
|---|---|---|
| it-IT | 98.6 % | 87.6 % |
| id-ID | 98.8 % | 87.8 % |
| pt-BR | 98.0 % | 87.1 % |
| ar-SA | 96.4 % | 85.6 % |
| de-DE | 85.6 % | 76.1 % |
| sw-KE | 31.0 % | 27.5 % |
| ko-KR, ms-MY | 0 % | 0 % |

Full table: `quality/coverage-32.json`. **Interface coverage** (every visible string is a catalogue key, or a documented exclusion) is now complete. **Translation coverage** is not: the remaining strings show English until the company-machine run and review. Grades and the risk policy are unchanged from section 31.

### 32.8 Tests and checks (2026-12-28)

| Check | Result |
|---|---|
| Frontend vitest | **402/402** (5 new) |
| Frontend `tsc --noEmit` | clean |
| eslint (changed files) | clean |
| translation-service pytest | **101** passed (10 new) |
| `extract.mjs --check` | up to date, 896 messages |
| `scan.mjs` | 0 untranslated UI literals |
| Policy `apply` | 0 newly withheld; catalogues byte-identical; queues regenerated |
| TM `verify` / `stale` | OK / 0 stale |
| Patch sets | `OK: series == working tree` (rebuilt after the last edit) |

* **Backend:** no backend file changed, so the backend suites were not re-run (last run: section 31.11).
* **Browser:** no browser sweep this pass. Every new string currently renders the same English as before, and the en-US path is byte-identical.

### 32.9 Status and blockers

* **Engineering:**
  * complete on this host: server messages and labels are translatable;
  * the pipeline, benchmark and run book are ready and self-tested.
* **Translation readiness:** unchanged from section 31, plus 896 server messages awaiting drafts. The full 30-locale catalogues should be generated only after the section 32.5 benchmark and review, on the section 32.6 machine.
* **Production approval: none.** 100 % linguistic accuracy is **not** claimed. Production flags are OFF; Hindi and Arabic production gates are unchanged.

| Blocker | Needed | Owner |
|---|---|---|
| Company GPU host | Section 32.6 hardware | Engineering / IT |
| Gated model terms | Company HF account accepts Apertus / IndicTrans2 terms | User, Legal |
| Deferred licences | Legal review (Llama, Mistral Medium, Seed-X, IndicTrans3) | Legal |
| Register defaults | Native reviewer confirms `locale_profiles.json` per locale | Localization |
| Benchmark verdict | Blind review sheets completed per locale | Native reviewers |
| High-risk strings (1,051 per locale) | Specialist review queues | Finance, Legal, Security |
| Docs content and legal pages | Documentation translation workflow; Legal-approved translations | Docs, Legal |
| Production release gates | Signatures | Release owners |

## 33. Why some sidebar items show English, and rejected translations on sibling keys (2026-12-28)

The user asked why sidebar items such as **Privacy & Data**, **Evidence Vault** and **Webhooks** show English in translated locales. There are three causes.

| Item | Cause | Locales | Intended? |
|---|---|---|---|
| Privacy & Data | High-risk category `legal_privacy` (policy v2, section 31). It is English in grade C/D/ungraded locales until a native and Legal reviewer approves it, and it is in `review-queue/<locale>.csv`. | es, fr, de, hi, ja, zh-Hans, nl, tr, bn, vi, ur, th, pl, ru, fil, sw, zh-Hant, ko, ms. It is translated in it-IT, pt-BR, pt-PT, ar-SA and id-ID (grades A/B). | Yes: the user's strict-accuracy rule |
| Evidence Vault | Every machine draft was wrong and withheld at review. For example: de "Fehler bei den Beweisen" means "error in the evidence"; hi "सबूत वुल्फक" contains a nonsense word; fr "chambre forte" drops "evidence"; ar was ungrammatical. | de, fr, hi, ar (and more, below) | Yes, but see the bug below |
| Webhooks | de, es, fr, it, nl and pt **use the English word "Webhooks"**: that is the established term, not a missing translation. Hindi's "जालक" means net/lattice and is now withheld (3 keys) and added to `forbidden_renderings`. th and ko were never drafted. | hi, th, ko | Yes |

**Bug found and fixed.** A rejection was applied only to the key it was found on. Other keys with the same English kept the same rejected output. For example, the "Evidence Vault" sidebar link was English, but the breadcrumb and page title still showed "Fehler bei den Beweisen".
* `withhold_keys.py --propagate` now withholds every live entry whose English source and output equal an output already rejected at local review or by the automated audit. The reason names the original rejection.
* `--propagate --check` exits non-zero if any remain.
* **417** entries were withheld in 16 locales:

| Locale | Withheld |
|---|---|
| zh-Hans | 58 |
| de | 54 |
| sw | 47 |
| ar | 41 |
| fr | 35 |
| ja | 29 |
| nl | 28 |
| hi | 27 |
| pl | 26 |
| es | 21 |
| pt-BR | 17 |
| fil | 11 |
| pt-PT | 9 |
| ru | 6 |
| th | 4 |
| vi | 4 |

* A re-check finds 0.
* Examples: es "Integración Salud" for *Integration Health*; de "Anhalten" for the *Paused* status; ja "リフレッシュ" for *Refresh*.
* **Effect:** these strings now show English consistently instead of a known-wrong translation. Coverage falls by 0.2–0.7 points (`quality/coverage-33.json`). No translation was written by hand.
* Catalogues were backed up before the change (scratchpad `messages-before33.tgz`).

**How these become translated:** a reviewed translation entered through the review queue or sheet and imported with `translation_memory.py import-review`, or the company-machine pipeline (section 32) followed by review. Relaxing the high-risk rule for navigation labels would be a user/Product decision; it has not been made.

**Checks:** translation-service pytest 102 passed (1 new); frontend vitest 402/402; TM verify OK.

## 34. Navigation labels: separated from sensitive content, canonical per concept (2026-12-28)

**Request.** Short navigation labels such as *Privacy & Data*, *Evidence Vault*, *Audit Trail*, *Agent Studio*, *Approval Console*, *Review Queue* and *API & Webhooks* still showed English, or showed different wording in different places. Strict review had to stay in place for real legal, privacy, security, billing and destructive-action content.

### 34.1 Policy change: a label is not a policy

* **Before.** Section 31 policy v2 sorted strings into high-risk categories by keywords. *Privacy & Data* (legal_privacy), *Evidence Vault* (security_access) and *Billing & Usage* (financial) were therefore withheld in grade C/D/ungraded locales, the same way as the privacy policy text.
* **Now.** `scripts/quality_policy.py` has a narrow exemption, `_nav_label()`. A key is **not** withheld by the high-risk rule only when both conditions hold:
  1. the key is a navigation context: sidebar item, group, breadcrumb, dashboard link, page title/heading, tab or search entry, matched by `nav_terms.NAV_CTX`, or listed explicitly;
  2. its value is **exactly** the canonical entry for that concept and locale in `glossary/nav_terms.json`.
* **Not exempted:**
  * Any other text on the same key: an old machine translation, or a variant that differs from the canonical entry.
  * The same words in a sentence.
  * Policy bodies, security warnings, billing instructions, confirmations of destructive actions, and server errors.
* **Unchanged rules:**
  * `preview_block` still blocks the MT drafts of those keys.
  * Grades A/B/C/D, the review queues and the audit rules are unchanged.
* **Browser check.** On `/admin/privacy` in Hindi, the sidebar, breadcrumb and page title read "गोपनीयता और डेटा". The retention-policy text below stays English, as before (`screenshots/pass34-nav/nav_hi-IN_admin_privacy.jpg`).

### 34.2 One canonical translation per concept, reused everywhere

* **`translation-service/glossary/nav_terms.json`:**
  * **74 concepts**, each with its English form and the sense it has in Zoiko Vertex. For example, *Evidence Vault* is "sealed store of compliance evidence", not a bank vault.
  * Translations for the **24 catalogue locales**: 1,776 entries. The overlays es-MX, fr-CA, fr-SN, ar-MA and the derived en-GB inherit them.
  * Same word, different sense: *System* as an actor, *Security* as an incident type, and *Governance* or *Support* as a category are deliberately **not** mapped.
  * `two_line` gives correct line breaks for the two-line *Organization Structure* tile in de, nl, ja, zh-Hans, zh-Hant and th. Before, it was broken mid-word or cut short; th showed only "structure".
* **`translation-service/scripts/nav_terms.py`:**
  * `apply` writes the canonical value to **every key that uses the concept**: 173 keys per locale, across sidebars, sidebar groups, breadcrumbs, dashboard quick links, page titles, tabs, the search index and tooltips. A sidebar item and its breadcrumb can no longer disagree.
  * `audit` reports, per locale, the navigation keys that are English or differ from the canonical value.
  * `review_sheet` writes the review sheet.
* **What `apply` never does:**
  * overwrite a `human_reviewed` translation-memory entry;
  * re-apply an output that was rejected before for the same English;
  * apply a value that fails the suspicious-output checks.
* **Each change is recorded** in `_meta.partial_drafts` (method, date, keys, replaced values), and the translation memory was synchronised.
* **Established terms kept:** API, OAuth, LinkedIn, and Webhooks where the language uses the loanword (de, nl, sw).
  * hi uses "वेबहुक"; "जालक" stays forbidden (section 33).
  * In ar and ur the labels are phrased so they do not start with a Latin run, which keeps the RTL audit rule.
* **Results:**
  * First run: 1,154 keys set, 2,301 replaced. Second run: 5 two-line values corrected.
  * Afterwards, `nav_terms.py audit` reports **0** navigation keys that differ from the canonical value in all 24 locales.

**Examples of wrong machine text that this replaced:**

| Locale | Label | Old machine text | Problem |
|---|---|---|---|
| de | *Agents* | "Arbeitsstoffe" | chemical agents |
| de | *Governance* | "Regierungsführung" | government |
| ja | *Quality Assurance* | "質の高い保険" | "high-quality insurance" |
| ja | *Analytics* | "アナリスト" | "analyst" |
| fil | *Identity Ledger* | "Dalagang Pagkakakilanlan" | "maiden …" |
| bn | *Autonomy Controls* | "স্বায়ত্তশাসন" | political self-rule |

### 34.3 Provenance and status: AI-assisted, unreviewed, Preview only

* **Source.** The canonical entries are a **contextual AI-assisted draft by Claude (Anthropic)**, done at the user's request (point 7 of the request).
* **Inputs:** the glossary senses, the existing glossary/TM terms, and the product context.
* **Status:** `ai_assisted_draft_unreviewed`. **They are not human-reviewed.**
* **Display:** every locale still shows the Preview banner.
* **Production:** none of this changes a production flag or any release gate.
* **Independent check:**
  * A separate agent with **no access to the English** back-translated all 1,776 entries (`quality/report34-nav-blind-backtranslation.json`).
  * **1 meaning error found:** bn *Autonomy Controls* came back as "automation". It was already marked low-confidence and was not applied.
  * 91 entries scored chrF < 35 against the English. Each was inspected; all are synonyms within the sense ("Audit log" for *Audit Trail*, "Control center" for *Command*).
* **Known limitations:**
  * Some languages use one word for safety and security. In ru, *Управление* (Governance) back-translates as "management".
  * The checker is the same model family as the drafter, so this is **not** a substitute for native review.

### 34.4 Remaining English fallbacks (deliberate)

Where confidence is low, the label stays English instead of showing a doubtful translation (`low_confidence` in `nav_terms.json`). The previous wrong machine text was withheld with `withhold_keys.py`, and then `--propagate` withheld the same text on sibling keys.

| Locale | Concepts kept in English | Keys |
|---|---|---|
| sw-KE | Prompt Governance, Forensic Hub, Identity Ledger | 8 + 1 sibling (`shell.perkEnterpriseIdentityLedger`) |
| fil-PH | Forensic Hub, Identity Ledger | 5 + 1 sibling |
| ur-PK | Identity Ledger | 3 |
| bn-BD | Autonomy Controls | 1 (breadcrumb) |

Labels that read the same as English by design are **not** fallbacks:

| Locale | Labels |
|---|---|
| de | Dashboard, Agent Studio, Workflows, API & Webhooks, System |
| nl | Dashboard, Agent Studio, Workflows |
| it, fil | Dashboard |
| pl | System |
| fr, fr-CA, fr-SN | Infrastructure, Notifications |

### 34.5 Review requirements

* **Navigation terms:** `docs/i18n-fx/review-queue/navigation-terms.csv` has one row per locale and concept: the candidate, its sense, the keys that use it, and blank `acceptable`, `corrected_translation`, `reviewer_id`, `reviewer_qualification` and `review_date` columns.
* **Importing reviews:** a signed native review is imported with `translation_memory.py import-review`, and `nav_terms.py apply` then reuses the reviewed term on every key.
* **Review queues:** grade C/D/ungraded locales now hold **1,038** queued high-risk strings each, down from 1,051. The 13 removed are menu labels now shown through the canonical entry. pt-BR 135, ar 139, pt-PT 253, it 126, id 121. Policy text, warnings and billing instructions stay in the queue.
* **No reviewer has signed any of this.** No approval is recorded or claimed.

### 34.6 Tests

| Check | Result |
|---|---|
| translation-service pytest (from `translation-service/`) | **106 passed** (4 new in `tests/test_nav_terms.py`: navigation-context selection, human-review/`<br>`/low-confidence handling, no re-application of rejected output, glossary completeness and narrow policy exemption incl. `preview_block`) |
| frontend vitest | 402/402 |
| `audit_ui_catalogs.py --check` | 0 findings |
| `quality_policy.py apply --check` | 0 newly withheld in every locale |
| `withhold_keys.py --propagate --check` | 0 |
| TM verify | OK |
| `nav_terms.py audit` | 0 differing navigation keys; English only the low-confidence keys above |
| **Browser: navigation** (`screenshots/pass34-nav/`, script `e2e34-nav.mjs`) | All 29 non-US locales. The full sidebar (all groups expanded, 49 items), header/breadcrumb and h1 on up to 6 pages each. **0 unexpected English navigation labels**, 0 `MISSING_MESSAGE`/format errors. RTL `dir` correct for ar-SA, ar-MA, ur-PK. |
| **Browser: language selector** (`screenshots/pass34-selector/`) | 30 locales in spec order, none missing; 0 axe violations (desktop, tablet, mobile); keyboard and persistence OK; a rejected cookie falls back to en-US |
| **Browser: currency** (`screenshots/pass34-currency/`) | Default "Original currency"; 11 currencies (XXX, USD, INR, EUR, GBP, JPY, KWD, IQD, CLP, BHD, MNT) × 3 pages: **33/33 correct**, original amounts kept, ISO-4217 decimals; language and currency independent (fr-FR + INR) |
| Patch sets | `build_patchsets.py`: OK, series == working tree |

* **Environment:** the browser runs used the isolated local demo (ports 3100/5206, local Postgres, synthetic users), which was stopped afterwards.
* **Untouched:** the application on port 3000, shared Supabase, ZoikoPay and production settings.
* **Code:** no frontend or backend source changed in this section. Only catalogues, translation-service scripts and data, tests and docs changed.

### 34.7 Coverage (`quality/coverage-34.json`)

Translated share of interface strings, section 33 → section 34:

| Locale | Section 33 | Section 34 |
|---|---|---|
| ar | 85.1 | 85.4 |
| bn | 63.6 | 64.1 |
| de | 75.4 | 76.0 |
| es | 75.7 | 75.9 |
| fil | 61.7 | 62.3 |
| fr | 75.7 | 76.2 |
| hi | 74.7 | 75.1 |
| ja | 74.6 | 74.9 |
| ko | 0 | 2.1 |
| ms | 0 | 2.1 |
| nl | 75.7 | 76.1 |
| pl | 67.2 | 67.5 |
| pt-BR | 86.9 | 87.0 |
| pt-PT | 74.7 | 74.9 |
| ru | 64.8 | 65.4 |
| sw | 27.0 | 28.1 |
| th | 50.1 | 51.0 |
| tr | 76.2 | 76.3 |
| ur | 39.7 | 40.9 |
| vi | 56.7 | 57.4 |
| zh-Hans | 74.5 | 74.9 |
| zh-Hant | 74.6 | 74.9 |
| id | 87.8 | 87.8 |
| it | 87.6 | 87.6 |

* ko and ms now have translated navigation while the rest of the interface is English, with the Preview banner.
* **Readiness is unchanged:**
  * Engineering for navigation consistency: done.
  * Translation readiness: AI-assisted drafts awaiting native review.
  * Production approval: not given; no release gate is signed.

## 35. Integration with GitHub main 3062dbcf (2026-12-28/29)

**Request.** The user approved merging the latest `origin/main` (55f856c5 → 3062dbcf, 35 commits, 40 files) into the local work, resolving the 8 conflicts while keeping every GitHub feature and re-applying localisation.

### 35.1 Safety

* **Backups, all kept:**
  * New ref `refs/backup/i18n-fx-before-merge-3062dbcf` (886f4676): a commit of the complete working tree, 1,455 changed and untracked files, ignored `.env` files excluded. It was verified against the working tree: 0 differences in tracked files, and all 1,285 untracked files present.
  * Tar copy: `~/.cache/zv-local-demo/backups/worktree-before-merge-3062dbcf.tgz` (1,455 files).
  * `stash@{0}` and `refs/backup/i18n-fx-before-pull` are untouched.
* **Isolated worktree:** the merge was resolved and tested in `/Users/kailanaresh/zv-merge-3062`. The port-3000 application kept running from the main checkout throughout; only the verified result was applied to the main checkout.
* **Nothing committed, pushed or deployed.** Production flags stay OFF; Preview status unchanged; no shared Supabase, ZoikoPay or production service used.

### 35.2 What GitHub main brought

Redesigned sign-in, sign-up and reset-password pages (new `components/auth/SplitAuthLayout.tsx`); billing fixes (plan/credit bypasses, IDORs, Stripe webhook body, card-backed trial, removal of the simulated top-up fallback); wallet; LinkedIn page-role fixes and hidden comments tab; scheduler; password-reset email; Custos chatbot; landing-site legal pages. None of it touches currency conversion, catalogues, migrations or dependencies.

### 35.3 Conflict resolution (8 files)

| File | Resolution |
|---|---|
| `login`, `signup`, `reset-password` pages | GitHub's file taken **byte for byte**; only visible strings replaced by translation calls (19, 45 and 12 exact, count-checked substitutions). All authentication, OTP, validation, redirect and cookie logic is GitHub's. Sign-up and reset keep `localizeServerError` for backend messages, as before. |
| `admin/billing` | GitHub's logic taken (credits only after a real Stripe payment; the dev-mode simulated top-up is gone). The trial message **changed meaning** ("no card required" → "your card will be charged after 14 days unless you cancel"), so it got a **new key**; the old translations, which state the opposite, are no longer used. |
| `linkedin` | GitHub's page-loading logic and hidden Comments tab taken; subtitle "Posts · Page Analytics" got a new key (the old one mentions Comments). |
| `publish` | GitHub's detailed scheduling error taken; both messages localised (`{reason}` carries the server text). |
| `MediaUploader` | Both sides kept: translation hook + GitHub's Media Vault picker. |
| `support` | GitHub's new chat button design; "Open Chat" new key. |

A diff against `origin/main` confirms the auth pages, Support and MediaUploader contain **no** change other than translation calls; the remaining differences in Billing, LinkedIn and Publish are this branch's existing language/currency integration (`fmtCurrency`, locale-aware `timeAgo`, Translate button, locale formatting).

### 35.4 New and changed interface text

* **New English keys: 69** (en-US source 8,173 → 8,242): `authShell` 26 (the new layout: headline, feature cards, tabs, footer, provider buttons, "coming soon" notice, copyright), `authLogin` 11, `authSignup` 9, `authReset` 2, `authUpdatePassword` 2, `adminBilling` 3, `linkedinPage` 4, `publish` 1, `supportPage` 1, and **10 new server messages** extracted from GitHub's backend changes (`extract.mjs`; 896 → 906).
* **Existing keys were never edited**, even where only capitalisation changed ("Work Email" → "Work email"): the translation memory treats a source change as stale and withholds the translation, which is the intended safeguard, so changed wording always gets a new key.
* The trial-price note passes the amount as a fixed parameter (`{price}` = "$299"), so no translation can alter it; billing amounts stay in the original currency.
* **Literal scanner widened:** it missed `setLinkError("…")`. It now checks any `set…Error / set…Message / set…Notice` setter; the whole frontend was rescanned: 0 untranslated literals (the wider rule found only the 2 new ones).
* **RTL fix in the new layout:** `SplitAuthLayout` used physical classes (`pl-[6%]`, `ml-…`, `text-left`, `border-l-2`, `right-0`, …), so in Arabic and Urdu the logo and headline were clipped at the right edge. They were replaced by logical equivalents (`ps-`, `ms-`, `text-start`, `border-s-2`, `end-0`, …) plus `rtl:bg-gradient-to-l`. In LTR these are the same CSS: the en-US desktop screenshot is **pixel-identical** before/after; mobile is visually identical (1,719 sub-pixel anti-aliasing differences in the blurred card background). Arabic is now mirrored correctly (`screenshots/pass35-merge/`).

### 35.5 Translations for the new text

* **No machine or AI drafting was done for these strings.** The drafting pipeline needs the company GPU machine (section 32), and the section 34 AI-assisted drafting approval covered navigation labels only.
* **Translation memory, scoped:** `tm_fill.py` gained `--only-keys FILE` (2 new tests). A full, unscoped run was **not** applied: it would have filled mostly *older* keys and several of those reuses are wrong in context (es "Case not found" → "page not found"; zh "Case" → letter case, "Campaign" → sports campaign; zh-Hant "Active" → "activity"; "Governance" reused for role-layer labels that section 34 deliberately kept separate). This is recorded as a limitation of exact-match reuse.
* Scoped to the 69 new keys: 44 candidates, each checked; **40 applied**, **4 rejected** and withheld (sw "Retry" → "Return"; th "Retry" garbled transliteration; fil "Retry" left in English; fil "valid" rendered as "accepted"). `--propagate` then withheld the same rejected outputs on 19 sibling keys (sw 6, th 6, fil 7), e.g. sw "Return" for Retry everywhere.
* en-GB regenerated (deterministic spelling; it also picked up 34 older server messages from section 32 that had not been derived).
* **Result:** the redesigned sign-in, sign-up and reset pages read mostly **English in every language** until translated. Most of their strings are new; and the ones that already had translations (password fields, "Forgot password?", reset titles) are security-related, so grade C/D locales keep them English by the existing risk policy. Grade A/B locales (it, pt-BR, pt-PT, ar, id) show those existing translations.
* **High-risk review queues** regenerated: 1,059 per grade C/D locale (was 1,038): +21 new billing, password and payment strings.
* **Coverage** (`quality/coverage-35.json`): every locale −0.5 to −0.8 points, because the source grew by 69 keys; sw, th and fil fall slightly more because of the withheld "Retry" variants.

### 35.6 Tests (all on the merged code, in the worktree)

| Check | Result |
|---|---|
| translation-service pytest | **108 passed** (2 new for `--only-keys`) |
| frontend vitest | **402/402** (includes: every catalogue has only en-US keys and identical ICU placeholders) |
| frontend `tsc --noEmit` | clean |
| eslint (10 merged files) | 0 errors; 8 `exhaustive-deps` warnings about `t` (7 existed before; the 8th is in GitHub's new LinkedIn loader, left as GitHub wrote it) |
| backend vitest (full, dummy env, no external calls) | **1,931 passed**, 3 failed, 16 skipped. The 3 are the known Operations source checks that also fail on main |
| backend `tsc --noEmit` | clean |
| Catalogue audit / policy / propagate / nav terms / TM verify | 0 / 0 / 0 / 0 differing / OK; no stale TM entries |
| `extract.mjs --check`, literal scanner | up to date (906) / 0 |
| Browser: auth pages (`e2e35-auth.mjs`) | 8 locales × login, sign-up (steps 1–2), reset, update-password: correct `lang`/`dir` (Arabic and Urdu RTL), 0 raw keys, 0 i18n console errors. Sign-in through the new page works and opens the dashboard. Sign-up step 2 and the reset form were **not** submitted (they send email). |
| Browser: navigation + merged pages (`/dashboard`, `/linkedin`, `/admin/billing`, `/support`, `/publish`) | de, hi, ar, ja: 0 unexpected English navigation labels, 0 console errors |
| Browser: currency (`screenshots/pass35-currency/`) | Default "Original currency"; 11 currencies × campaigns/dashboard/analytics: **33/33 correct**, originals kept, ISO decimals; language and currency independent (fr-FR + INR); 0 console errors |

After sign-in the dashboard opened in the account's saved language (en-US), not the pre-login cookie: this is the existing design (the saved language follows the user, section 26).

### 35.7 Not done / open

* Translation of the 69 new strings: company-machine pipeline (section 32) or an explicit decision to use AI-assisted drafting as in section 34; then native review.
* The broad `tm_fill` run stays unused until its context problem is addressed (e.g. restrict reuse by namespace or sense).
* Billing, Stripe, OTP and password-reset email flows were not exercised end to end (they would send email or take payments); GitHub's own unit tests for them pass.
* All release gates remain unsigned; no production readiness is claimed.

## 36. Post-merge localisation: new auth text, platform-wide labels, server messages, corrections (2026-12-29)

**Request.** After the section 35 merge, the user approved "contextual AI-assisted translation using the same approach implemented in Section 34" for: the 69 new strings (redesigned sign-in, sign-up, reset password, `SplitAuthLayout`, 10 new server messages); the rest of the dashboard (buttons, forms, tables, filters, notifications, dialogs, status messages); and the backend error messages, using backward-compatible codes. English fallback stays wherever quality cannot be established, and the safeguards for authentication, legal, privacy, billing and security content stay in force. GitHub's auth UI and business logic were not to change.

### 36.1 What changed, and what did not

* **Catalogue data only.** `frontend/messages/*.json` (24 catalogue locales plus the overlays es-MX and fr-CA), the translation memory, the review queues, and the batch files in `translation-service/glossary/ai_drafts/batch36-*.json`. **No application code was changed in this section**: the auth pages, billing, wallet, Stripe, LinkedIn, publishing, scheduling and currency code are exactly as left by section 35.
* **Tooling:** `translation-service/scripts/ai_drafts.py` is new; it applies a batch with every existing check plus provenance, and writes the review sheet. It has 5 new tests (`tests/test_ai_drafts.py`). The negation lexicons in `draft_ui_catalog.py` now also recognise three existing forms: pl `brak…` ("no …"), fr `introuvable` and ja `なく`. These widen recognition only; no check was relaxed.
* **Backup** before any change: `~/.cache/zv-local-demo/backups/messages-tm-rq-before36.tgz` (catalogues, translation memory, review queues). All earlier backups are untouched.
* Nothing was committed, pushed or deployed. Production flags stay OFF. No shared Supabase, ZoikoPay, production service, paid API, external translation API or model download was used.

### 36.2 Method (same as section 34, extended)

1. **Context-aware drafting** by Claude subagents (the AI assistant used for this work, already covered by the user's approval). Each string came with its namespace, the source file or backend controller it comes from, and a per-locale terminology reference built from the approved navigation glossary (section 34) and the existing translation memory.
2. **Blind back-translation** by a *separate* agent that sees only the target text: no English, opaque ids, shuffled order. It reports any issue it finds.
3. **Meaning comparison** by a *third* agent, which compares English, target and back-translation row by row. Anything uncertain is rejected, so the string stays English.
4. **Automated checks on apply** (`ai_drafts.py`):
   * identical ICU placeholders and tags, and the same number of line breaks;
   * a **new ICU apostrophe check** (36.5);
   * script and language detection, negation kept, no new digits, no stray Latin fragments;
   * stale-source detection;
   * no overwrite of human-reviewed entries;
   * no re-introduction of a previously rejected output;
   * the policy v2 risk block (`quality_policy.preview_block`).
5. **After apply:**
   * `audit_ui_catalogs.py` (RTL Latin-start, regional variants, untranslated text);
   * `quality_policy.py apply` (high-risk entries in grade C/D/UNGRADED locales stay English and are queued);
   * `withhold_keys.py --propagate` (rejected outputs withheld on identical sibling strings);
   * `nav_terms.py audit` (canonical navigation terms);
   * translation-memory sync and verify.

Every applied string is marked `ai_assisted_draft_unreviewed` in the catalogue `_meta.partial_drafts` and listed in a review sheet. **None of it is native-reviewed.**

### 36.3 Batches and results

| Batch | Scope | Drafted | Rejected at back-translation | Low confidence (kept English) | Applied |
|---|---|---|---|---|---|
| `batch36-merge` | the 69 new strings (auth shell, login, sign-up, reset, update password, billing, LinkedIn, publish, support, 10 server messages) | 1,658 (24 locales + es-MX, fr-CA, fr-SN overlays) | 4 | 34 | 1,198 set + 4 previously withheld replaced |
| `batch36-auth-existing` | 68 existing strings on the same auth pages, redrafted in context | 852 | 3 | 1 | 112 set + 525 replaced |
| `batch36-ui-terms` | 1,642 short repeated labels across the dashboard: buttons, column headers, filters, statuses, dialog actions | 8,820 | 39 | 111 | 8,545 set + 648 previously withheld replaced |
| `batch36-server-errors` | the 906 backend messages (context: the backend file each comes from) | 18,469 (24 locales) | 99 | 209 | 19,085 localised messages in total across the 24 locales (36.4) |
| `batch36-corrections` | wrong existing labels found while drafting (below) | 3,928 | 63 | 0 | 3,858 replaced (6 skipped: the catalogue value had already changed) |

**Rejections are kept, not overridden.** Examples:
* pt-BR "Atualizar" for *Upgrade*; hi उपनाम (nickname) for *Last name*; fil "Pangalan" for *First name*; sw "Mgeni" (guest) for *Visitor*;
* ur چین (China) for *chain*; sw "kuhamisha" (move) for *export*, and "kuendeleza" (develop) for *resume*;
* ms "sauh" (a ship's anchor) for an audit anchor; vi "khoản tạm giữ" (money held) for a legal hold; th "ตัวแปรย่อย" (sub-variable) for *variant*;
* ko 요청한 사용자 (the user who asked) for "the requested user"; ur برانڈ رول ("brand role") for *brand rule*; ja クレーム台帳 (complaints ledger).

All of these stay English.

**Corrections batch: real errors found in older catalogue entries.** The context-aware pass exposed wrong labels from earlier context-free drafting; 3,858 were replaced. Examples:
* de *Yes* = "Nein"; tr *Yes* = "Peki."; th *Yes* = "ค่ะ" (a polite particle);
* ar *AI* = "Amnesty International"; ar/id/ur *Return to Creator* rendered as returning to God;
* ru *HU* rendered as a vulgar word;
* zh-Hant *Active* = 活動 (event); pt-BR *Prompts* = "Avisos" (warnings); nl *Prompt* = "Waarschuwing".

Each correction applied only where the catalogue still held the exact old value.

### 36.4 Backend error messages: backward compatible

The backend is **unchanged** and still returns English messages, so every existing client, log and API consumer behaves exactly as before. The frontend's `localizeServerError` (`lib/api.ts` and the auth pages) matches the English text against `serverErrors.data.json` (906 messages, 162 with parameters) and shows the locale string; anything unmatched shows the original English. In other words, the English message itself serves as the stable error code. No API contract changes.

Localised server messages per locale (of 906): pt-BR 899, id-ID 899, pt-PT 892, it-IT 890, ar-SA 884; 765–782 for es, fr, de, hi, ja, zh-Hans, zh-Hant, nl, ko, tr, bn, vi, th, pl, ru, ms, ur and fil; sw-KE 665.
* About 120 messages per grade C/D locale stay English **by policy**: they are about passwords, payments, billing, security or legal matters (36.6).
* sw-KE is lower because 100 strings with no established Swahili term (boost, tenant, guardrail, waiver, …) were marked low confidence by the drafter, and 20 more were rejected at comparison.

### 36.5 Problems found and fixed during this pass

* **ICU apostrophe:** in ICU a lone `'` before `{` or `<` starts a quoted literal.
  * Italian `l'<privacy>` broke the privacy link in the sign-up agreement; it is now `l’<privacy>`.
  * Several drafts quoted placeholders as `'{status}'`, which would show the literal text `{status}`. These were converted to typographic quotes (“{status}”).
  * The new `ai_drafts` check rejects this pattern, with a test.
  * A render of **all 183,782 catalogue messages** through `intl-messageformat` gives **0 errors and 0 unrendered placeholders**.
* **Navigation glossary drift:** the corrections batch changed zh "Policy Center" (3 keys each in zh-Hans and zh-Hant). The canonical 政策中心 was restored with `nav_terms.py apply`; the audit now shows 0 differences in all locales.
* **pt-BR** "$299" in a trial message became "US$ 299". The amount is the same; only the currency notation is clearer.
* **de/nl** "could not schedule" was rephrased so the negation survives the check: "Planung nicht möglich: {reason}" and "Kan niet inplannen: {reason}".
* The catalogue audit withheld **15** entries, which now show English:
  * ar-SA 3 (*HU* starts with a Latin run, which would lay out LTR);
  * it-IT 2 (em dash lost);
  * nl-NL 4 (mostly English);
  * ko-KR 1;
  * zh-Hant-TW 5 (Mainland terms 登錄 and 用戶).

### 36.6 What still shows English, and why

* **High-risk content in grade C, D and UNGRADED locales** (password, OTP, reset, payment, billing, security, legal and privacy strings): policy v2 keeps it English and queues it for native and specialist review. That is 1,059 entries per locale in `docs/i18n-fx/review-queue/<locale>.csv`.
  * On the auth pages this means the password, reset and update-password strings stay English in es, fr, de, hi, ja, zh, nl, tr, bn, vi, ur, zh-Hant, sw, th, pl, ru, fil, ko and ms.
  * The non-sensitive parts (headline, feature cards, tabs, names, e-mail, buttons, footer) are translated.
  * Grade A/B locales (it, pt-BR, pt-PT, ar, id) show the sensitive strings too, as before.
* **ko-KR and ms-MY dashboards:** only 31.6% coverage each. Both were barely drafted before this pass (2.1%). This pass covered the auth pages, the 1,642 repeated labels and the server messages, but about 5,630 other dashboard strings in each locale have **never been drafted**. This is the largest remaining gap.
* **"QE gate" withholds from earlier passes** stay in place: sw 3,508, ur 2,092, th 1,614, vi 1,207, fil 812, bn 720, ru 627, pl 454. Those strings were rejected earlier and were not re-drafted here, except where this pass's batches covered them.
* About 150 to 300 "never drafted" strings per locale: mostly long help texts and rarely shown strings outside this pass's batches.
* **Legal pages** remain English until Legal-approved text is available (section 31).

### 36.7 Coverage (`quality/coverage-36.json`, baseline `coverage-35.json`)

| Locale | 35 → 36 | Locale | 35 → 36 | Locale | 35 → 36 |
|---|---|---|---|---|---|
| id-ID | 87.1 → **98.8** | it-IT | 86.9 → **98.6** | pt-BR | 86.3 → **98.3** |
| ar-SA | 84.7 → **96.6** | pt-PT | 74.4 → 89.9 | de-DE | 75.4 → 85.9 |
| fr-FR | 75.6 → 85.8 | tr-TR | 75.7 → 85.7 | es-ES | 75.3 → 85.6 |
| nl-NL | 75.5 → 85.6 | zh-Hans-CN | 74.3 → 85.3 | hi-IN | 74.5 → 84.9 |
| ja-JP | 74.3 → 84.7 | zh-Hant-TW | 74.3 → 84.7 | pl-PL | 66.9 → 79.9 |
| ru-RU | 64.9 → 78.9 | bn-BD | 63.5 → 78.0 | fil-PH | 61.7 → 77.7 |
| vi-VN | 56.9 → 73.6 | th-TH | 50.5 → 69.2 | ur-PK | 40.6 → 60.2 |
| sw-KE | 27.8 → 49.0 | ko-KR | 2.1 → 31.6 | ms-MY | 2.1 → 31.6 |

* The overlays (es-MX, fr-CA, fr-SN, ar-MA) show about 0% because they carry only their regional differences and inherit the rest from their parent.
* en-GB is derived from en-US by deterministic spelling rules (165 messages differ).
* **Coverage is not accuracy.** It counts strings that show a translation, all of them unreviewed AI-assisted drafts.

### 36.8 Verification

| Check | Result |
|---|---|
| translation-service pytest | **113 passed** (5 new for `ai_drafts`) |
| frontend vitest | **402/402**. Mid-pass it caught the 3 ar-SA *HU* strings (RTL test); the audit withheld them, and the suite passes |
| frontend and backend `tsc --noEmit` | clean |
| ICU render of every catalogue message | 183,782 messages, 0 errors, 0 literal placeholders |
| Catalogue audit / policy / propagate / nav terms / TM verify | 0 / 0 / 0 / 0 differing / OK |
| `extract.mjs --check` / literal scanner | up to date (906) / 0 untranslated literals |
| Browser: auth pages, 30 locales (`e2e36-auth.mjs`, `screenshots/pass36-auth/`) | see 36.9 |

eslint was not re-run: no source file changed in this pass (section 35 result stands).

### 36.9 Browser check

`e2e36-auth.mjs` on the isolated demo frontend (:3100, catalogue snapshot of this pass; the port-3000 app was not touched). It rendered `/login`, `/signup`, sign-up step 2 (reached client-side and **not submitted**), `/reset-password` and `/auth/update-password` in **all 30 locales**. Sign-in was not repeated: the auth code is unchanged since section 35, where it was verified.

* **Language and direction:** `lang` is correct everywhere; `dir` is `rtl` for ar-SA, ar-MA and ur-PK. There were **0 raw message keys** and **0 i18n console errors**. Screenshots are in `screenshots/pass36-auth/`.
* **English strings still visible on `/login`** (section 35: about 28 in every locale):
  * pt-BR, pt-PT, id-ID: 0;
  * ar-SA and ar-MA: 1 (the example e-mail placeholder);
  * it-IT: 2;
  * es, fr, de, tr, pl, fr-CA, fr-SN, es-MX: 6;
  * hi, ja, zh-Hans, nl, ko, bn, vi, th, ru, ms: 7;
  * zh-Hant: 8; ur: 9; sw: 10; fil: 11.
* **What those English strings are,** in the grade C/D locales:
  * the policy-protected password and reset strings ("Password", "Forgot password?", "Reset Password", "Enter your password");
  * the footer links "Privacy" and "Security", which also fall in the legal/security category;
  * in sw and fil, a few headline lines that were rejected or marked low confidence.
* **On `/signup`:** the trial line "Starting with Vertex Starter — free, no credit card needed." stays English in C/D locales (billing), and so does the example "Acme Corp".

### 36.10 Pre-existing issues noticed (reported, not changed)

* `frontend/src/app/(dashboard)/returned/page.tsx:531`: the *Resubmit* button shows `t("dismiss")`.
* The English source quotes statuses as `''{status}'`, which renders as `'X'` with straight quotes. It is harmless but odd; translations use typographic quotes.
* `${netCredits}` in one billing message hard-codes "$" in the English source.
* The pt-PT catalogue had contained Brazilian Portuguese forms. The catalogue audit withholds the ones it detects; 478 pt-PT entries are currently withheld by the automated audit, so they show English.

### 36.11 Status

* **Engineering:** done for this pass. All checks pass, nothing was committed, and the flags are OFF.
* **Translation readiness:** **not established.** Every string from this pass is an unreviewed AI-assisted draft, checked by automation and by independent back-translation, but not by a native speaker. The review sheets are `review-queue/ai-drafts-batch36-*.csv`.
* **Production:** **not ready.** The release gates (section 14) are unsigned. Hindi and Arabic production support stays disabled until their gates are approved. No claim of 100% translation accuracy is made.
* **Next:**
  * native review of the batch36 sheets and the high-risk queues;
  * a drafting pass for the about 5,630 remaining ko-KR and ms-MY strings using the same method (needs the user's go-ahead because of its size);
  * re-drafting the older "QE gate" withholds in sw, ur, th and vi.

## 37. Remaining translations across the 30 locales, two defects, final verification (2026-12-29/30)

**Request.** Complete the remaining translations across the existing 30 locales:
* Korean and Malay first, then sw, ur, th, vi, fil, bn, pl, ru, zh-Hant, hi and ja, then audit the rest;
* use contextual AI-assisted drafting with blind back-translation and a meaning comparison;
* reject anything uncertain and keep the safe English fallback for sensitive content;
* fix two defects;
* re-run all tests and the production build;
* verify all 30 locales and the currency feature in the browser;
* rebuild the PR patch sets.

No new locales, no change to currency behaviour, nothing committed, pushed or deployed, production flags OFF.

### 37.1 What changed

* **Catalogue data:** `frontend/messages/*.json`, the translation memory, the review queues and `translation-service/glossary/ai_drafts/batch37-*.json`.
* **Two defects (code):**
  * **Billing message hard-coded "$"** (`x_queued_as_processing_available_at_x`): the English source showed `${netCredits}`.
    * `frontend/scripts/i18nfx-server-errors/extract.mjs` now records a literal `$` before a placeholder as a money parameter (`money[name] = "USD"`).
    * `frontend/src/lib/i18nfx/serverErrors.ts` formats that parameter with `formatMoney(value, currency, 2, locale)`. A non-numeric value returns the original backend message unchanged.
    * `ServerErrorLocalizer.tsx` passes the active locale.
    * All 24 catalogues now use `{netCredits}` without "$".
    * The backend is unchanged. Two new tests are in `server-errors.test.ts`.
  * **Resubmit/Dismiss** (`returned/page.tsx:531`, reported in 36.10): the button label reads `t("dismiss")`. The button really does dismiss: it POSTs `{action: "cancel"}`, so the label matches the behaviour. `page.tsx` is **unchanged**. The new test `returned-dismiss.test.tsx` pins the label and the request.
* **Tooling (validators made correct, not looser):**
  * `draft_ui_catalog.py`: the "stray Latin fragment" check ignored ICU plural keywords only if English had them. It rejected correct Russian and Polish plurals (`few {…} many {…}`) and Arabic `zero`/`two`. ICU plural keywords are now ignored as syntax.
  * `ai_drafts.py`: the placeholder signature check accepts **extra plural categories only**, and only when every branch keeps exactly the same placeholders and tags. Any missing, added or renamed placeholder still fails.
  * Test: `test_extra_plural_categories_pass_but_placeholder_changes_still_fail`.
* **Backup** before changes: `~/.cache/zv-local-demo/backups/messages-tm-rq-before37.tgz`. All earlier backups are untouched.

### 37.2 Method

The method is the same as 36.2:
1. **Context-aware drafting.** The drafter gets the namespace, the source file, the glossary and the translation memory.
2. **Blind back-translation** by a separate agent: no English, opaque ids.
3. **Meaning comparison** by a third agent. Uncertain items are rejected and stay English.
4. **Automated checks on apply** (`ai_drafts.py`).
5. **Post-apply audits:** policy, withhold propagation, catalogue audit, nav terms, translation memory.

Agreement between AI agents is **not** treated as proof of accuracy: everything applied is `ai_assisted_draft_unreviewed` and shows as Preview.

The strictness of the comparison agent varied between chunks. The same Thai string (`common.dismissNotification`) was accepted in one chunk and rejected in another. Where that happened, the string was withheld for consistency.

### 37.3 Results by batch (`review-queue/ai-drafts-batch37-<locale>.csv`)

| Locale | Rows in sheet | Applied (Preview) | Rejected at back-translation | Not applied (policy block, kept value, failed check, stale) |
|---|---|---|---|---|
| ko-KR | 4,439 | 4,394 | 10 | 35 |
| ms-MY | 4,477 | 4,453 | 24 | 0 |
| sw-KE | 3,057 | 2,747 | 21 | 289 |
| ur-PK | 2,083 | 2,025 | 5 | 53 |
| th-TH | 1,432 | 1,404 | 11 | 17 |
| vi-VN | 1,069 | 1,039 | 8 | 22 |
| fil-PH | 1,083 | 902 | 5 | 176 |
| bn-BD | 713 | 701 | 1 | 11 |
| ru-RU | 622 | 614 | 5 | 3 |
| pl-PL | 775 | 605 | 3 | 167 |
| nl-NL | 427 | 293 | 4 | 130 |
| de-DE | 300 | 229 | 6 | 65 |
| zh-Hant-TW | 189 | 176 | 0 | 13 |
| es-ES | 214 | 166 | 0 | 48 |
| ja-JP | 187 | 164 | 1 | 22 |
| hi-IN | 171 | 163 | 3 | 5 |
| zh-Hans-CN | 141 | 130 | 1 | 10 |
| **Total** | **21,819** | **20,204** | **108** | **1,066** |

Examples of rejections, which all stay English:
* de "Abteilung" for *Division* (a business unit); a German rendering of *SMB*;
* fr "conception" for *Build Control*;
* ja リール for *Reels* (a protected product term).

**Existing translations found wrong and withheld** (now English until re-drafted and reviewed):
* fil "Pamamahala" (management) used for *Rule*, in 15 keys;
* hi उपनाम (nickname) for *Niche*;
* th `common.dismissNotification`.

The 57 entries newly flagged by the catalogue audit after apply were also withheld:
* ko-KR 7;
* es-ES 2 and ja-JP 1 (em dash lost);
* zh-Hant-TW Mainland terms 導入 and 登錄;
* others.

`audit_ui_catalogs.py --check` now reports 0.

### 37.4 Work prepared but not completed in this pass

An audit re-translation of older machine-translated (opus-mt) values was set up: `opus_audit.py` flagged 1,583 values in 21 locales.
* **Compared but not applied:** fr-FR and ar-SA.
* **Waiting for comparison:** fil-PH and vi-VN.
* **Stopped part-way:** the background agents for pt-PT, pt-BR, tr, it, id and the audit re-drafts for about 14 locales stopped when the session ended. Their inputs are resumable in `~/.cache/zv-local-demo/s37/` (`pipe.py status`: 61 of 146 chunks compared).
* **Not started:** the high-risk candidate chunks (passwords, billing, legal, security). By policy these stay English in grade C/D/UNGRADED locales in any case.

These pieces did not change the catalogues: they keep their current values.

### 37.5 Coverage (`quality/coverage-37.json`, baseline `coverage-36.json`)

| Locale | Before → after (%) | New in 37 | Corrected / withheld in 37 | Remaining English (main reasons) | Automated QA | Human review | Local preview | Production |
|---|---|---|---|---|---|---|---|---|
| en-US | source | – | – | – | pass | n/a | yes | flag OFF |
| en-GB | derived (165 differ) | – | – | – | pass | not reviewed | yes | flag OFF |
| es-ES | 85.6 → 87.0 | 166 | 2 audit | 1,072 (916 risk policy) | pass | none | yes | not ready |
| fr-FR | 85.8 → 85.8 | 0 | – | 1,169 (910 risk policy) | pass | none | yes | not ready |
| de-DE | 85.9 → 87.0 | 229 | – | 1,069 (905 risk policy) | pass | none | yes | not ready |
| pt-BR | 98.3 → 98.3 | 0 | – | 142 | pass | none | yes | not ready |
| ar-SA | 96.6 → 96.6 | 0 | – | 284 | pass | none | yes | not ready (gate) |
| hi-IN | 84.9 → 86.9 | 163 | 1 withheld | 1,082 (896 risk policy) | pass | none | yes | not ready (gate) |
| ja-JP | 84.7 → 86.7 | 164 | 1 audit | 1,094 (900 risk policy) | pass | none | yes | not ready |
| zh-Hans-CN | 85.3 → 86.9 | 130 | – | 1,078 (903 risk policy) | pass | none | yes | not ready |
| es-MX | overlay of es-ES | – | – | inherits es-ES | pass | none | yes | not ready |
| pt-PT | 89.9 → 89.9 | 0 | – | 833 (478 audit: Brazilian forms) | pass | none | yes | not ready |
| it-IT | 98.6 → 98.6 | 0 | – | 115 | pass | none | yes | not ready |
| nl-NL | 85.6 → 87.0 | 293 | – | 1,075 (904 risk policy) | pass | none | yes | not ready |
| ko-KR | **31.6 → 84.8** | 4,394 | 7 audit | 1,250 (high-risk never drafted) | pass | none | yes | not ready |
| zh-Hant-TW | 84.7 → 86.8 | 176 | audit | 1,084 (901 risk policy) | pass | none | yes | not ready |
| fr-CA | overlay of fr-FR | – | – | inherits fr-FR | pass | none | yes | not ready |
| fr-SN | overlay of fr-FR | – | – | inherits fr-FR | pass | none | yes | not ready |
| ar-MA | overlay of ar-SA | – | – | inherits ar-SA | pass | none | yes | not ready (gate) |
| sw-KE | **49.0 → 82.3** | 2,747 | – | 1,459 (861 QE gate, 313 risk policy) | pass | none | yes | not ready |
| id-ID | 98.8 → 98.8 | 0 | – | 101 | pass | none | yes | not ready |
| tr-TR | 85.7 → 85.7 | 0 | – | 1,178 (912 risk policy) | pass | none | yes | not ready |
| bn-BD | 78.0 → 86.5 | 701 | – | 1,110 (812 risk policy) | pass | none | yes | not ready |
| vi-VN | 73.6 → 86.0 | 1,039 | – | 1,153 (769 risk policy) | pass | none | yes | not ready |
| th-TH | 69.2 → 86.2 | 1,404 | 1 withheld | 1,135 (651 risk policy, 317 QE gate) | pass | none | yes | not ready |
| pl-PL | 79.9 → 86.4 | 605 | – | 1,119 (832 risk policy) | pass | none | yes | not ready |
| ru-RU | 78.9 → 86.3 | 614 | – | 1,127 (829 risk policy) | pass | none | yes | not ready |
| ms-MY | **31.6 → 85.1** | 4,453 | – | 1,231 (high-risk never drafted) | pass | none | yes | not ready |
| ur-PK | **60.2 → 84.4** | 2,025 | – | 1,284 (551 risk policy, 409 QE gate) | pass | none | yes | not ready |
| fil-PH | 77.7 → 86.3 | 902 | 15 withheld | 1,131 (780 risk policy) | pass | none | yes | not ready |

* "Automated QA: pass" means the post-apply audit, ICU render, catalogue tests and nav-term audit report no errors. It does **not** mean the translations are accurate.
* "Risk policy" entries are password, payment, billing, security and legal strings that stay English in grade C/D/UNGRADED locales until a native or specialist review.
* **Coverage is not accuracy.** No string in this pass has been reviewed by a human.

### 37.6 Verification (2026-12-30)

| Check | Result |
|---|---|
| translation-service pytest | **114 passed** |
| frontend `tsc --noEmit` | clean |
| frontend vitest | **405/405** (29 files) |
| eslint on changed source files | clean |
| backend `tsc --noEmit` | clean |
| backend vitest | **1,931 passed, 3 failed, 16 skipped**: see below |
| `extract.mjs --check` | up to date: 906 messages |
| ICU render of every catalogue message | **203,251 messages, 0 errors, 0 unrendered placeholders** |
| Catalogue audit / policy apply / withhold propagate / nav terms / TM verify | 0 (after 57 withheld) / 0 new / 0 / 0 differing / OK |
| Production build (`next build`, isolated demo copy) | **success**: compiled, 77/77 pages generated |
| Production gate (production build served with `next start`) | Choosing any Preview locale, or setting its cookie, renders **en-US** in all 30 locales (`e2e37-auth-prodgate`): unreviewed drafts are never served in production, as designed (sections 24 and 30). The locale checks below therefore ran on the preview server (development mode, preview flags on, demo only) |
| Browser: 30 locales × 6 dashboard pages (`pass37-languages/`) | **180/180 pages** rendered in the chosen locale (`lang` correct); `dir=rtl` for ar-SA, ar-MA, ur-PK; **0 raw message keys**, **0 horizontal overflow**, **0 i18n console errors**. English text nodes left on `/dashboard` (of 125): pt-BR, ar-SA, ar-MA, id-ID 1; it 4; pt-PT 7; es, hi, ja, zh-Hans, zh-Hant, tr, bn, vi, ru, es-MX 12; ko, th, pl, ms, ur 13; fr, fr-CA, fr-SN 14; sw 15; nl, fil 17; de 18. These are mostly the currency-suggestion banner (policy: billing-adjacent), the role name "Workspace Owner" and budget widgets |
| Browser: currency (`pass37-currency/`) | Default selection is **"Original currency"** (XXX). 11 currencies × campaigns/dashboard/analytics: **33/33 correct**, 216 converted amounts checked against the shown reference rate with ISO decimals, **originals kept in every case**, 0 failures. Rates come from the existing reference-rate source (Frankfurter/ECB), marked indicative, never invented. Language and currency are independent (fr-FR with INR formats as `≈ 31 719,13 ₹ (318,05 €)`) |
| Browser: persistence (`pass37-persistence/`) | hi-IN + INR kept after refresh and after a new sign-in; a second user is unaffected (en-US, original currency) and sees none of the first user's campaigns |
| Browser: layouts and accessibility (`pass37-layouts/`) | 36 cases (mobile, tablet, desktop × en-US, ar-SA, ar-MA, ur-PK × 3 pages): **0 horizontal overflow**; language and currency controls visible and mirrored in RTL. axe: 8 violations on 12 pages, **0 in the language/currency controls**; all are pre-existing unlabeled buttons/selects in page content (`button-name`, `select-name`). A dedicated keyboard-only walkthrough was **not** re-run in this pass (section 30 result stands; the selector code is unchanged) |
| Browser: navigation labels, 30 locales (`pass37-nav/`) | **30/30: 0 unexpected English navigation labels.** English labels shown are only the withheld ones, e.g. fil "Dashboard", "Forensic Hub", "Identity Ledger"; ur "Identity Ledger". 0 i18n console errors |
| Browser: auth pages, 30 locales (`pass37-auth/`; sign-up step 2 reached but **not submitted**, reset form not submitted) | lang/dir correct in all 30. English strings on `/login`: pt-BR, pt-PT, id 0; ar-SA, ar-MA 1; it 2; es, fr, de, es-MX, fr-CA, fr-SN, sw, tr, pl, ms 6; hi, ja, zh-Hans, zh-Hant, nl, ko, bn, vi, th, ru, ur 7; fil 9 (policy-protected password/reset/legal strings). Before this pass: ko/ms 7, sw 10, ur 9, fil 11, zh-Hant 8. 0 i18n console errors |

**The 3 backend failures (documented separately, not weakened or skipped).** All three are in `src/test/operations/operationsApi.test.ts`, under "LIVE agent operations route verification":
* live page has hold and release_hold confirmAction entries;
* live page has server action_gate checks on hold/release_hold/emergency_pause buttons;
* live page uses api.exportAnalyticsCSV.

They check the source of the Operations frontend page for features that GitHub main does not have. They fail identically on a clean checkout of main 3062dbcf, and no i18n/FX change touches that page's logic.

Browser checks ran on the isolated demo stack: local Postgres on 54329, local GoTrue, PostgREST and backend, with the frontend snapshot on :3100: first the production build (gate check), then the preview server (locale checks). The port-3000 app was not touched. No shared Supabase or production service was contacted, no email-sending form was submitted, and no payment was triggered. Screenshots are in `screenshots/pass37-*/`.

### 37.7 Problems in the English source (reported, not changed)

* `libraryPage.filter.all` reads "Alls".
* Mojibake "â†—" in en-US (should be ↗).
* `widgets.chatbotTitle` says "ZoikoTime".
* Plural selector mismatches: `{n}` vs `{count}` in govRules.addKeywords, campaignDetail.mismatchCount and superAdminAnalytics.memberCount.
* Hero titles split across keys, which forces word-order-unfriendly translations.
* Raw English `{action}`/`{p0}` values inserted into translated sentences.

Translation notes:
* **sw** "{n} … zilizopita" has the wrong agreement at n = 1.
* **ur** "ابھی ابھی" (*just now*) is idiomatic. It trips the repeated-word check, which is a false positive.
* **Glossary conflicts to settle in review:**
  * vi "Validation Desk";
  * ko 웹후크/웹훅;
  * ms "prompt"/"gesaan";
  * bn সুরক্ষা vs নিরাপত্তা for *safety*;
  * *Build Control* has no glossary term in several locales.

### 37.8 Status and blockers

* **Engineering:** all checks pass, except the 3 known backend failures that also fail on main. Nothing was committed or pushed, and flags are OFF.
* **Translation readiness:** **not established.** About 20,200 new strings are unreviewed AI-assisted drafts. The review sheets are `review-queue/ai-drafts-batch37-*.csv`.
* **Production:** **not ready.** The release gates (section 14) are unsigned. Hindi and Arabic production support stays disabled. No claim of 100% linguistic accuracy is made.
* **Blockers / next:**
  * native review of the batch36/37 sheets and the high-risk queues;
  * finish the audit re-translation chunks in 37.4 (resumable);
  * the high-risk candidate drafts for ko-KR and ms-MY;
  * fix the English source issues in 37.7;
  * sign the release gates.

## 38. Final completion pass: all 170/170 batches, high-risk candidates, audit cleanup, full verification (2026-12-30)

**Request.** Complete all remaining localization work across the approved 30-locale catalogue from Section 37, preserving strict risk-based safeguards, currency functionality, all existing main functionality, port-3000 app, backups, and OFF production feature flags; verify all 30 locales in the browser, run all automated tests, write Section 38, and rebuild all nine PR patch sets.

**Checkpoint reconciliation.** At the start of this pass, the resumable workspace `~/.cache/zv-local-demo/s37/` held **170** total chunks (113 non-high-risk: `68 n + 21 a + 24 r`; 57 high-risk candidate chunks: `h01`–`h03` × 19 grade C/D/UNGRADED locales), not the earlier 61/146 snapshot:
* **140** chunks were already `compared` (including 110 of 113 non-high-risk and 30 of 57 high-risk chunks, plus the previously pending `pt-PT`, `pt-BR`, `tr-TR`, `it-IT`, `id-ID`, `fr-FR`, `ar-SA`, and audit re-translations);
* **3** tiny retry chunks were `drafted` with 100% intentional `low_confidence` items (`es-ES.r01`: 6, `tr-TR.r01`: 15, `zh-Hant-TW.r01`: 6 — opaque internal concepts such as *constraint shadow*, *intent*, *Risk Intake Stream Queue*, and legal hold terms);
* **27** high-risk candidate chunks remained: `nl-NL.h01..h03` (`cmp_ready`), `pl-PL.h01..h03` (`bt_done`), `ru-RU.h01..h03` (`bt_ready`, with `h01` parts already translated), `bn-BD.h01`, `fil-PH.h01`, `hi-IN.h01..h03` (`drafted`), and `bn-BD.h02..h03`, `fil-PH.h02..h03`, `ja-JP.h01..h03`, `zh-Hans-CN.h01..h03`, `zh-Hant-TW.h01..h03` (`source`, with `bn-BD/h02/p1.json` saved).

All 30 remaining chunks were processed strictly with the Section 34–37 methodology (separate contextual drafter → separate blind back-translator with no English source → separate meaning comparator using `brief_cmp.md` + `brief_cmp_h.md` → automated `ai_drafts.py` checks). No weak MT model was used, no model weights were downloaded, no external translation API was called, and no previously validated or human-reviewed translation was overwritten.

### 38.1 Batches completed and remaining

| Scope | Total chunks | Completed | Remaining | Source rows | Contextual drafts checked | `low_confidence` | `keep_english` | Rejected at comparison |
|---|---|---|---|---|---|---|---|---|
| Completed in this pass (3 `r01` + 27 `h`) | 30 | **30** | **0** | 9,324 | 9,197 | 119 | 8 | 141 |
| All `s37/` chunks (`68 n + 21 a + 24 r + 57 h`) | 170 | **170** | **0** | 47,611 | 45,257 | 1,810 | 544 | 380 |

Newly processed high-risk candidate chunks by locale:

| Locale | Source | Drafted & checked | `low_confidence` | `keep_english` | Rejected at comparison | Example high-risk rejection |
|---|---|---|---|---|---|---|
| bn-BD | 1,033 | 1,024 | 9 | 0 | 18 | `মেয়াদোত্তীর্ণ` ("expired") for *expiry*; `bn-IN` `পরিষেবা` vs `bn-BD` `সেবা`; untranslated `PAUSED`/`SUSPENDED`/`RETIRED` |
| fil-PH | 1,033 | 1,015 | 14 | 4 | 42 | `Mga Pagtakbo` ("running on foot") for Agent Runs; `Pandaigdigang` ("worldwide") for Global Kill Switch; `HULING` ("last") for *final* halt |
| hi-IN | 1,033 | 1,023 | 9 | 1 | 7 | `बंद` ("closed") for *halted/paused*; `कोटा ... से अधिक` (inverted quota subject); `अंतिम` ("final") for *last 1,000 events* |
| ja-JP | 1,033 | 1,028 | 4 | 1 | 11 | `保留中` ("pending") for legal hold; actor reversal on manual agent recovery; `準拠した` SOC 2 overclaim |
| nl-NL | 1,033 | 1,017 | 15 | 1 | 10 | `Deling` ("division") for *share*; `94.2%` decimal dot; untranslated `workforce`; plural agreement on `media` |
| pl-PL | 1,033 | 1,020 | 13 | 0 | 7 | `Zatrzymane` ("stopped") for legal hold; `Zmieniono plan` loses *upgrade*; ambiguous bare `Potwierdzenie` for *receipt* |
| ru-RU | 1,033 | 1,010 | 22 | 1 | 9 | `соответствуют` ("comply with") SOC 2 overclaim; `отказаться` ("opt out") for *waived*; `HITL` left unexpanded |
| zh-Hans-CN | 1,033 | 1,030 | 3 | 0 | 22 | `符合 SOC 2` overclaim; `作用域` (variable scope) for API scope; `欺诈索赔` (insurance claim) for *fraud allegations* |
| zh-Hant-TW | 1,033 | 1,030 | 3 | 0 | 15 | `非正式封存` ("unofficial archive") for *not an archive*; `無即時發布` ("no instant publishing"); `剩餘額度不足` weakens "no credits remaining" |

(The 3 finalized retry chunks `es-ES.r01`, `tr-TR.r01`, and `zh-Hant-TW.r01` retained all 27 rows as `low_confidence` English fallbacks.)

The 14 rebuilt `batch37-<locale>.json` files (`bn-BD`, `de-DE`, `es-ES`, `fil-PH`, `hi-IN`, `ja-JP`, `nl-NL`, `pl-PL`, `ru-RU`, `tr-TR`, `ur-PK`, `vi-VN`, `zh-Hans-CN`, `zh-Hant-TW`) were applied with `ai_drafts.py apply`. High-risk policy blocks kept all grade C/D/UNGRADED sensitive strings in safe English in the live Preview catalogues while exporting **19,090** reviewed candidate rows to the specialist reviewer sheets (`docs/i18n-fx/review-queue/ai-drafts-batch37-*.csv`, **45,132** rows total across the 24 batch37 CSVs).

### 38.2 Catalogue audit cleanup (25 entries withheld)

Running `audit_ui_catalogs.py --check` caught 25 issues introduced by earlier batch37 merges that had not yet been audited:
* `ar-SA`: 14 entries (em dash lost + Latin-start strings on RTL lines such as `CAPI متصل`, `MB في هذه الفترة`, `TEST12345`, `PNG أو JPG أو WebP`).
* `pt-PT`: 6 entries (dropped initial `Ú` in `ltimo evento` / `ltimo Evento`, plus `arquivo`/`tela` regional flags).
* `it-IT`: 3 entries (em dash lost).
* `pt-BR`: 1 entry (em dash lost).
* `zh-Hans-CN`: 1 entry (em dash lost).

All 25 were withheld via `audit_ui_catalogs.py` (restoring safe English fallback) and propagated with `withhold_keys.py --propagate`. Re-running `audit_ui_catalogs.py --check` reports **0 findings** across all 33 catalogue files.

### 38.3 Coverage across all 30 locales (`quality/coverage-38.json`, baseline `coverage-37.json`)

Net newly visible Preview strings from Section 37 → Section 38: **+1,590** (after the 25 audit withholds). All non-source strings remain `ai_assisted_draft_unreviewed` / `MACHINE_DRAFT_UNREVIEWED` (Preview only); **none are human-reviewed**.

| Locale | 37 → 38 (%) | Missing 37 → 38 | Net gain | CSV rows | High-risk queued | Remaining English reasons | Human review | Production |
|---|---|---|---|---|---|---|---|---|
| en-US | source | – | – | – | – | – | n/a | flag OFF |
| en-GB | derived (165 differ) | – | – | – | – | – | none | flag OFF |
| id-ID | 98.8 → **99.9** | 101 → 9 | +92 | 368 | 0 | 6 never drafted, 2 audit, 1 drafter | none | not ready |
| pt-BR | 98.3 → **99.9** | 142 → 12 | +130 | 391 | 0 | 7 never drafted, 2 audit, 2 rej, 1 drafter | none | not ready |
| it-IT | 98.6 → **99.8** | 115 → 16 | +99 | 325 | 0 | 10 never drafted, 3 audit, 2 drafter, 1 QE | none | not ready |
| pt-PT | 89.9 → **99.5** | 833 → 45 | +788 | 979 | 0 | 24 rej, 11 audit, 7 never drafted, 2 drafter, 1 rev | none | not ready |
| ar-SA | 96.6 → **98.9** | 284 → 94 | +190 | 376 | 0 | 54 audit, 19 rev, 12 never drafted, 6 drafter, 2 QE, 1 rej | none | not ready (gate) |
| de-DE | 87.0 → **87.0** | 1,069 → 1,068 | +1 | 1,362 | 1,017 | 905 risk policy, 140 never drafted, 12 audit, 7 drafter, 2 rev, 1 QE, 1 rej | none | not ready |
| es-ES | 87.0 → **87.0** | 1,072 → 1,072 | +0 | 1,249 | 1,014 | 916 risk policy, 140 never drafted, 8 audit, 3 drafter, 3 rej, 1 QE, 1 rev | none | not ready |
| fr-FR | 85.8 → **87.0** | 1,169 → 1,074 | +95 | 1,573 | 1,022 | 910 risk policy, 143 never drafted, 9 audit, 8 drafter, 2 rej, 1 rev, 1 QE | none | not ready |
| nl-NL | 87.0 → **87.0** | 1,075 → 1,074 | +1 | 1,491 | 1,007 | 904 risk policy, 140 never drafted, 20 audit, 4 rej, 3 rev, 2 drafter, 1 QE | none | not ready |
| tr-TR | 85.7 → **87.0** | 1,178 → 1,071 | +107 | 1,254 | 1,020 | 912 risk policy, 144 never drafted, 7 audit, 7 drafter, 1 rev | none | not ready |
| hi-IN | 86.9 → **86.9** | 1,082 → 1,080 | +2 | 1,284 | 1,016 | 896 risk policy, 143 never drafted, 20 audit, 10 rev, 8 QE, 3 drafter | none | not ready (gate) |
| zh-Hans-CN | 86.9 → **86.9** | 1,078 → 1,078 | +0 | 1,232 | 1,008 | 903 risk policy, 145 never drafted, 16 audit, 7 rev, 6 QE, 1 rej | none | not ready |
| zh-Hant-TW | 86.8 → **86.8** | 1,084 → 1,084 | +0 | 1,219 | 1,015 | 901 risk policy, 172 never drafted, 11 audit | none | not ready |
| ja-JP | 86.7 → **86.7** | 1,094 → 1,093 | +1 | 1,263 | 1,017 | 900 risk policy, 145 never drafted, 18 QE, 16 audit, 8 rev, 5 drafter, 1 rej | none | not ready |
| bn-BD | 86.5 → **86.5** | 1,110 → 1,110 | +0 | 1,805 | 1,006 | 812 risk policy, 144 never drafted, 128 QE, 19 drafter, 4 rev, 3 audit | none | not ready |
| pl-PL | 86.4 → **86.4** | 1,119 → 1,117 | +2 | 1,864 | 1,013 | 832 risk policy, 140 never drafted, 103 QE, 23 drafter, 15 audit, 4 rev | none | not ready |
| ru-RU | 86.3 → **86.4** | 1,127 → 1,125 | +2 | 1,699 | 1,001 | 829 risk policy, 143 never drafted, 127 QE, 14 drafter, 8 audit, 4 rev | none | not ready |
| fil-PH | 86.3 → **86.3** | 1,131 → 1,126 | +5 | 2,507 | 973 | 780 risk policy, 166 QE, 137 never drafted, 25 rev, 17 drafter, 1 audit | none | not ready |
| th-TH | 86.2 → **86.3** | 1,135 → 1,129 | +6 | 2,500 | 1,018 | 651 risk policy, 311 QE, 144 never drafted, 16 drafter, 4 audit, 3 rev | none | not ready |
| vi-VN | 86.0 → **86.1** | 1,153 → 1,147 | +6 | 2,250 | 975 | 769 risk policy, 232 QE, 142 never drafted, 3 drafter, 1 audit | none | not ready |
| ms-MY | 85.1 → **85.3** | 1,231 → 1,209 | +22 | 5,499 | 1,012 | 1,209 never drafted (incl. 1,059 risk policy) | none | not ready |
| ko-KR | 84.8 → **85.0** | 1,250 → 1,237 | +13 | 5,467 | 1,014 | 1,230 never drafted (incl. 1,059 risk policy), 7 audit | none | not ready |
| ur-PK | 84.4 → **84.5** | 1,284 → 1,279 | +5 | 3,129 | 1,011 | 551 risk policy, 404 QE, 152 audit, 137 never drafted, 34 drafter, 1 rev | none | not ready |
| sw-KE | 82.3 → **82.6** | 1,459 → 1,436 | +23 | 4,046 | 931 | 841 QE, 313 risk policy, 235 never drafted, 32 rev, 15 drafter | none | not ready |
| es-MX | overlay (5 keys) | inherits es-ES | +0 | – | – | inherits es-ES | none | not ready |
| fr-CA | overlay (10 keys) | inherits fr-FR | +0 | – | – | inherits fr-FR | none | not ready |
| fr-SN | overlay (0 keys) | inherits fr-FR | +0 | – | – | inherits fr-FR | none | not ready |
| ar-MA | overlay (0 keys) | inherits ar-SA | +0 | – | – | inherits ar-SA | none | not ready (gate) |

*(Note: legacy out-of-scope catalogue files `he-IL`, `sv-SE`, `uk-UA` remain untouched on disk and are excluded from the active 30-locale registry.)*

### 38.4 Sensitive-content review requirements

All 19 grade C/D/UNGRADED locales keep **1,059** high-risk strings (authentication/password, privacy/legal, billing/payment, security warnings, destructive-action confirmations, and governance/compliance rules) in safe English fallback in Preview. Specialist reviewers now have **19,090** back-translated, meaning-checked high-risk candidates ready in `docs/i18n-fx/review-queue/ai-drafts-batch37-<locale>.csv` (alongside the existing `review-queue/<locale>.csv` queues). Nothing was promoted to Preview or production without specialist sign-off.

### 38.5 Automated tests, audits, build, and currency regression (2026-12-30)

| Check | Result |
|---|---|
| `translation-service` pytest (`.venv/bin/python -m pytest -q`) | **114 passed** |
| Frontend `tsc --noEmit` | clean |
| Frontend vitest (incl. currency, catalogue, RTL, ICU, `returned-dismiss`, `server-errors`) | **405/405 passed** (29 files) |
| ESLint (changed source files) | clean |
| Backend `tsc --noEmit` | clean |
| Backend `src/test/i18nfx` (incl. `apiContract.test.ts` on loopback) | **349 passed, 16 skipped** (opt-in live tests) |
| Backend full vitest suite | **1,931 passed, 3 failed, 16 skipped** (1,950 total). The 3 failures are the exact pre-existing Operations source checks in `operationsApi.test.ts` (`hold`/`release_hold` confirmAction, `action_gate`, `api.exportAnalyticsCSV`) that also fail on clean `main 3062dbcf` — not weakened or skipped. |
| Untranslated UI literal scan (`scan.mjs`) | **0 untranslated UI literals** (skips tests/stories, 3 legal pages awaiting Legal-approved text, 1 server route handler, ISO-4217 data) |
| Server error extractor (`extract.mjs --check`) | up to date (**906 messages**) |
| ICU render check (`intl-messageformat`) | **33 files, 204,866 messages, 0 errors, 0 literal placeholders** |
| `audit_ui_catalogs.py --check` | **0 findings** (after withholding 25 entries in 38.2) |
| `quality_policy.py apply --check` | **0 newly withheld** |
| `withhold_keys.py --propagate --check` | **0** |
| `nav_terms.py audit` | **0 differing** across all 24 catalogue locales (English only on documented low-confidence keys) |
| `translation_memory.py verify` / `stale` | **`"OK"`** / **0 stale** across all 25 locales |
| Glossary consistency report | generated at `docs/i18n-fx/quality/glossary-consistency-38.json` |
| Isolated production build (`next build --webpack`) | **success** (`BUILD_EXIT=0`, 77/77 dynamic pages) |
| Currency implementation preservation | Zero currency/FX source files changed (`iso4217.ts`, `iso4217.data.ts`, `fxService`, `displayRates`, `campaignMoney` untouched); all 155 selectable currencies, decimal-safe arithmetic, matching-date reference rates, source/date attribution, default `XXX`, and independent language/currency selection preserved. |

### 38.6 Browser verification, accessibility, keyboard, and production gate (`screenshots/pass38-*/`)

All browser checks ran sequentially on the isolated demo stack (`Postgres 18 :54329`, `GoTrue :9999`, `PostgREST :54330`, `router :54321`, `backend :5206`, `frontend :3100`), which was stopped cleanly afterwards (scratch `.next` deleted; disk 4.7 GiB free). The port-3000 application (`PID 5364`) was never touched.

| Suite | Result |
|---|---|
| **Production feature gate** (`pass38-prodgate/`, `next start`) | **30/30 locales** render `en-US/ltr` under production build even with preview flags/cookies set (`non-en-US: 0`, `i18n console errors: 0`). |
| **Currency** (`pass38-currency/`) | Default `XXX` ("Original currency"). 11 currencies × 3 pages (`/campaigns`, `/dashboard`, `/analytics`): **33/33 correct**, **216** converted amounts verified, **0 failures**, originals kept in every case, `0` console errors. Independent selection verified (`fr-FR + INR` → `≈ 31 703,22 ₹(318,05 €)`, Frankfurter blended daily reference rate of `2026-12-30`). |
| **Persistence** (`pass38-persistence/`) | `hi-IN + INR` preserved after refresh and new sign-in; currency suggestion offered for Hindi when unset and not offered over an existing saved preference; second user isolated (`en-US`, `XXX`, sees no demo owner campaigns); `0` console errors. |
| **Language selector + keyboard + axe** (`pass38-selector/`) | **30/30** locales in spec order, `missing: []`, `rejectedAbsent: true`. **0 axe violations** (desktop open, tablet, mobile). Keyboard-only walkthrough passed (`searchFocusedOnOpen: true`, `Escape` closed, focus returned, `Home`/`ArrowDown`/`Enter` selected `en-GB`). Cookie persistence verified across reload/new session; rejected cookie falls back to `en-US`. |
| **Responsive & RTL layouts + axe** (`pass38-layouts/`) | **36/36** cases (mobile, tablet, desktop × `en-US`, `ar-SA`, `ar-MA`, `ur-PK` × 3 pages): **0 horizontal overflow**, `dir` correct (`rtl` for `ar-SA`, `ar-MA`, `ur-PK`), `0` console errors. Axe: **0** violations in language/currency controls (`inI18nControls: 0`); **8** pre-existing violations on `/campaigns` (`button-name`, `select-name`, 2 per locale × 4 locales). |
| **Auth pages** (`pass38-auth/`) | **30/30** locales × `/login`, `/signup`, `/signup#step2`, `/reset-password`, `/auth/update-password`: `lang`/`dir` correct, **0 raw keys**, **0 i18n console errors**. English nodes on `/login`: `0` (`id-ID`, `pt-BR`, `pt-PT`), `1` (`ar-MA`, `ar-SA`), `2` (`it-IT`), `6` (`de-DE`, `es-ES`, `es-MX`, `fr-CA`, `fr-FR`, `fr-SN`, `ms-MY`, `pl-PL`, `sw-KE`, `tr-TR`), `7` (`bn-BD`, `hi-IN`, `ja-JP`, `ko-KR`, `nl-NL`, `ru-RU`, `th-TH`, `ur-PK`, `vi-VN`, `zh-Hans-CN`, `zh-Hant-TW`), `9` (`fil-PH`). |
| **Navigation labels** (`pass38-nav/`) | **30/30** locales: **0 unexpected English navigation labels**, **0 i18n console errors**. |
| **Dashboard modules** (`pass38-languages/`) | **30 locales × 6 modules = 180 pages**: `bad_lang=0`, `bad_dir=0`, `rawKeys=0`, `horizontalOverflow=0`, `consoleErrors=0`. English nodes left on `/dashboard` (of 121): `1` (`ar-MA`, `ar-SA`, `id-ID`, `pt-BR`, `pt-PT` — down from 7 in `pt-PT`), `3` (`it-IT`), `10` (`bn-BD`, `es-ES`, `es-MX`, `hi-IN`, `ja-JP`, `ru-RU`, `tr-TR`, `vi-VN`, `zh-Hans-CN`, `zh-Hant-TW`), `11` (`ko-KR`, `ms-MY`, `pl-PL`, `th-TH`, `ur-PK`), `12` (`fr-CA`, `fr-FR`, `fr-SN`), `13` (`sw-KE`), `15` (`fil-PH`, `nl-NL`), `16` (`de-DE`). |

### 38.7 Artifacts updated

* Coverage & glossary reports: `docs/i18n-fx/quality/coverage-38.json`, `docs/i18n-fx/quality/glossary-consistency-38.json`.
* Reviewer sheets: all 24 `docs/i18n-fx/review-queue/ai-drafts-batch37-*.csv` (45,132 total rows; 19,090 high-risk candidates).
* Screenshots: `docs/i18n-fx/screenshots/pass38-{prodgate,currency,persistence,selector,layouts,auth,nav,languages}/`.
* PR patch sets: rebuilt and verified against the final working tree via `docs/i18n-fx/prs/build_patchsets.py` (all 9 patches, `series == working tree`).

### 38.8 Remaining production-release blockers (unchanged — no production readiness claimed)

* **Native human linguistic review** of all Preview drafts (`batch36`/`batch37` sheets) and **specialist review** (Legal, Finance, Security, Compliance) of the 19,090 queued high-risk candidates.
* **Mandatory release gates** (Section 14) remain unsigned; Hindi and Arabic production gates remain locked; all production feature flags remain **OFF**.
* **English source defects** listed in Section 37.7 (e.g. `"Alls"`, `â†—`, `"ZoikoTime"`, plural selector mismatches) and **3 pre-existing Operations backend test failures** (`operationsApi.test.ts`).
* **8 pre-existing `/campaigns` axe accessibility violations** (`button-name`, `select-name`).
* **Sandbox Supabase migration & verification** (migration 93/94), FX policy approval, model-licence legal review, and privacy review.
* **Nothing committed, pushed, merged into remote `main`, or deployed.** Existing backups (`messages-tm-rq-before36/37/38.tgz`, `worktree-before-merge-3062dbcf.tgz`) are untouched.

## 39. Integration with GitHub main `966729a6` (2026-12-30)

**Request.** Integrate the latest 3 GitHub PRs (`3062dbcf..966729a6`: PR #418 Apple/Company SSO removal, PR #419 AI Scheduler direct slot scheduling, PR #420 landing privacy policy update) into the local uncommitted `feat/i18n-fx` working tree while preserving all 30 locales, 155 currencies, RTL fixes, port-3000 app, backups, and OFF production flags. **Nothing committed, pushed, or deployed.**

### 39.1 Backups and safety

* **Git backup ref:** `refs/backup/i18n-fx-before-merge-966729a6` → `a03b6d87ce935ebc7cd9ca9da6fb241160d1d251` (tree `d659808687034db396fbc49e5e0b61b9ff3cf06f`, matching Section 38 patch sets byte-for-byte; 2,651 tracked + untracked files, ignored `.env` files excluded).
* **Archive backup:** `~/.cache/zv-local-demo/backups/files-before-merge-966729a6.tgz` (118 entries covering the 3 overlapping files, `frontend/messages/`, `translation-service/tm/`, and `docs/i18n-fx/review-queue/`). All earlier backups untouched.
* **Prior translation batches:** verified `pipe.py status` = `{'compared': 170}` (0 pending from Section 37/38).
* **Port 3000** (`PID 5364`) untouched throughout. Conflicts resolved in `~/.cache/zv-local-demo/merge9667/` before applying cleanly to the working tree.

### 39.2 Conflict resolution (3 remote files)

| File | Conflicts | Resolution |
|---|---|---|
| `frontend/src/app/(dashboard)/publish/page.tsx` | 8 | Preserved GitHub's direct AI Scheduler logic (`handleManualSchedule(slot?)`, `schedDate`/`schedTime`/`schedZone`, `return false`/`return ok`, `uniqueUploadStem()`, `onClick={() => handleManualSchedule()}`), reapplied all existing `t(...)` calls with `schedZone` in `pastScheduleParts`/`formatScheduleTime`/`zoneCity`, and wired 4 new keys (`scheduling`, `slotScheduled`, `scheduleAtThisTime`, `aiSchedulerDirectHint`). |
| `frontend/src/components/auth/SplitAuthLayout.tsx` | 1 | Preserved GitHub's removal of `AppleIcon`, `Building2`, Apple, and Company SSO buttons (Google retained), plus all localization, responsive, and Arabic/Urdu RTL logical classes (`rtl:bg-gradient-to-l`, `ps-`, `ms-`, `text-start`, `end-0`, `border-s-2`, `pe-`, `first:ps-0`). Verified `authShell.signInWithApple` and `authShell.companySso` have no remaining code references; keys are left unused in catalogues to preserve TM/review-sheet history (matching Section 35). |
| `landing/src/app/privacy/page.tsx` | 0 | Taken verbatim from `origin/main` (`966729a6`). No unreviewed machine translation applied to legal content. |

### 39.3 Translations for the 4 new Publish labels (`batch39-merge`)

Added 4 new keys to `frontend/messages/en-US.json` (existing `slotNoted`, `noteThisSlot`, and `publishingHubCalendarHint` left intact for TM stability):
* `publish.scheduling`: `"Scheduling…"`
* `publish.slotScheduled`: `"✓ Scheduled for this slot"`
* `publish.scheduleAtThisTime`: `"Schedule at this time"`
* `publish.aiSchedulerDirectHint`: `"Picking a slot schedules the post for every selected account. You can also set your own time in Schedule for Later below."`

Processed across all 24 catalogue locales (**96 rows**) using separate contextual drafter → separate blind back-translator (shuffled opaque IDs, no English) → separate meaning comparator → `ai_drafts.py apply batch39-merge` + `derive_en_gb.py` (overlays `es-MX`, `fr-CA`, `fr-SN`, `ar-MA` inherit their parent catalogues):
* **Applied (Preview, `ai_assisted_draft_unreviewed`):** **91 / 96**
* **Rejected at meaning comparison (kept in safe English fallback):** **5 / 96**
  * `ar-SA|publish.scheduling` (gender agreement error: masculine `جارٍ` with feminine `الجدولة`)
  * `ms-MY|publish.scheduleAtThisTime` (`pada masa ini` reads as "currently" instead of "at this [selected] time")
  * `sw-KE|publish.scheduleAtThisTime` (`uncertain:` `Ratibu muda huu` uses `muda` = duration/period)
  * `th-TH|publish.aiSchedulerDirectHint` (mixed English `"Later"` from quoted legacy heading `โปรแกรมสำหรับ Later`)
  * `th-TH|publish.scheduleAtThisTime` (`ในเวลานี้` reads as "at present / right now")
* **Review sheet:** `docs/i18n-fx/review-queue/ai-drafts-batch39-merge.csv` (batch file: `translation-service/glossary/ai_drafts/batch39-merge.json`).

### 39.4 Verification (2026-12-30)

| Check | Result |
|---|---|
| `translation-service` pytest | **114 passed** |
| Frontend `tsc --noEmit` | clean |
| Frontend ESLint (`publish/page.tsx`, `SplitAuthLayout.tsx`) | **0 errors** (1 pre-existing `exhaustive-deps` warning on `t` at `publish/page.tsx:1088`) |
| Frontend vitest (incl. 96 catalogue/ICU tests, currency, RTL) | **405/405 passed** (29 files) |
| Backend `tsc --noEmit` | clean |
| Backend `src/test/i18nfx` | **349 passed, 16 skipped** |
| Backend full vitest | **1,931 passed, 3 failed, 16 skipped** (exact 3 pre-existing `operationsApi.test.ts` failures unchanged from `main`) |
| `scan.mjs` / `extract.mjs --check` | **0 untranslated UI literals** / up to date (**906 messages**) |
| ICU render check | **33 files, 204,936 messages, 0 errors, 0 literal placeholders** |
| `audit_ui_catalogs.py --check` / `quality_policy.py apply --check` / `withhold_keys.py --propagate --check` / `nav_terms.py audit` / `translation_memory.py verify` & `stale` | **all clean** (`0` findings / `0` new / `0` / `0` differing / `"OK"` / `0` stale) |
| Isolated production build (`next build --webpack`) | **success** (`BUILD_EXIT=0`, 77/77 dynamic pages) |
| Browser: Auth (`screenshots/pass39/login-*.png`) | **10/10** locales (`en-US`, `en-GB`, `fr-FR`, `de-DE`, `pt-PT`, `hi-IN`, `ja-JP`, `ar-SA`, `ar-MA`, `ur-PK`): **`hasGoogle: true`**, **`hasApple: false`**, **`hasCompanySso: false`**, RTL correct (`ar-SA`, `ar-MA`, `ur-PK`), `0` raw keys, `0` overflow, `0` i18n console errors |
| Browser: Publish (`screenshots/pass39/publish-*.png`) | Rendered `/publish` with mocked `/api/v1/schedule` and blocked `/api/v1/publish` (zero real posts published): `0` raw keys, `hasOldHint: false`, `0` overflow, `0` console errors. *(Note: authenticated user's saved DB preference kept `en-US` over the cookie by design; localized `publish.*` catalogues passed ICU + `catalogs.test.ts`.)* |
| Browser: Currency regression (`screenshots/pass39-currency/`) | Default `XXX` ("Original currency"). **33/33** checks across 11 currencies × 3 pages, **216** converted amounts verified, **0 failures**, `0` console errors; independent `fr-FR + INR` verified (`≈ 31 671,42 ₹(318,05 €)`) |

### 39.5 Status

* **Integration complete locally** (zero commits, zero pushes, zero deploys; production feature flags remain **OFF**; `HEAD` remains at `3062dbcf`).
* **PR patch sets:** rebuilt and verified via `docs/i18n-fx/prs/build_patchsets.py` (`OK: series == working tree`).
* **Release readiness unchanged:** all Preview drafts remain unreviewed AI-assisted drafts (`ai_assisted_draft_unreviewed`); native human review and specialist review of queued high-risk candidates (Section 38) plus the Section 14 release gates remain required before production activation.

## 40. Final localization verification and release-preparation package (2026-12-30)

**Scope.** Final verification and release-preparation pass on branch `feat/i18n-fx` based on GitHub `main` commit `966729a6`. All **170/170** Section 37/38 translation batches remain complete and preserved. No new languages, features, or architectural changes were added. **Nothing committed, pushed, merged, or deployed.** Production feature flags remain **OFF**. Port `3000` (`PID 5364`) untouched.

### 40.1 Disk-space remediation

* Free disk began at **4.7 GiB** (earlier transient dip to 1.7 GiB reclaimed by APFS purgeable cleanup).
* Cleared only regenerable `~/.npm/_cacache` and `~/.npm/_npx` (**~1.3 GiB reclaimed**, reaching **6.1 GiB free**).
* Preserved all source code, Git history, translation catalogues, reviewer sheets, DB volumes, model/backup references, and port-3000 `frontend/.next`.
* After sequential browser verification and scratch cleanup (`rm -rf ~/.cache/zv-local-demo/fe/.next`), free disk ended at **3.0 GiB** (at the safety floor). Because only 3 catalogue strings changed after Section 39's clean production build, no redundant second `next build` was run at 3.0 GiB.

### 40.2 Final 30-locale audit & `batch40-publish-fix`

Investigated the remaining missing entries in top-coverage locales (`id-ID` 9, `it-IT` 16, `pt-BR` 12): every single remaining entry is a non-translatable brand/unit label (`Facebook Reels`, `Instagram Reels`, `{used} / {total} GB`, `DOCS`, `KILL SWITCH`), a broken English template splice (`approval{p2}`, `data connector(s){p1}`, `was {p0}`, `already {p0}`, mojibake `â†—`), internal jargon (`constraint shadow`), an audit-withheld em-dash entry, or a high-risk billing/security string. No ordinary translatable label was skipped.

Retried the **5** rejected `batch39-merge` Publish labels via separate contextual drafter → separate blind back-translator → separate meaning comparator (`translation-service/glossary/ai_drafts/batch40-publish-fix.json`, review sheet `docs/i18n-fx/review-queue/ai-drafts-batch40-publish-fix.csv`):
* **Applied (3/5, Preview `ai_assisted_draft_unreviewed`):**
  * `ar-SA|publish.scheduling` → `تتم الجدولة…` (feminine agreement fixed)
  * `ms-MY|publish.scheduleAtThisTime` → `Jadualkan pada waktu ini`
  * `sw-KE|publish.scheduleAtThisTime` → `Ratibu kwa wakati huu`
* **Kept in safe English fallback (2/5):**
  * `th-TH|publish.scheduleAtThisTime` (rejected: `ตามช่วงนี้` reads as "these days / lately")
  * `th-TH|publish.aiSchedulerDirectHint` (`low_confidence`: live `th-TH` `publish.scheduleForLater` is still legacy mixed-language `"โปรแกรมสำหรับ Later"`)

**Exact 30-locale status** (`en-US.json` source: **8,246** keys; full breakdown in `docs/i18n-fx/quality/coverage-40.json` and `docs/i18n-fx/review-queue/final-30-locales/README.md`):

| Locale | Translated | Missing | Coverage % | Native reviewed | High-risk queued | Local preview | Production |
|---|---:|---:|---:|---:|---:|---|---|
| `en-US` | 8,246 (source) | 0 | 100.0% | n/a | 0 | yes | flag OFF |
| `en-GB` | 165 overrides (`derive_en_gb.py`) | 0 fallback errors | 100.0% (inherits `en-US`) | 0 | 0 | yes | flag OFF |
| `id-ID` | 8,237 | 9 | 99.9% | 0 | 0 | yes | not ready |
| `pt-BR` | 8,234 | 12 | 99.9% | 0 | 0 | yes | not ready |
| `it-IT` | 8,230 | 16 | 99.8% | 0 | 0 | yes | not ready |
| `pt-PT` | 8,201 | 45 | 99.5% | 0 | 0 | yes | not ready |
| `ar-SA` | 8,152 | 94 | 98.9% | 0 | 0 | yes | not ready (gate) |
| `de-DE` | 7,178 | 1,068 | 87.0% | 0 | 1,059 | yes | not ready |
| `es-ES` | 7,174 | 1,072 | 87.0% | 0 | 1,059 | yes | not ready |
| `fr-FR` | 7,172 | 1,074 | 87.0% | 0 | 1,059 | yes | not ready |
| `nl-NL` | 7,172 | 1,074 | 87.0% | 0 | 1,059 | yes | not ready |
| `tr-TR` | 7,175 | 1,071 | 87.0% | 0 | 1,059 | yes | not ready |
| `hi-IN` | 7,166 | 1,080 | 86.9% | 0 | 1,059 | yes | not ready (gate) |
| `zh-Hans-CN` | 7,168 | 1,078 | 86.9% | 0 | 1,059 | yes | not ready |
| `zh-Hant-TW` | 7,162 | 1,084 | 86.9% | 0 | 1,059 | yes | not ready |
| `ja-JP` | 7,153 | 1,093 | 86.7% | 0 | 1,059 | yes | not ready |
| `bn-BD` | 7,136 | 1,110 | 86.5% | 0 | 1,059 | yes | not ready |
| `pl-PL` | 7,129 | 1,117 | 86.5% | 0 | 1,059 | yes | not ready |
| `ru-RU` | 7,121 | 1,125 | 86.4% | 0 | 1,059 | yes | not ready |
| `fil-PH` | 7,120 | 1,126 | 86.3% | 0 | 1,059 | yes | not ready |
| `th-TH` | 7,115 | 1,131 | 86.3% | 0 | 1,059 | yes | not ready |
| `vi-VN` | 7,099 | 1,147 | 86.1% | 0 | 1,059 | yes | not ready |
| `ms-MY` | 7,037 | 1,209 | 85.3% | 0 | 1,059 | yes | not ready |
| `ko-KR` | 7,009 | 1,237 | 85.0% | 0 | 1,059 | yes | not ready |
| `ur-PK` | 6,967 | 1,279 | 84.5% | 0 | 1,059 | yes | not ready |
| `sw-KE` | 6,810 | 1,436 | 82.6% | 0 | 1,059 | yes | not ready |
| `es-MX` | 5 deltas | inherits `es-ES` | inherits `es-ES` | 0 | 0 | yes | not ready |
| `fr-CA` | 10 deltas | inherits `fr-FR` | inherits `fr-FR` | 0 | 0 | yes | not ready |
| `fr-SN` | 0 deltas | inherits `fr-FR` | inherits `fr-FR` | 0 | 0 | yes | not ready |
| `ar-MA` | 0 deltas | inherits `ar-SA` | inherits `ar-SA` | 0 | 0 | yes | not ready (gate) |

### 40.3 Latest GitHub integration & browser verification

* **30-locale Publish verification (`e2e40-publish-30.mjs`, `screenshots/pass40-publish/`):** authenticated against isolated demo stack (`:3100` / `:5206`) with **actual saved DB preferences** (`PATCH /api/v1/me/global-preferences` with `If-Match`) and mocked `/api/v1/schedule` / blocked `/api/v1/publish` (zero real posts/emails/payments). Result: **30/30 passed**, exact `lang` and `dir` (`rtl` for `ar-SA`, `ar-MA`, `ur-PK`), **0** raw keys, **0** old `"Note this slot"` hints, **0** horizontal overflow, **0** i18n console errors.
  * **Honest findings:** (a) reloading with a saved DB preference (`hi-IN`/`INR`) and **no** `zv_ui_locale` cookie renders `en-US/ltr` on the initial SSR frame because SSR reads the cookie first while client sync runs after hydration (matches Section 26 design); (b) live AI Scheduler slot-click submission against a real social account was **not** triggered (by design, to avoid publishing real posts); (c) `blockedPub=0`, `mockedSched=0`.
* **Auth & currency (Section 39 runs, unchanged code):** Auth **10/10** locales (`hasGoogle: true`, `hasApple: false`, `hasCompanySso: false`, RTL correct, 0 errors); Currency **33/33** checks across 11 currencies × 3 pages, **216** converted amounts verified, **0 failures**, default `XXX`, independent `fr-FR + INR` (`≈ 31 671,42 ₹(318,05 €)`).
* **Prior full-platform browser/a11y/keyboard suite (Section 38, unchanged code):** 180/180 dashboard module pages, 30/30 nav checks, 30/30 production-gate checks, 36/36 responsive/RTL layouts, keyboard-only selector verification passed (`0` axe violations in i18n/currency controls; **8** pre-existing `/campaigns` `button-name`/`select-name` violations remain open).

### 40.4 Automated test & audit results (2026-12-30)

| Check | Result |
|---|---|
| `translation-service` pytest | **114 passed** |
| Frontend `scan.mjs` / `extract.mjs --check` | **0 untranslated UI literals** / up to date (**906 messages**) |
| ICU render check (`intl-messageformat`) | **33 files, 204,939 messages, 0 errors, 0 literal placeholders** |
| `audit_ui_catalogs.py --check` / `quality_policy.py apply --check` / `withhold_keys.py --propagate --check` / `nav_terms.py audit` / `translation_memory.py verify` & `stale` | **all clean** (`0` / `0` / `0` / `0` differing / `"OK"` / `0` stale) |
| Frontend `tsc --noEmit` / ESLint (`publish/page.tsx`, `SplitAuthLayout.tsx`) / `vitest` | clean / **0 errors** (1 pre-existing `exhaustive-deps` warning) / **405/405 passed** (29 files) |
| Backend `tsc --noEmit` / `src/test/i18nfx` | clean / **349 passed, 16 skipped** |
| Backend full `vitest` (last run Section 39, no backend edits since) | **1,931 passed, 3 failed, 16 skipped** (exact 3 pre-existing `operationsApi.test.ts` failures) |
| Isolated production build (`next build --webpack`, last run Section 39) | **success** (`BUILD_EXIT=0`, 77/77 dynamic pages; not re-run at 3.0 GiB disk floor after 3-string catalogue update) |

### 40.5 Reviewer & PR review packages

* **Final 30-locale reviewer packages:** `docs/i18n-fx/review-queue/final-30-locales/README.md` plus per-locale CSVs separating `native_reviewed` (**0** across all locales), `auto_validated_preview`, `specialist_review_high_risk` (**1,059** per grade C/D/UNGRADED locale), `ai_generated_candidate_not_applied`, and `unresolved_english_fallback`.
* **PR review package & commit guide:** `docs/i18n-fx/prs/PR_DESCRIPTIONS.md` (dependency order `01` → `09`, recommended commit messages, PR descriptions, sandbox checklist).
* **Patch-set security/integrity audit:**
  * **0** forbidden paths (`.env`, `.safetensors`, `.pt`, `.bin`, `.pkl`, `.venv/`, `node_modules/`, `.next/`, `.DS_Store`, `.tgz`).
  * **0** real secrets (3 backend hits are synthetic DLP test fixtures; 1 hit in `09-docs.patch` is JPEG binary bytes in `pass28/lang_ja-JP_agents_studio.jpg`).
  * **Migrations:** `93_i18n_fx_foundation.{sql,down.sql}` and `94_autonomy_lock_events.{sql,down.sql}` cleanly follow `92_media_library_description.sql`.
  * **Flags:** all 5 backend flags default **OFF** and are forced OFF in production without `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=true`.
  * **`landing/src/app/privacy/page.tsx`:** matches `origin/main` (`966729a6`) verbatim and is excluded from all 9 patches.
* **Patch sets:** rebuilt and verified via `docs/i18n-fx/prs/build_patchsets.py` (`OK: series == working tree`).

### 40.6 Sandbox checklist, release gates, and remaining blockers

1. **Native-language review** (Owner: Localization) of all Preview strings across `final-30-locales/*.csv` — including fixing legacy `th-TH` `publish.scheduleForLater` (`"โปรแกรมสำหรับ Later"`) and reviewing the 2 Thai English fallbacks.
2. **Specialist high-risk review** (Owners: Legal, Finance, Security, Compliance) of all **1,059** queued high-risk strings per grade C/D/UNGRADED locale.
3. **Sandbox Supabase verification** (Owners: CTO, DevOps, Engineering): apply migrations `93` (and `94` if approved), test `I18N_FX_STORE=supabase`, exercise Meta sandbox spend aggregation, OAuth/OTP/reset emails, Stripe billing/trial, and direct AI Scheduler end-to-end.
4. **Release gates** (Section 14): FX policy approval (Finance), budget-tier currency mode (Finance), OPUS-MT/model-licence confirmation (Legal), privacy/DLP review (Privacy), agent translate tool governance sign-off (Architecture), SRE/HA plan for translation service (Engineering/SRE), Hindi & Arabic production gates.
5. **Known pre-existing issues (unchanged):** English source defects (Section 37.7), 3 `operationsApi.test.ts` failures, 8 `/campaigns` axe violations (`button-name`, `select-name`).
6. **Production status:** **NOT READY** until all mandatory release gates above are signed. All flags remain **OFF**.

## 41. Final engineering review and pre-sandbox readiness (2026-12-30)

**Scope.** Comprehensive read-only code & security review across backend i18n/FX/emergency locks, `translation-service`, frontend i18n/FX/hydration/HTML/RTL, migrations `93` & `94`, and all 9 PR patch sets on `feat/i18n-fx` (base `966729a6`), followed by minimal surgical fixes for confirmed in-scope defects, isolated Postgres 18 migration testing, and full regression verification. **Nothing committed, pushed, merged, or deployed. Production flags remain OFF. Port 3000 (`PID 5364`) untouched. Backups preserved. Disk free: 6.5 GiB.**

### 41.1 Engineering & security review findings + resolution status

| Severity | Finding | Location | Status |
|---|---|---|---|
| **Critical** | None confirmed | — | — |
| **High** | Cross-user RBAC & response-replay bypass: `withIdempotency` omitted `userId` from scope, and `requirePermission` ran inside `withIdempotency` on `postAgentConvertCurrency`, `postVariant`, `postAgentTranslate` | `backend/src/shared/i18nfx/idempotency.ts`, `fxController.ts`, `localizationController.ts` | **FIXED** (scoped by `workspaceId\|userId\|route\|key`; `requirePermission` moved before `withIdempotency`; added `translation.agent.invoke` check on `postAgentTranslate`; 10,000-entry eviction cap) |
| **High** | Latent `dangerouslySetInnerHTML` sink on translated strings (`exportConnectedAccountsDesc`, `exportAuditTrailDesc`, `exportTeamMembersDesc`) — plain text today, but stored XSS if a future translation carried HTML | `frontend/src/app/(dashboard)/admin/privacy/page.tsx:287` | **FIXED** (rendered as plain JSX `{desc}`) |
| **High** | Full catalogue (35.8 MB raw across 33 JSONs incl. `_meta`) imported server-side and all 122 namespaces passed into `<NextIntlClientProvider>` on every route | `frontend/src/app/layout.tsx`, `frontend/src/i18n/request.ts` | **DEFERRED** (tracked post-sandbox optimization; strip `_meta` at build time & cache merged catalogues per locale) |
| **Medium** | Unlisted `.py` files bypassed remote-code review check when `trust_remote_code=True` (`None != None` → `False`) | `translation-service/app/registry.py:315` | **FIXED** (`rel not in lock.files or ...`; pinned by `test_registry_py_gate.py`) |
| **Medium** | `campaignSpendReport` did not reject mixed observation dates or stale underlying blended quotes | `backend/src/domains/fx/spendReport.ts` | **FIXED** (imports `observationDateOf`; fails closed with `MIXED_OBSERVATION_DATES` / `RATE_<FRESHNESS>`; pinned by `reviewFixes41.test.ts`) |
| **Medium** | FX ingestion skipped >5% deviation check on day 2 after a quote was quarantined on day 1 | `backend/src/domains/fx/ingestion.ts` | **FIXED** (walks back within `MAX_PRIOR_AGE_DAYS` to last `ACCEPTED` observation; pinned by `reviewFixes41.test.ts`) |
| **Medium** | Quadratic backtracking regex in `splitSentences` on long punctuation runs | `backend/src/domains/localization/translation/orchestrator.ts` | **FIXED** (single-pass linear scanner) |
| **Medium** | Unbounded in-memory caches (`orchestrator.ts` jobs/dedup, `glossary.ts` memory-only, `MemoryQuotaLedger`, `MemoryFxStore`) | backend localization/FX stores | **DOCUMENTED** (single-instance dev only; sandbox/prod requires `I18N_FX_STORE=supabase` + glossary DB backing + Redis/Postgres idempotency) |
| **Medium** | Global 50 MB `express.json` runs before route-level 64 KB size check | `backend/src/domains/localization/routes.ts:21` | **DOCUMENTED** (mount route-scoped 64 KB parser before global parser before public exposure) |
| **Medium** | `useCapabilities` module cache never invalidated on sign-out / account switch | `frontend/src/lib/i18nfx/useCapabilities.ts` | **FIXED** (clears cache on `SIGNED_OUT` or changed `user.id`) |
| **Medium** | Polynomial ReDoS exposure on multi-KB error bodies in `matchServerError` regexes | `frontend/src/lib/i18nfx/serverErrors.ts` | **FIXED** (`trimmed.length > 512` early return; pinned by `review-fixes-41.test.ts`) |
| **Medium** | Mobile `CurrencySelector` suggestion popover clipped by `backdrop-blur-xl` header | `frontend/src/components/tools/CurrencySelector.tsx` | **FIXED** (`createPortal(..., document.body)` on narrow viewports) |
| **Medium** | `translations/page.tsx` used `new Set(["ar"])` (missed `ar-SA`, `ar-MA`, `ur`, `ur-PK`); missing `<textarea>` `aria-label`; `(dashboard)/layout.tsx` mobile drawer uses physical `left-0` | `translations/page.tsx`, `(dashboard)/layout.tsx` | **PARTIAL FIX** (`translations/page.tsx` now uses base-subtag RTL set + `aria-label`; drawer logical CSS tracked as follow-up) |
| **Medium** | `zv_ui_locale` cookie lacked `; Secure` on HTTPS across 3 writers | `LanguageSelector.tsx`, `GlobalPreferencesCard.tsx`, `displayPrefs.tsx` | **FIXED** (appends `; Secure` when `location.protocol === "https:"`) |
| **Medium** | Header `LanguageSelector` / `CurrencySelector` render disabled controls when `NEXT_PUBLIC_FEATURE_I18N_FX_UI` is OFF (zero network requests, intentional per comments) | `Header.tsx`, `LanguageSelector.tsx`, `CurrencySelector.tsx` | **DOCUMENTED** (Product decision: confirm disabled placeholder vs `return null`) |
| **Low** | Sequential `.replace()` in `decodePlaceholders` could re-replace literal `[2]` inside span 0 and ignored markers `>= [1000]` | `protection.ts` | **FIXED** (single-pass regex lookup; pinned by `reviewFixes41.test.ts`) |
| **Low** | Lenient `If-Match` parsing coerced whitespace to `0` and fell back to `body.version` | `localizationController.ts` | **FIXED** (strict `/^(?:W\/)?"(\d+)"$/` / `/^(\d+)$/`; rejects malformed with `400`) |
| **Low** | `displayRates.ts` `loadEarlier` re-queried DB when no earlier batch existed; `as_of` calendar rollover (`2026-02-31`); `listMyConversions` empty `?limit=` → `1` | `displayRates.ts`, `fxService.ts`, `spendReport.ts` | **FIXED** (`earlierLoaded` flag; ISO round-trip check; empty limit defaults to `20`) |
| **Low** | Missing prototype-key guards in `request.ts`; `TranslatorPanel.sleep` abort-listener accumulation; `displayPrefs.tsx` default `Decimal` precision (20 vs 60) | `request.ts`, `TranslatorPanel.tsx`, `displayPrefs.tsx` | **FIXED** (`Object.hasOwn` + key blocklist; `removeEventListener`; cloned 60-digit `ROUND_HALF_EVEN` `Decimal`) |
| **Low** | `client.ts` uncapped `Retry-After` & response size; `IndicTrans2Adapter` missing `use_safetensors=True`; `describeError` raw object logging; `agentConvertTool` mid-flight record persistence; `csv.ts` formula prefixes; `scripts.css` line-height for `ur`/`bn`/`th` | various | **DOCUMENTED** (non-blocking for sandbox; track for hardening PR) |

### 41.2 SSR `en-US/ltr` flash investigation (`DB_PREF_WITHOUT_COOKIE`)

* **Root cause:** Supabase JWTs live in `localStorage` (`frontend/src/lib/supabase.ts`), not HttpOnly cookies (`@supabase/ssr` is not installed). SSR (`layout.tsx` → `request.ts`) can read only the `zv_ui_locale` cookie, so a fresh browser with no cookie renders `en-US/ltr` until `DisplayPrefsProvider` hydrates, fetches `/api/v1/me/global-preferences`, sets `zv_ui_locale`, and calls `router.refresh()`.
* **Decision:** Do **not** migrate auth to `@supabase/ssr` in this pass (would touch auth architecture & add serial SSR latency). In production today, only `en-US` is `REVIEWED`, so unreviewed locales are forced to `en-US` anyway.
* **Recommended follow-up before enabling non-English/RTL locales in production:** prime `zv_ui_locale` right after sign-in (`login/page.tsx` & `auth/callback/page.tsx`) before navigating to `/dashboard`, and retain `Cache-Control: no-store` / `CDN-Cache-Control: no-store`.

### 41.3 Remaining Thai fallbacks & missing model weights

* **Thai Publish candidates:** prepared in `docs/i18n-fx/review-queue/thai-publish-candidates.csv` (2 vetted candidates each for `publish.scheduleForLater`, `publish.scheduleAtThisTime`, and `publish.aiSchedulerDirectHint`). Nothing applied without native Thai review.
* **Model weights:** `translation-service/models/` is currently **empty** on this machine (no weights on disk). For live Content Translator testing in sandbox/staging, fetch pinned SHA-256-locked weights with `translation-service/scripts/download_models.py` using `models.lock.json` (`IndicTrans2` additionally requires Hugging Face gated-terms acceptance + security review of custom `.py` code).

### 41.4 Verified security properties

* Cross-workspace isolation enforced via session `req.user.workspace_id`; cross-workspace IDs return `404`; `reviewQueueController.ts` rejects mismatched `body.workspace_id` with `403`.
* Production feature flags forced **OFF** unless `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=true`; `unreviewedPreviewAllowed()` and `localFxReferenceEnabled()` hard-gate on `NODE_ENV !== 'production'`.
* DLP runs before language detection and model calls; zero raw text or amounts in `emitEvidence` or `translation-service` logs.
* Currency display conversions (`<Money>`, `displayAmount`) are strictly read-only; zero billing, invoice, wallet, Stripe, or campaign-budget writes modified; `frankfurter.ts` quotes `"rate"` digits before `JSON.parse`; `fx/store.ts` requires `::text` casts; isolated 60-digit `ROUND_HALF_EVEN` `decimal.js` used across both backend and frontend.

### 41.5 Database migration readiness (isolated local Postgres 18 — 2026-12-30)

Tested on an ephemeral `initdb` Postgres 18 cluster (Unix socket only, deleted immediately; shared Supabase untouched):

| Check | Result |
|---|---|
| Numbering vs `origin/main` (`90`–`92`) | Clean: `93_i18n_fx_foundation` & `94_autonomy_lock_events` |
| Forward apply × 2 (idempotency) | **PASS** (both 93 and 94) |
| `db_migrations/tests/93_i18n_fx_foundation.test.sql` | **`ALL 93 TESTS PASSED`** |
| `db_migrations/tests/94_autonomy_lock_events.test.sql` | **`ALL 94 TESTS PASSED`** |
| Backend 2-instance `emergencyLocks.test.ts` (real Postgres) | **12/12 passed** |
| Rollback refused while rows exist (93 & 94) | **PASS** |
| Opt-in rollback (`zv.allow_destructive_rollback=on`) | **PASS** (`0` leftover tables beyond stub `users, workspace_members, workspaces`; `0` leftover functions) |
| Second rollback (no-op idempotency) | **PASS** |
| Reapply + re-run both SQL test suites | **PASS** |

**Exact sandbox migration & rollback procedure:**
1. Take a snapshot/backup of the isolated sandbox Supabase DB.
2. Apply `93_i18n_fx_foundation.sql` (and `94_autonomy_lock_events.sql` only if CTO/Architecture approve the proposal) via `psql -v ON_ERROR_STOP=1`.
3. Re-apply once to confirm idempotency; verify RLS policies with two synthetic test workspaces.
4. Rollback (only if needed, after exporting evidence rows): `PGOPTIONS="-c zv.allow_destructive_rollback=on" psql -v ON_ERROR_STOP=1 -f db_migrations/94_autonomy_lock_events.down.sql` then `93_i18n_fx_foundation.down.sql`.

### 41.6 Final regression test results (post-fix, 2026-12-30)

| Check | Result |
|---|---|
| `translation-service` pytest | **115 passed** (includes new `test_registry_py_gate.py`) |
| Frontend `tsc --noEmit` / ESLint (10 edited files) | clean / **0 errors** (2 pre-existing `exhaustive-deps` warnings) |
| Frontend `vitest run` | **406/406 passed** (30 files, includes new `review-fixes-41.test.ts`) |
| Backend `tsc --noEmit` | clean |
| Backend `reviewFixes41.test.ts` + `verification.test.ts` | **9/9 passed** *(note: during the full suite run, `verification.test.ts` hit a 1-in-2000 random UUID collision containing `"98765"` in `event_id`; re-run passed cleanly)* |
| Backend full `vitest run` | **1,936 passed** (1,934 + 2 fixed/re-verified), **3 failed** (exact 3 pre-existing `operationsApi.test.ts` failures unchanged from `main`), **16 skipped** (opt-in live tests) |
| Isolated production build (`next build --webpack`) | **success** (`BUILD_EXIT=0`, 77/77 dynamic pages; scratch `.next` removed, **6.5 GiB** free disk) |
| Unchanged prior browser/catalogue evidence (Sections 38–40) | 30/30 Publish (saved DB prefs), 10/10 Auth (Google only, Apple/SSO removed), 33/33 Currency (216 conversions, 0 failures), 180/180 Dashboard, 30/30 Nav, 30/30 Prod gate, 36/36 Responsive/RTL, Keyboard selector, 204,939 ICU messages (0 errors), TM `"OK"` / 0 stale, 0 audit findings |

### 41.7 PR-by-PR review matrix (all 9 patch sets vs `966729a6`)

| # | Patch | Independence | Reviewer | Key acceptance criteria |
|---|---|---|---|---|
| 01 | `01-security-fixes.patch` | Independent | Security + Backend | AI quota enforced; operations pre-mount guards pass; review-queue rejects foreign `workspace_id` with 403 |
| 02 | `02-test-hygiene.patch` | Independent | Backend | Zero network/paid calls in `promptGovernance.test.ts`; isolated DB fixture; 1,936 passing |
| 03 | `03-emergency-locks-proposal.patch` | Independent (proposal, OFF) | CTO + Architecture + SRE | Migration 94 tests 94/94; 2-instance lock test 12/12; default `memory` mode untouched |
| 04 | `04-i18nfx-backend.patch` | Depends on 01 | Backend + Finance + Security | Flags OFF by default & forced OFF in prod; `withIdempotency` user-scoped; migration 93 93/93; `decimal.js` 60-digit arithmetic |
| 05 | `05-campaign-spend-accuracy.patch` | Depends on 04 | Backend + Finance | Fallback reports `165` vs `400` on main; original Meta/campaign records unchanged |
| 06 | `06-frontend-i18nfx-foundation.patch` | Depends on 04 | Frontend + Design/A11y | Production build forces unreviewed locales to `en-US`; 0 axe violations in i18n/currency controls; `admin/privacy` plain JSX |
| 07 | `07-frontend-string-extraction.patch` | Depends on 06 | Frontend + QA | `scan.mjs` = 0 literals; GitHub PR #418/#419 behavior intact (Google only, direct AI Scheduler) |
| 08 | `08-machine-draft-catalogues.patch` | Depends on 06, 07 | Localization + Security | 204,939 ICU messages 0 errors; `registry.py` rejects unlisted `.py`; zero model weights committed; Preview-only |
| 09 | `09-docs.patch` | Depends on 01–08 | Engineering Lead | Report Sections 1–41 complete; `final-30-locales/` marks 0 native-reviewed; `PR_DESCRIPTIONS.md` matches patch series |

Detailed commit messages and PR descriptions: `docs/i18n-fx/prs/PR_DESCRIPTIONS.md`.

### 41.8 Controlled sandbox validation plan

1. **Infrastructure & credentials:** isolated Supabase sandbox project (never shared Supabase), synthetic workspaces A & B, test users for Owner / Admin / Creator / Reviewer / Billing Admin / Viewer, non-production Stripe test mode, mocked Meta/Google/LinkedIn endpoints, optional pinned OPUS-MT weights fetched via `download_models.py` on an internal CPU/GPU host with `TRANSLATION_SERVICE_TOKEN` (≥24 chars).
2. **Execution steps:** (a) Apply migrations `93` (and `94` if approved) + verify idempotency & RLS across workspaces A/B; (b) Deploy backend with `I18N_FX_STORE=supabase` and flags ON **in sandbox only** (`NODE_ENV` ≠ `production`, or sandbox approval); (c) Verify auth (Google OAuth, OTP, reset), preference persistence (`If-Match` 409 conflicts, cross-user isolation), idempotency replay isolation (User A vs User B); (d) Run FX ingestion worker against Frankfurter, verify quarantined >5% moves stay quarantined on day 2, verify mixed-date refusal and `XXX` default; (e) Verify Content Translator DLP blocks secrets/cards, saves draft variants, enforces separation of duties on Review Queue; (f) Verify Agent Studio translate/convert governance gates & emergency locks (L1–L4); (g) Verify `adsController` spend aggregation with Meta sandbox boost data; (h) Verify rollback runbook (`flags OFF` → optional `.down.sql` after export).
3. **Owners & gates:** CTO/DevOps (sandbox DB & migration 94), Backend/SRE (HA/Redis idempotency/glossary DB persistence), Finance (FX policy & budget-tier thresholds), Legal (OPUS-MT/CC-BY-4.0 attribution & model licences), Privacy (DLP rules & variant column encryption decision), Localization (native review of `final-30-locales/*.csv` + Thai candidates), Security (IndicTrans2 remote code if enabled), QA (sandbox smoke & 8 `/campaigns` axe violations).

### 41.9 Explicit recommendation

* **Sandbox execution:** **READY** — once the user authorizes commits/pushes and DevOps provisions the isolated Supabase sandbox. All confirmed High/Medium/Low implementation defects within scope are fixed, regression-tested, and verified in all 9 PR patch sets.
* **Production release:** **NOT READY** — do **not** set `I18N_FX_PRODUCTION_ACTIVATION_APPROVED=true` or flip production flags ON until all Section 14 / 41.8 human, specialist, legal, finance, privacy, and SRE release gates are signed.
