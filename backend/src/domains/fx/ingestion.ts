/**
 * Rate ingestion (spec §11): fetch → validate → atomic append-only snapshot.
 *
 * Checks: schema & positive decimals (adapter), publication date not in the
 * future, expected-currency coverage, duplicate vs correction, and deviation
 * against the previous accepted observation (>5% → that quote is QUARANTINED
 * for Finance review; never auto-overwritten, never silently used).
 *
 * Not implemented (requires a second licensed source): the >2% independent
 * same-time cross-source check. Reported as a production dependency.
 */
import { createHash, randomUUID } from 'crypto';
import { D } from './money';
import { CATALOG_VERSION, enabledCodes } from './currencyCatalog';
import { displayCurrencies } from './iso4217';
import type { FxBatch, FxQuote } from './types';
import type { FxProviderAdapter } from './providers/types';
import type { FxStore } from './store';
import { emitEvidence } from '../../shared/i18nfx/evidence';

export const MAX_PRIOR_MOVE = new D('0.05');
/**
 * The day-over-day deviation check only compares against an accepted batch at
 * most this many days older (weekends + holiday runs). After a backfill gap or
 * outage a months-old baseline would quarantine genuine moves (e.g. NGN, EGP
 * devaluations); in that case the check is skipped and that is recorded.
 * A correction is always compared with the batch it corrects.
 */
export const MAX_PRIOR_AGE_DAYS = 7;

export interface IngestOutcome {
  status: 'INSERTED' | 'DUPLICATE' | 'CORRECTION';
  batch_id: string;
  effective_date: string;
  accepted: number;
  quarantined: string[];
  missing: string[];
  /** effective date of the batch used for the deviation check, or null if skipped */
  deviation_baseline: string | null;
}

export function batchChecksum(base: string, effectiveDate: string, quotes: Array<{ quote: string; rate: string }>): string {
  const canon = [...quotes].sort((a, b) => a.quote.localeCompare(b.quote)).map(q => `${q.quote}=${q.rate}`).join(';');
  return createHash('sha256').update(`${base}|${effectiveDate}|${canon}`).digest('hex');
}

