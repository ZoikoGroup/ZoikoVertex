# Plan: isolated Supabase sandbox for i18n/FX integration testing

**For:** the CTO (approval), Security, and the platform/DevOps owner (provisioning).
**Status:** plan only. **No sandbox exists. Nothing has touched the shared Supabase** (gateway.zoikovertex.com).
**Prepared:** 2026-12-24.

## 1. Why a sandbox is needed

Local testing used a throwaway Postgres with a minimal stub of the Supabase schema (`db_migrations/tests/_supabase_stub.sql`). The following can only be tested against a real Supabase project with the platform's full schema:

| What | Why the stub is not enough |
|---|---|
| Migration 93 on the full schema, plus its rollback | Real foreign keys, the existing RLS policies and the `authenticated`/`service_role` roles |
| Row-level security for the 14 new tables | Needs real Supabase JWTs for two workspaces |
| Review Queue submission and approval sync | Real `review_queue_items` and `review_decisions` |
| Agent tool Operations runs | Real `agent_runs` / `run_events`. Confirms that the `severity` and `status` values the tool writes are accepted, and how the Operations page displays them. |
| Evidence with `I18N_FX_STORE=supabase` | The durable evidence and FX stores (the in-memory store is used locally) |
| FX ingestion worker | Real `fx_snapshot_batches` and `fx_snapshots`, with quarantine and corrections |
| Campaign spend double-count fix | Real `campaigns`/`boosts` shapes, with stubbed Meta responses |

## 2. Isolation requirements (all mandatory)

1. **A new Supabase project**, separate from production and the shared gateway, in an approved region. It must not be a branch of the production project.
2. **No production or customer data.** Copy the schema only (`pg_dump --schema-only`). The database owner produces the dump, and Security reviews it for embedded data (seed rows, secrets in functions).
3. **Synthetic tenants only:** two workspaces (A and B), and one user per role needed (OWNER, ADMIN, CREATOR, AGENT_OPERATOR, REVIEWER, BILLING_ADMIN, AUDITOR). Generated emails on a reserved test domain.
4. **Sandbox-only credentials:**
   * Kept in a secrets manager and never committed.
   * The sandbox service-role key never shares a value with production.
   * Deleted when the sandbox is torn down.
5. **No outbound side effects:**
   * Social/ads connectors disabled or pointed at stubs; no real Meta, Google or LinkedIn calls.
   * Email off.
   * The FX provider (Frankfurter, free and keyless) is allowed for the ingestion test.
6. **Feature flags:** on only inside the sandbox, never in shared configuration. Production flags stay off.
7. **The translation service** runs locally or in a private container. It is reachable only by the sandbox backend, through the internal token.

## 3. Engineering work before the sandbox run

* **Done (2026-12-24, fourth pass): translation storage uses the database** when `I18N_FX_STORE=supabase`:
  * Drafts go to `translation_variants`, with job metadata (never text) in `translation_jobs`.
  * The character quota goes to `translation_quota_ledger`, through the atomic `translation_quota_reserve` function.
  * Agent runs orphaned by a restart are closed as FAILED.
  * Unsaved translation results stay in memory with a short TTL, as spec §11 requires.
  * Tested locally against Postgres (SQL tests) and with unit tests. **Not yet tested through Supabase/PostgREST**: that is the sandbox's job (steps 4–6).
* **Still open: kill switches (emergency locks) are held in process memory** (`autonomyController.ts`), so a lock set on one instance is invisible to the others. This affects all agent features, not only translation. It is for the platform owner to decide.
* **Still open: polling a translation job** (`GET /translations/:id`) must reach the instance that ran it. The sandbox needs one backend instance, or sticky routing.

## 4. Test sequence

| # | Step | Pass criterion |
|---|---|---|
| 1 | Restore the schema-only dump; record the migration level | Matches production's migration list |
| 2 | Apply migration 93 twice | Idempotent; `93_i18n_fx_foundation.test.sql` passes |
| 3 | RLS: workspace A user reads/writes B's preferences, jobs, variants, FX policies | All refused |
| 4 | Translator → draft → submit → approve by an independent reviewer | Variant APPROVED; self-approval refused; HIGH-risk stays pending without a qualified reviewer |
| 5 | Agent tool: each governance refusal path and the success path | One `agent_runs` row per call, with the expected state; no draft on refusal |
| 6 | Operator pauses the run mid-translation | No draft; run not overwritten |
| 7 | FX ingestion: normal day, provider outage, correction, >5% move | Batches as expected; quarantined rates not used |
| 8 | Spend report on synthetic campaigns with boosts | Matches hand-computed totals; original amounts unchanged |
| 9 | Rollback refused while FX conversion records exist; opt-in rollback; reapply | Schema returns to baseline; reapply passes |
| 10 | Tear down: delete the project and revoke the keys | Confirmed by DevOps |

Evidence to keep: the commands run, row counts, test output and screenshots. No customer data.

## 5. Owners and approvals

| Item | Owner |
|---|---|
| Approve creating the sandbox project and its region | CTO |
| Produce the schema-only dump; confirm it holds no data | Database owner |
| Review the dump, the credentials handling and the egress rules | Security |
| Provision the project and secrets; tear down afterwards | DevOps / platform |
| Translation storage on the database (section 3) | Engineering (i18n/FX): done; sandbox check open |
| Decide on durable kill switches | Platform / Agent Operations owner |
| Synthetic test accounts and the run itself | Engineering + QA |
