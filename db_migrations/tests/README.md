# SQL migration tests

> Renumbered on 2026-12-26: the i18n/FX foundation migration was 92 and the emergency-lock migration was 93. GitHub `main` added its own `92_media_library_description.sql`, so these became **93** and **94**. Their content did not change.

These scripts test `93_i18n_fx_foundation.sql` against a **throwaway local Postgres database**. Never run them against Supabase, or against any shared or production database.

* `_supabase_stub.sql` provides minimal stand-ins for the Supabase objects the migration expects:
  * `auth.uid()`, the `authenticated` role, `workspaces`, `workspace_members` and `users`
  * `_current_user_workspace_ids()` and `_is_superadmin()`
* `93_i18n_fx_foundation.test.sql` asserts the guarantees the migration makes:
  * append-only snapshots
  * atomic corrections
  * no self-approval
  * variant revision rules
  * RLS isolation
  * immutable conversion records

```bash
PSQL=psql   # e.g. /opt/homebrew/opt/postgresql@18/bin/psql
$PSQL -d postgres -c "CREATE DATABASE zv_i18n_test"
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/tests/_supabase_stub.sql
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/93_i18n_fx_foundation.sql
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/93_i18n_fx_foundation.sql   # idempotency
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/tests/93_i18n_fx_foundation.test.sql
# expect: ALL 93 TESTS PASSED
$PSQL -d postgres -c "DROP DATABASE zv_i18n_test"
# The stub creates the cluster-wide role "authenticated". Drop it ONLY if it did not exist before:
$PSQL -d postgres -c "DROP ROLE IF EXISTS authenticated"
```

## Rollback test (`93_i18n_fx_foundation.down.sql`)

The rollback refuses to run while `fx_conversion_records`, `report_normalization_facts`, `fx_snapshots` or `translation_variants` hold rows. Export that data first, then opt in for the session:

```bash
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/93_i18n_fx_foundation.down.sql   # expect: rollback refused
PGOPTIONS="-c zv.allow_destructive_rollback=on" $PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/93_i18n_fx_foundation.down.sql
```

Verified locally on 2026-12-23 (throwaway database):
* apply → migration 93 tests pass → refused rollback → opt-in rollback
* the public schema's tables, functions, policies and triggers were identical to the pre-migration snapshot
* rollback a second time → no-op
* reapply → migration 93 tests pass

## Migration 94: durable emergency locks (`94_autonomy_lock_events.sql`)

This migration is a **proposal**. It needs Platform owner and Architecture approval before it is applied anywhere shared. It creates the append-only `autonomy_lock_events` log and three functions: `engage_autonomy_lock`, `release_autonomy_lock` and `autonomy_locks_in_force`. It depends on the same Supabase stand-ins plus `workspaces.org_id`, so run it after migration 93 in the same throwaway database:

```bash
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/94_autonomy_lock_events.sql
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/94_autonomy_lock_events.sql   # idempotency
$PSQL -d zv_i18n_test -v ON_ERROR_STOP=1 -f db_migrations/tests/94_autonomy_lock_events.test.sql
# expect: ALL 94 TESTS PASSED
```

What the test asserts:
* lock scoping for L1 (agent), L2 (workspace), L3 (org, via `workspaces.org_id`) and L4 (global);
* each level's target checks;
* release rules: only an engaged lock can be released, once, with the same target;
* immutability: UPDATE, DELETE and TRUNCATE are refused, and the row count is unchanged;
* phase A: no grants;
* phase B: with Supabase-style grants, RLS hides every row and `authenticated` cannot engage or release a lock.

The rollback (`94_autonomy_lock_events.down.sql`) refuses while the log holds rows, unless `zv.allow_destructive_rollback=on` is set for the session.

To run the backend's two-instance Postgres test against the same database:

```bash
cd backend && EMERGENCY_LOCK_TEST_PG_URL="postgresql:///zv_i18n_test?host=/tmp" npx vitest run src/test/i18nfx/emergencyLocks.test.ts
```

Verified locally on 2026-12-24 (throwaway database `zv_lock_test`, since dropped):
* 93 and 94 each applied twice;
* both suites passed;
* both rollbacks were refused while data existed (93 held 4 conversion rows, 94 held 14 lock events);
* the opt-in rollbacks left 0 tables and 0 functions;
* reapply plus both suites passed again.
