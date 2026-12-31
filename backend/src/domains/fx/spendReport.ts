/**
 * Read-only campaign spend normalisation report (ROI Engine spend side).
 *
 * Uses only authoritative stored data: each campaign's spend_recorded and
 * budget_total in its own budget_currency. Native per-currency totals are
 * always returned. Normalised totals in a reporting currency are INDICATIVE
 * (daily reference rates, FX policy not Finance-approved) and report coverage:
 * a currency that cannot be converted is listed and excluded, never guessed,
 * and the report is marked incomplete.
 *
 * ROI is NOT computed: no authoritative revenue data is stored (Meta
 * purchase_roas is read live per campaign and not persisted).
 * Nothing is written; source records and currencies are untouched.
 */
import { ApiError } from '../../shared/i18nfx/errors';
import { isFeatureEnabled } from '../../shared/i18nfx/features';
import { getCurrency } from './currencyCatalog';
import { applyRate, resolveRate, sumRaw } from './conversion';
import { dailyFreshness } from './freshness';
import { defaultPolicy, observationDateOf } from './fxService';
import { nativeTotals } from './nativeTotals';
import { D } from './money';
import { fxStore, type FxStore } from './store';
import type { FxPolicy } from './types';

export interface SpendRow { budget_currency: string | null; spend_recorded: unknown; budget_total: unknown }

export async function campaignSpendReport(
  rows: SpendRow[],
  input: { reporting_currency?: unknown; as_of?: unknown },
  opts: { now?: Date; store?: FxStore; policy?: FxPolicy } = {},
) {
  if (!isFeatureEnabled('FX') || !isFeatureEnabled('FX_REPORTING')) {
    throw new ApiError('FEATURE_DISABLED', 'Reporting-currency normalisation is not enabled');
  }
  const now = opts.now ?? new Date();
  const store = opts.store ?? fxStore();
  const policy = opts.policy ?? defaultPolicy();
  const target = typeof input.reporting_currency === 'string' ? getCurrency(input.reporting_currency) : undefined;
  const asOf = typeof input.as_of === 'string' && input.as_of ? input.as_of : null;
  const fields: Record<string, string> = {};
  if (!target) fields.reporting_currency = 'unsupported_currency';
  const asOfParsed = asOf ? Date.parse(`${asOf}T00:00:00Z`) : NaN;
  const asOfValid = !asOf || (/^\d{4}-\d{2}-\d{2}$/.test(asOf) && !Number.isNaN(asOfParsed) && new Date(asOfParsed).toISOString().slice(0, 10) === asOf && asOf <= now.toISOString().slice(0, 10));
  if (!asOfValid) fields.as_of = 'invalid_or_future';
  if (Object.keys(fields).length) throw new ApiError('VALIDATION_FAILED', 'Invalid report request', { fields });

  const native = nativeTotals(rows, r => r.budget_currency, {
    spend_recorded: r => r.spend_recorded,
    budget_allocated: r => r.budget_total,
  }, { defaultCurrency: 'USD' });

  const src = policy.rate_source_order[0];
  const needsFx = native.currencies.some(c => c !== target!.code);
  const batch = needsFx ? await store.latestBatchOnOrBefore(src.provider, src.dataset, 'EUR', asOf ?? now.toISOString().slice(0, 10)) : null;
  const freshness = asOf ? 'HISTORICAL' : batch ? dailyFreshness(batch.effective_date, now) : null;
  const batchUsable = !needsFx || (batch !== null && (asOf !== null || freshness === 'FRESH'));

  const converted: Array<{ currency: string; rate: string; method: string; spend_raw: string; budget_raw: string }> = [];
  const failed: Array<{ currency: string; reason: string }> = [];
  for (const g of native.by_currency) {
    if (g.currency !== target!.code && !batchUsable) {
      failed.push({ currency: g.currency, reason: batch ? `RATE_${freshness}` : 'NO_RATE_SNAPSHOT' });
      continue;
    }
    const r = resolveRate(g.currency === target!.code ? null : batch, g.currency, target!.code);
    if (!r.ok) { failed.push({ currency: g.currency, reason: r.reason }); continue; }
    if (g.currency !== target!.code && batch) {
      const used = batch.quotes.filter(q => r.snapshotIds.includes(q.snapshot_id));
      const dates = [...new Set(used.map(q => observationDateOf(q, batch.effective_date)))].sort();
      if (dates.length > 1) {
        failed.push({ currency: g.currency, reason: 'MIXED_OBSERVATION_DATES' });
        continue;
      }
      if (!asOf && dates[0] && dailyFreshness(dates[0], now) !== 'FRESH') {
        failed.push({ currency: g.currency, reason: `RATE_${dailyFreshness(dates[0], now)}` });
        continue;
      }
    }
    converted.push({
      currency: g.currency, rate: r.rate.toFixed(), method: r.method,
      spend_raw: applyRate(new D(g.sums.spend_recorded), r.rate, target!.exponent, policy.rounding).raw,
      budget_raw: applyRate(new D(g.sums.budget_allocated), r.rate, target!.exponent, policy.rounding).raw,
    });
  }
  const spend = sumRaw(converted.map(c => c.spend_raw), target!.exponent, policy.rounding);
  const budget = sumRaw(converted.map(c => c.budget_raw), target!.exponent, policy.rounding);

  const warnings: string[] = [];
  if (failed.length) warnings.push('INCOMPLETE_COVERAGE');
  if (batch?.rate_type === 'DAILY_REFERENCE_BLENDED') warnings.push('BLENDED_DAILY_REFERENCE');
  if (policy.status !== 'ACTIVE') warnings.push('POLICY_NOT_APPROVED');
  if (asOf && batch && batch.effective_date !== asOf) warnings.push('CARRIED_FORWARD_FROM_EARLIER_DATE');
  if (native.currency_defaulted) warnings.push('CURRENCY_DEFAULTED_TO_USD');

  return {
    reporting_currency: target!.code,
    native,
    normalized: { spend_recorded: spend.result, budget_allocated: budget.result, complete: failed.length === 0 },
    coverage: { converted: converted.map(({ currency, rate, method }) => ({ currency, rate, method })), failed },
    rate_source: batch ? { provider: batch.provider, dataset: batch.dataset, rate_type: batch.rate_type, effective_date: batch.effective_date, freshness } : null,
    policy_version: policy.policy_version,
    indicative: true as const,
    certified: false as const,
    live_rates: false as const,
    warnings,
    roi: { status: 'NOT_AVAILABLE' as const, reason: 'No authoritative revenue data is stored; ROAS from Meta is shown live per campaign only.' },
  };
}