export async function ingestLatest(adapter: FxProviderAdapter, store: FxStore, opts: { base?: string; now?: Date; date?: string } = {}): Promise<IngestOutcome> {
  const base = opts.base ?? 'EUR';
  const now = opts.now ?? new Date();
  // Release 1 (Finance-scoped) codes are the expected coverage: a gap there is reported as missing.
  // Every other current ISO 4217 fiat code is requested too, for display conversions only; the
  // provider may not publish all of them and their absence is not an error.
  const expected = enabledCodes().filter(c => c !== base);
  const wanted = [...new Set([...expected, ...displayCurrencies().map(c => c.code)])].filter(c => c !== base);

  // Ask for every published quote and keep the ISO ones locally: naming the full ISO list makes
  // providers that refuse unknown codes (Frankfurter: HTTP 422) reject the whole batch.
  const fetched = await adapter.fetchBatch({ base, quotes: [], date: opts.date });

  // Publication date may not be in the future (allow +1 day for timezone skew).
  const tomorrow = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
  if (fetched.effective_date > tomorrow) throw new Error(`Provider effective_date ${fetched.effective_date} is in the future`);

  const known = new Set(wanted);
  const usable = fetched.quotes.filter(q => known.has(q.quote));
  const missing = expected.filter(c => !usable.some(q => q.quote === c));
  const checksum = batchChecksum(base, fetched.effective_date, usable);

  const existing = await store.findCurrentBatch(fetched.provider, fetched.dataset, base, fetched.effective_date);
  if (existing && existing.checksum === checksum) {
    return { status: 'DUPLICATE', batch_id: existing.batch_id, effective_date: existing.effective_date, accepted: existing.quotes.filter(q => q.status === 'ACCEPTED').length, quarantined: [], missing: existing.missing_currencies, deviation_baseline: null };
  }

  // Deviation check against the previous accepted batch (strictly earlier date,
  // or the batch being corrected). When a quote was quarantined in `prior`, walk
  // back (within MAX_PRIOR_AGE_DAYS) to the last ACCEPTED observation so a sustained
  // spike cannot slip through on day 2 after being quarantined on day 1.
  const effMs = Date.parse(`${fetched.effective_date}T00:00:00Z`);
  const dayBefore = new Date(effMs - 86_400_000).toISOString().slice(0, 10);
  const earlier = existing ? null : await store.latestBatchOnOrBefore(fetched.provider, fetched.dataset, base, dayBefore);
  const ageDays = earlier ? (effMs - Date.parse(`${earlier.effective_date}T00:00:00Z`)) / 86_400_000 : Infinity;
  const prior = existing ?? (earlier && ageDays <= MAX_PRIOR_AGE_DAYS ? earlier : null);
  const fallbackAccepted = new Map<string, { rate: string; date: string }>();
  if (prior && !existing) {
    let cursor = prior.effective_date;
    for (let i = 0; i < MAX_PRIOR_AGE_DAYS; i++) {
      const missingAccepted = usable.filter(q =>
        !prior.quotes.some(p => p.quote === q.quote && p.status === 'ACCEPTED') && !fallbackAccepted.has(q.quote),
      );
      if (!missingAccepted.length) break;
      const prevDay = new Date(Date.parse(`${cursor}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      const b = await store.latestBatchOnOrBefore(fetched.provider, fetched.dataset, base, prevDay);
      if (!b || (effMs - Date.parse(`${b.effective_date}T00:00:00Z`)) / 86_400_000 > MAX_PRIOR_AGE_DAYS) break;
      for (const q of missingAccepted) {
        const hit = b.quotes.find(p => p.quote === q.quote && p.status === 'ACCEPTED');
        if (hit) fallbackAccepted.set(q.quote, { rate: hit.rate, date: b.effective_date });
      }
      cursor = b.effective_date;
    }
  }

  const batchId = randomUUID();
  const quarantined: string[] = [];
  const quotes: FxQuote[] = usable.map(q => {
    let status: FxQuote['status'] = 'ACCEPTED';
    let reason: string | undefined;
    const directPrev = prior?.quotes.find(p => p.quote === q.quote && p.status === 'ACCEPTED');
    const prevRate = directPrev ? { rate: directPrev.rate, date: prior!.effective_date } : fallbackAccepted.get(q.quote);
    if (prevRate) {
      const move = new D(q.rate).minus(prevRate.rate).abs().dividedBy(prevRate.rate);
      if (move.greaterThan(MAX_PRIOR_MOVE)) {
        status = 'QUARANTINED';
        reason = `move ${move.times(100).toDecimalPlaces(2).toString()}% vs ${prevRate.date} exceeds 5% — Finance review required`;
        quarantined.push(q.quote);
      }
    }
    return {
      snapshot_id: randomUUID(),
      quote: q.quote,
      rate: q.rate,
      status,
      ...(reason ? { quarantine_reason: reason } : {}),
      provider_observation_id: `${fetched.provider}|${fetched.dataset}|${base}|${q.quote}|${q.observation_date}`,
      contributing_providers: q.contributing_providers,
    };
  });

  const batch: FxBatch = {
    batch_id: batchId,
    provider: fetched.provider,
    dataset: fetched.dataset,
    rate_type: fetched.rate_type,
    base,
    effective_date: fetched.effective_date,
    retrieved_at: now.toISOString(),
    status: 'ACCEPTED',
    supersedes_id: existing?.batch_id ?? null,
    superseded_by: null,
    checksum,
    catalog_version: CATALOG_VERSION,
    missing_currencies: missing,
    quotes,
  };

  await store.insertBatch(batch);   // supersedes `existing` atomically when correcting

  await emitEvidence({
    event_type: 'fx.snapshot.accepted',
    workspace_id: null,
    actor_id: 'system:fx-ingestion',
    object_type: 'fx_snapshot_batch',
    object_id: batchId,
    metadata: {
      provider: batch.provider, dataset: batch.dataset, base, effective_date: batch.effective_date,
      checksum, accepted: quotes.length - quarantined.length, quarantined: quarantined.length,
      missing: missing.length, correction_of: existing?.batch_id ?? null,
      deviation_baseline: prior?.effective_date ?? null,
      ...(earlier && !prior ? { deviation_check_skipped: `no accepted batch within ${MAX_PRIOR_AGE_DAYS} days (latest ${earlier.effective_date})` } : {}),
    },
  });
  for (const code of quarantined) {
    await emitEvidence({
      event_type: 'fx.snapshot.quarantined',
      workspace_id: null,
      actor_id: 'system:fx-ingestion',
      object_type: 'fx_snapshot',
      object_id: quotes.find(q => q.quote === code)!.snapshot_id,
      metadata: { batch_id: batchId, quote: code, base },
    });
  }

  return {
    status: existing ? 'CORRECTION' : 'INSERTED',
    batch_id: batchId,
    effective_date: batch.effective_date,
    accepted: quotes.length - quarantined.length,
    quarantined,
    missing,
    deviation_baseline: prior?.effective_date ?? null,
  };
}

/**
 * Keep the previous day(s) available as well as the latest batch, so a display pair whose quotes
 * in the latest batch were observed on different dates can use the most recent earlier batch in
 * which both were observed on the same date (see displayRates). Each day is fetched with the
 * provider's own historical data for that date; duplicates are detected and nothing is
 * re-written. Best effort: a failed day is reported, never fatal, and never invents data.
 */
export async function ingestPreviousDays(adapter: FxProviderAdapter, store: FxStore, opts: { days?: number; now?: Date; base?: string } = {}): Promise<Array<{ date: string; status: string; error?: string }>> {
  const now = opts.now ?? new Date();
  const days = Math.min(Math.max(opts.days ?? 1, 0), 7);
  const out: Array<{ date: string; status: string; error?: string }> = [];
  for (let i = 1; i <= days; i++) {
    const date = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    try {
      const r = await ingestLatest(adapter, store, { now, date, base: opts.base });
      out.push({ date, status: r.status });
    } catch (err) {
      out.push({ date, status: 'FAILED', error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}
