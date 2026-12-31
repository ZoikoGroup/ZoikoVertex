/**
 * FX service: catalog, policy, conversions (spec §09–§12).
 *
 * Read-only with respect to every existing financial record: this module never
 * imports or writes wallets, wallet_transactions, campaigns, budget
 * authorisations, billing events or Stripe. A contract test enforces that.
 */
import { randomUUID } from 'crypto';
import { AmountParseError, parseCanonicalAmount } from './money';
import { CATALOG_VERSION, getCurrency, listCurrencies } from './currencyCatalog';
import { DISPLAY_CATALOG_VERSION, displayCurrencies } from './iso4217';
import { applyRate, resolveRate } from './conversion';
import { dailyFreshness, freshUntil } from './freshness';
import type { ConversionPurpose, ConversionResult, Freshness, FxBatch, FxPolicy } from './types';
import { fxStore, type FxStore } from './store';
import { findOfficialRate, officialRates } from './officialRates';
import { ApiError } from '../../shared/i18nfx/errors';
import { emitEvidence } from '../../shared/i18nfx/evidence';
import { isFeatureEnabled } from '../../shared/i18nfx/features';
import type { Principal } from '../../shared/i18nfx/permissions';

/** R1 calculator bounds (spec §10): ≤ 10^15 units, ≤ 6 input fractional digits, nonnegative. */
export const CALC_MAX_ABS = '1000000000000000';
export const CALC_MAX_SCALE = 6;
const BATCH_BASE = 'EUR';

/**
 * Default policy until Finance approves one (spec §09 "Finance signs rate purpose,
 * frequency, fallback and deviation thresholds"). DRAFT_UNAPPROVED means every
 * result is indicative and uncertified; budget planning is not permitted.
 */
export function defaultPolicy(): FxPolicy {
  const dataset = (process.env.FX_FRANKFURTER_DATASET || 'BLENDED').toUpperCase();
  return {
    policy_version: 'local-default-v0 (unapproved)',
    status: 'DRAFT_UNAPPROVED',
    reporting_currency: null,
    rate_source_order: [{ provider: 'FRANKFURTER', dataset }],
    rounding: 'HALF_EVEN',
    allowed_purposes: ['indicative', 'billing_estimate', 'reporting'],
    approved_by: null,
    effective_from: null,
  };
}

export function requireFxEnabled() {
  if (!isFeatureEnabled('FX')) throw new ApiError('FEATURE_DISABLED', 'Currency conversion is not enabled');
}

export function currencyCatalog() {
  return {
    catalog_version: CATALOG_VERSION,
    currencies: listCurrencies().filter(c => c.enabled).map(c => ({ code: c.code, numeric: c.numeric, exponent: c.exponent, name: c.name })),
    rate_types: ['DAILY_REFERENCE_BLENDED', 'DAILY_REFERENCE'],
    live_rates: false,
  };
}

/**
 * Display-currency catalogue for the header selector: every current ISO 4217 fiat currency.
 * `reference_rate` says whether the latest accepted daily batch has a quote for it (EUR, the
 * batch base, always does); null when that cannot be read. A currency without one can still be
 * chosen: amounts then stay in their original currency, labelled as unavailable.
 * `finance_catalog` marks the Finance-scoped Release 1 set used by conversion records.
 */
export async function displayCurrencyCatalog(opts: { now?: Date; store?: FxStore } = {}) {
  let quoted: Set<string> | null = null;
  let effectiveDate: string | null = null;
  try {
    const src = defaultPolicy().rate_source_order[0];
    const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
    const batch = await (opts.store ?? fxStore()).latestBatchOnOrBefore(src.provider, src.dataset, BATCH_BASE, today);
    if (batch) {
      quoted = new Set([BATCH_BASE, ...batch.quotes.filter(q => q.status === 'ACCEPTED').map(q => q.quote)]);
      effectiveDate = batch.effective_date;
    }
  } catch {
    quoted = null;
  }
  return {
    catalog_version: DISPLAY_CATALOG_VERSION,
    finance_catalog_version: CATALOG_VERSION,
    currencies: displayCurrencies().map(c => ({
      code: c.code, numeric: c.numeric, exponent: c.exponent, name: c.name,
      finance_catalog: !!getCurrency(c.code),
      reference_rate: quoted ? quoted.has(c.code) : null,
    })),
    reference_rate_date: effectiveDate,
    rate_types: ['DAILY_REFERENCE_BLENDED', 'DAILY_REFERENCE'],
    live_rates: false,
  };
}

export interface ConvertInput {
  amount: unknown;
  from: unknown;
  to: unknown;
  purpose?: unknown;
  as_of?: unknown;
}

const PURPOSES: ConversionPurpose[] = ['indicative', 'reporting', 'billing_estimate', 'budget_planning'];

function todayUtc(now: Date) { return now.toISOString().slice(0, 10); }

