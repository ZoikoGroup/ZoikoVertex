/**
 * Display rates: one indicative rate per source currency into the user's chosen
 * DISPLAY currency, so a page can show "≈ €93.60" next to stored amounts without
 * one API call per number.
 *
 * This is presentation only:
 *  - nothing is written (no conversion record, no evidence event, no financial row);
 *  - every rate is indicative and uncertified, whatever its source;
 *  - stored amounts, transaction currencies and accounting records are never changed —
 *    the client keeps the original amount and only adds a converted label.
 *
 * The same rules as /fx/conversions apply to each pair: one atomic batch, no mixed
 * observation dates, quarantined quotes refused, Finance-approved official rates
 * (when configured) take precedence and are labelled as such, hard-stale batches refused.
 */
import { listCurrencies } from './currencyCatalog';
import { getDisplayCurrency } from './iso4217';
import { resolveRate } from './conversion';
import { dailyFreshness, freshUntil } from './freshness';
import { toPlain } from './money';
import { defaultPolicy, observationDateOf } from './fxService';
import { findOfficialRate } from './officialRates';
import { fxStore, type FxStore } from './store';
import type { ConversionMethod, Freshness, FxPolicy } from './types';
import { ApiError } from '../../shared/i18nfx/errors';

const BATCH_BASE = 'EUR';
const MAX_FROM = 40;
/** How many earlier daily batches may be searched for a same-date pair (bounded; hard-stale ends it). */
const MAX_LOOKBACK_BATCHES = 3;

export interface DisplayRate {
  rate: string;                 // units of `to` per 1 unit of the source currency (plain decimal)
  method: ConversionMethod;
  observed_on: string | null;   // the quotes' observation date
  status: 'INDICATIVE' | 'OFFICIAL_FINANCE_APPROVED';
  official_rate_id?: string;
}

export interface DisplayRatesResult {
  to: string;
  to_exponent: number;
  purpose: 'display';
  provider: string | null;
  dataset: string | null;
  rate_type: string | null;
  effective_date: string | null;
  retrieved_at: string | null;
  freshness: Freshness;
  fresh_until: string | null;
  policy_version: string;
  indicative: true;
  certified: false;
  live_rates: false;
  warnings: string[];
  rates: Record<string, DisplayRate>;
  unavailable: Record<string, string>;   // currency → reason
}

function parseFrom(raw: unknown): string[] | 'ALL' | null {
  if (raw === undefined || raw === null || raw === '') return 'ALL';
  if (typeof raw !== 'string') return null;
  const codes = [...new Set(raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))];
  if (!codes.length || codes.length > MAX_FROM || codes.some(c => !/^[A-Z]{3}$/.test(c))) return null;
  return codes;
}

