/**
 * Translation character quota: reserve → commit / release (spec §07, §11, §15).
 *
 * Backed by the quota ledger (store.ts). With I18N_FX_STORE=supabase the
 * reservation is a single database function under an advisory lock, so
 * concurrent requests on any number of backend instances cannot jointly
 * overshoot the limit, and usage survives restarts. Each request key is
 * settled exactly once (COMMITTED with the actual characters, or RELEASED).
 *
 * Failure handling:
 *  - reserve: ledger unavailable → the request is refused (fails closed).
 *  - commit/release: errors are logged with the key for reconciliation; an
 *    unsettled reservation stops counting after STALE_RESERVATION_MINUTES.
 *
 * The monthly limit is configuration (TRANSLATION_MONTHLY_CHAR_QUOTA), not a
 * commercial price — the plan catalog is an open Product decision (spec §01).
 */
import { ApiError } from '../../../shared/i18nfx/errors';
import { quotaLedger, MemoryQuotaLedger, __setTranslationStoresForTests } from './store';

function period(now = new Date()) { return now.toISOString().slice(0, 7); }
function limit(): number {
  const n = Number(process.env.TRANSLATION_MONTHLY_CHAR_QUOTA);
  return Number.isFinite(n) && n > 0 ? n : 200_000;
}

export async function reserve(workspaceId: string, key: string, chars: number): Promise<void> {
  const out = await quotaLedger().reserve(workspaceId, key, period(), chars, limit()).catch((err: unknown) => {
    console.error('[translation-quota] reserve failed', { key, error: err instanceof Error ? err.message : 'unknown' });
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Translation quota could not be checked', { retryable: true });
  });
  if (!out.ok) {
    throw new ApiError('QUOTA_EXCEEDED', 'Monthly translation quota reached for this workspace', {
      details: { limit: limit(), used: out.used ?? null, retry_after_seconds: 3600 },
    });
  }
}

/** Commit the actually-processed characters (may be less than reserved). Idempotent per key. */
export async function commit(workspaceId: string, key: string, actualChars: number): Promise<void> {
  await quotaLedger().commit(workspaceId, key, actualChars)
    .catch((err: unknown) => console.error('[translation-quota] commit failed; reconcile this key', { workspace_id: workspaceId, key, actual_chars: actualChars, error: err instanceof Error ? err.message : 'unknown' }));
}

export async function release(workspaceId: string, key: string): Promise<void> {
  await quotaLedger().release(workspaceId, key)
    .catch((err: unknown) => console.error('[translation-quota] release failed', { workspace_id: workspaceId, key, error: err instanceof Error ? err.message : 'unknown' }));
}

export async function usage(workspaceId: string) {
  const p = period();
  const u = await quotaLedger().usage(workspaceId, p);
  return { period: p, committed: u.committed, reserved: u.reserved, limit: limit() };
}

export function __resetQuotaForTests() { __setTranslationStoresForTests({ ledger: new MemoryQuotaLedger() }); }