/** Daily-reference freshness rules for a rate observed on `date` (throws when unusable). */
function checkFreshness(date: string, now: Date, purpose: string, warnings: string[]): Freshness {
  const f = dailyFreshness(date, now);
  if (f === 'HARD_STALE') {
    throw new ApiError('FX_RATE_UNAVAILABLE', 'The latest daily reference rate is too old for a new calculation', {
      details: { last_effective_date: date, fresh_until: freshUntil(date).toISOString() },
    });
  }
  if (f === 'DELAYED') {
    if (purpose === 'reporting') {
      throw new ApiError('FX_RATE_UNAVAILABLE', 'Reporting normalisation requires a fresh rate or an explicit historical date', {
        details: { last_effective_date: date },
      });
    }
    if (!warnings.includes('RATE_DELAYED')) warnings.push('RATE_DELAYED');
  }
  return f;
}

/** A quote's own observation date (kept in provider_observation_id: provider|dataset|base|quote|date). */
export function observationDateOf(q: { provider_observation_id?: string | null }, fallback: string): string {
  const last = String(q.provider_observation_id ?? '').split('|').pop() ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : fallback;
}

export async function convert(principal: Principal, input: ConvertInput, opts: { now?: Date; store?: FxStore; policy?: FxPolicy } = {}): Promise<ConversionResult> {
  const now = opts.now ?? new Date();
  const store = opts.store ?? fxStore();
  const policy = opts.policy ?? defaultPolicy();

  // ── Validate request ───────────────────────────────────────────────────────
  const fields: Record<string, string> = {};
  const purpose = (input.purpose ?? 'indicative') as ConversionPurpose;
  if (!PURPOSES.includes(purpose)) fields.purpose = 'unsupported';
  const from = getCurrency(input.from);
  const to = getCurrency(input.to);
  if (!from) fields.from = 'unsupported_currency';
  if (!to) fields.to = 'unsupported_currency';

  let asOf: string | null = null;
  if (input.as_of !== undefined && input.as_of !== null && input.as_of !== '') {
    const parsed = Date.parse(`${input.as_of}T00:00:00Z`);
    if (typeof input.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.as_of) || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== input.as_of) {
      fields.as_of = 'must_be_yyyy_mm_dd';
    } else if (input.as_of > todayUtc(now)) {
      fields.as_of = 'future_date_not_allowed';
    } else {
      asOf = input.as_of;
    }
  }

  let amount;
  try {
    // Calculator & estimates: nonnegative. Reporting retains sign (refunds).
    amount = parseCanonicalAmount(input.amount, {
      maxScale: CALC_MAX_SCALE,
      maxAbs: CALC_MAX_ABS,
      allowNegative: purpose === 'reporting',
    });
  } catch (e) {
    const reason = e instanceof AmountParseError ? e.reason : 'FORMAT';
    fields.amount = { FORMAT: 'must_be_canonical_decimal_string', SCALE: 'too_many_decimal_places', MAGNITUDE: 'exceeds_maximum', NEGATIVE: 'must_not_be_negative' }[reason];
  }

  if (Object.keys(fields).length) {
    const code = (fields.from === 'unsupported_currency' || fields.to === 'unsupported_currency') && Object.keys(fields).length <= 2 && !fields.amount
      ? 'UNSUPPORTED_CURRENCY' : 'VALIDATION_FAILED';
    throw new ApiError(code, 'Invalid conversion request', { fields });
  }

  if (!policy.allowed_purposes.includes(purpose)) {
    throw new ApiError('PURPOSE_NOT_PERMITTED',
      purpose === 'budget_planning'
        ? 'Budget planning conversions require a Finance-approved FX policy and an approved rate source'
        : `Purpose ${purpose} is not permitted by the active FX policy`);
  }
  if (purpose === 'reporting' && !isFeatureEnabled('FX_REPORTING')) {
    throw new ApiError('FEATURE_DISABLED', 'Reporting-currency normalisation is not enabled');
  }

  // ── Same currency: exactly 1, no lookup (spec §10) ─────────────────────────
  const warnings: string[] = [];
  let batch: FxBatch | null = null;
  let freshness: Freshness = asOf ? 'HISTORICAL' : 'FRESH';
  const source = policy.rate_source_order[0];

  // A Finance-approved official rate for this exact pair, date and purpose wins
  // over the provider's reference rate; it never replaces the provider record.
  const official = findOfficialRate(from!.code, to!.code, asOf ?? todayUtc(now), purpose);

  if (from!.code !== to!.code && !official) {
    batch = await store.latestBatchOnOrBefore(source.provider, source.dataset, BATCH_BASE, asOf ?? todayUtc(now));
    if (!batch) {
      throw new ApiError('FX_RATE_UNAVAILABLE', asOf ? `No approved rate snapshot on or before ${asOf}` : 'No approved rate snapshot is available');
    }
    if (!asOf) {
      freshness = checkFreshness(batch.effective_date, now, purpose, warnings);
    } else if (batch.effective_date !== asOf) {
      warnings.push('CARRIED_FORWARD_FROM_EARLIER_DATE');
    }
  }

  const resolved = official
    ? { ok: true as const, rate: official.rate, method: (official.inverse ? 'OFFICIAL_INVERSE' : 'OFFICIAL') as 'OFFICIAL' | 'OFFICIAL_INVERSE', snapshotIds: [] as string[] }
    : resolveRate(batch, from!.code, to!.code);
  if (!resolved.ok) {
    const detail = resolved.reason === 'PAIR_NOT_IN_SNAPSHOT' ? { missing: resolved.missing } : { currencies: resolved.currencies };
    throw new ApiError('FX_RATE_UNAVAILABLE', `Rate unavailable (${resolved.reason})`, { details: { reason: resolved.reason, ...detail } });
  }

  // Spec §10/§11: the rate is as old as the oldest quote it uses, and a cross
  // never mixes observation dates (a blended batch may carry quotes observed
  // on earlier days than the batch date).
  let observedOn: string | null = batch && !official ? batch.effective_date : null;
  if (batch && !official) {
    const used = batch.quotes.filter(q => resolved.snapshotIds.includes(q.snapshot_id));
    const dates = [...new Set(used.map(q => observationDateOf(q, batch!.effective_date)))].sort();
    if (dates.length > 1) {
      throw new ApiError('FX_RATE_UNAVAILABLE', 'The quotes for this pair were observed on different dates and cannot be combined', {
        details: { reason: 'MIXED_OBSERVATION_DATES', observation_dates: dates },
      });
    }
    if (dates[0] && dates[0] !== batch.effective_date) {
      observedOn = dates[0];
      warnings.push('QUOTE_OBSERVED_BEFORE_BATCH_DATE');
      if (!asOf) freshness = checkFreshness(observedOn, now, purpose, warnings);
    }
  }

  const computed = applyRate(amount!, resolved.rate, to!.exponent, policy.rounding);
  if (batch?.rate_type === 'DAILY_REFERENCE_BLENDED') warnings.push('BLENDED_DAILY_REFERENCE');
  if (policy.status !== 'ACTIVE') warnings.push('POLICY_NOT_APPROVED');

  const result: ConversionResult = {
    conversion_id: randomUUID(),
    amount: input.amount as string,
    from: from!.code,
    to: to!.code,
    purpose,
    rate: computed.rate,
    raw: computed.raw,
    result: computed.result,
    result_exponent: to!.exponent,
    method: resolved.method,
    snapshotIds: resolved.snapshotIds,
    batchId: batch?.batch_id ?? null,
    provider: official ? official.entry.source : batch?.provider ?? null,
    dataset: official ? 'FINANCE_APPROVED' : batch?.dataset ?? null,
    rateType: official ? 'OFFICIAL_FINANCE_APPROVED' : batch?.rate_type ?? null,
    asOf: official ? official.entry.effective_from : observedOn,
    retrievedAt: official ? official.entry.approved_at : batch?.retrieved_at ?? null,
    freshness,
    policyVersion: policy.policy_version,
    rounding: policy.rounding,
    indicative: true,
    certified: false,
    warnings,
    catalogVersion: CATALOG_VERSION,
    ...(official ? { officialRate: {
      id: official.entry.id, version: officialRates().version ?? '', source: official.entry.source, reference: official.entry.reference,
      approved_at: official.entry.approved_at, effective_from: official.entry.effective_from, expires_at: official.entry.expires_at,
    } } : {}),
  };

  await store.insertConversion({ ...result, workspace_id: principal.workspaceId, actor_id: principal.userId, created_at: now.toISOString() });
  await emitEvidence({
    event_type: 'fx.conversion.completed',
    workspace_id: principal.workspaceId,
    actor_id: principal.userId,
    actor_role: principal.role,
    object_type: 'fx_conversion',
    object_id: result.conversion_id,
    // Minimal metadata: no amounts (financial data stays in the tenant-scoped record).
    metadata: { from: result.from, to: result.to, purpose, method: result.method, batch_id: result.batchId, official_rate_id: result.officialRate?.id ?? null, freshness, policy_version: result.policyVersion },
  });
  return result;
}

/** The caller's own recent conversions (newest first, at most 50). Amounts are the caller's own data. */
export async function listMyConversions(principal: Principal, limit: unknown, store: FxStore = fxStore()) {
  const raw = typeof limit === 'string' ? limit.trim() : limit;
  const parsedLimit = raw === undefined || raw === null || raw === '' ? NaN : Number(raw);
  const n = Math.min(50, Math.max(1, Number.isInteger(parsedLimit) ? parsedLimit : 20));
  const rows = await store.listConversions(principal.workspaceId, n, principal.userId).catch(() => {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Conversion history is temporarily unavailable', { retryable: true });
  });
  return rows.map(r => ({
    conversion_id: r.conversion_id, created_at: r.created_at, purpose: r.purpose, amount: r.amount, from: r.from, to: r.to,
    rate: r.rate, result: r.result, result_exponent: r.result_exponent, method: r.method, freshness: r.freshness,
    official_rate_id: r.officialRate?.id ?? null,
  }));
}