export async function displayRates(
  input: { to: unknown; from?: unknown },
  opts: { now?: Date; store?: FxStore; policy?: FxPolicy } = {},
): Promise<DisplayRatesResult> {
  const now = opts.now ?? new Date();
  const store = opts.store ?? fxStore();
  const policy = opts.policy ?? defaultPolicy();
  const today = now.toISOString().slice(0, 10);

  // Any current ISO 4217 fiat currency may be the display currency; pairs without a rate are
  // reported in `unavailable` and the page keeps the original amount.
  const to = getDisplayCurrency(typeof input.to === 'string' ? input.to.toUpperCase() : input.to);
  const fromList = parseFrom(input.from);
  const fields: Record<string, string> = {};
  if (!to) fields.to = 'unsupported_currency';
  if (fromList === null) fields.from = `comma_separated_iso_codes_max_${MAX_FROM}`;
  if (Object.keys(fields).length) throw new ApiError('VALIDATION_FAILED', 'Invalid display-rates request', { fields });

  const enabled = listCurrencies().filter(c => c.enabled).map(c => c.code);
  const sources = fromList === 'ALL' ? enabled : (fromList as string[]);

  const source = policy.rate_source_order[0];
  const batch = await store.latestBatchOnOrBefore(source.provider, source.dataset, BATCH_BASE, today);

  const warnings: string[] = [];
  let freshness: Freshness = 'FRESH';
  if (batch) {
    freshness = dailyFreshness(batch.effective_date, now);
    if (freshness === 'HARD_STALE') {
      // Better to show only original amounts than a converted figure on a stale rate.
      throw new ApiError('FX_RATE_UNAVAILABLE', 'The latest daily reference rate is too old to display converted amounts', {
        details: { last_effective_date: batch.effective_date, fresh_until: freshUntil(batch.effective_date).toISOString() },
      });
    }
    if (freshness === 'DELAYED') warnings.push('RATE_DELAYED');
    if (batch.rate_type === 'DAILY_REFERENCE_BLENDED') warnings.push('BLENDED_DAILY_REFERENCE');
  }
  if (policy.status !== 'ACTIVE') warnings.push('POLICY_NOT_APPROVED');

  const rates: Record<string, DisplayRate> = {};
  const unavailable: Record<string, string> = {};

  // A pair whose two quotes in the latest batch were observed on different dates is never
  // combined. Instead, the most recent EARLIER accepted batch in which both quotes share one
  // observation date (and that date is not hard-stale) is used, labelled with its own date.
  // Nothing is mixed, interpolated or invented; if no such batch exists the pair stays unavailable.
  const earlierBatches: Array<NonNullable<typeof batch>> = [];
  let earlierLoaded = false;
  const loadEarlier = async () => {
    if (!batch || earlierLoaded) return;
    earlierLoaded = true;
    let cursor = batch.effective_date;
    for (let i = 0; i < MAX_LOOKBACK_BATCHES; i++) {
      const dayBefore = new Date(new Date(`${cursor}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
      const b = await store.latestBatchOnOrBefore(source.provider, source.dataset, BATCH_BASE, dayBefore);
      if (!b || dailyFreshness(b.effective_date, now) === 'HARD_STALE') break;
      earlierBatches.push(b);
      cursor = b.effective_date;
    }
  };
  const consistentEarlier = async (fromCode: string, toCode: string) => {
    await loadEarlier();
    for (const b of earlierBatches) {
      const r = resolveRate(b, fromCode, toCode);
      if (!r.ok || r.method === 'SAME_CURRENCY') continue;
      const dates = [...new Set(b.quotes.filter(q => r.snapshotIds.includes(q.snapshot_id)).map(q => observationDateOf(q, b.effective_date)))];
      if (dates.length !== 1 || dailyFreshness(dates[0], now) === 'HARD_STALE') continue;
      return { rate: r.rate, method: r.method, observed_on: dates[0] };
    }
    return null;
  };
  for (const code of sources) {
    const from = getDisplayCurrency(code);
    if (!from) { unavailable[code] = 'UNSUPPORTED_CURRENCY'; continue; }

    const official = from.code !== to!.code ? findOfficialRate(from.code, to!.code, today, 'indicative') : null;
    if (official) {
      rates[from.code] = {
        rate: toPlain(official.rate), method: official.inverse ? 'OFFICIAL_INVERSE' : 'OFFICIAL',
        observed_on: official.entry.effective_from, status: 'OFFICIAL_FINANCE_APPROVED', official_rate_id: official.entry.id,
      };
      continue;
    }
    if (from.code !== to!.code && !batch) { unavailable[from.code] = 'NO_SNAPSHOT'; continue; }

    const r = resolveRate(batch, from.code, to!.code);
    if (!r.ok) { unavailable[from.code] = r.reason; continue; }

    let observedOn: string | null = r.method === 'SAME_CURRENCY' ? null : batch!.effective_date;
    if (batch && r.snapshotIds.length) {
      const dates = [...new Set(batch.quotes.filter(q => r.snapshotIds.includes(q.snapshot_id)).map(q => observationDateOf(q, batch.effective_date)))];
      if (dates.length > 1) {
        const earlier = await consistentEarlier(from.code, to!.code);
        if (!earlier) { unavailable[from.code] = 'MIXED_OBSERVATION_DATES'; continue; }
        if (dailyFreshness(earlier.observed_on, now) === 'DELAYED' && !warnings.includes('RATE_DELAYED')) warnings.push('RATE_DELAYED');
        if (!warnings.includes('RATE_FROM_EARLIER_CONSISTENT_DATE')) warnings.push('RATE_FROM_EARLIER_CONSISTENT_DATE');
        rates[from.code] = { rate: toPlain(earlier.rate), method: earlier.method, observed_on: earlier.observed_on, status: 'INDICATIVE' };
        continue;
      }
      if (dates[0]) observedOn = dates[0];
      if (dates[0] && dates[0] !== batch.effective_date) {
        // An older quote is judged by its own date, as in /fx/conversions.
        const own = dailyFreshness(dates[0], now);
        if (own === 'HARD_STALE') { unavailable[from.code] = 'RATE_STALE'; continue; }
        if (own === 'DELAYED' && !warnings.includes('RATE_DELAYED')) warnings.push('RATE_DELAYED');
        if (!warnings.includes('QUOTE_OBSERVED_BEFORE_BATCH_DATE')) warnings.push('QUOTE_OBSERVED_BEFORE_BATCH_DATE');
      }
    }
    rates[from.code] = { rate: toPlain(r.rate), method: r.method, observed_on: observedOn, status: 'INDICATIVE' };
  }

  return {
    to: to!.code,
    to_exponent: to!.exponent,
    purpose: 'display',
    provider: batch?.provider ?? null,
    dataset: batch?.dataset ?? null,
    rate_type: batch?.rate_type ?? null,
    effective_date: batch?.effective_date ?? null,
    retrieved_at: batch?.retrieved_at ?? null,
    freshness,
    fresh_until: batch ? freshUntil(batch.effective_date).toISOString() : null,
    policy_version: policy.policy_version,
    indicative: true,
    certified: false,
    live_rates: false,
    warnings,
    rates,
    unavailable,
  };
}
