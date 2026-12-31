/**
 * Deterministic currency conversion (spec §10). Pure functions — no I/O.
 *
 * Rate convention: R(A→B) = units of B per 1 unit of A; target = amount × R.
 *  - same currency  → exactly 1, no lookup
 *  - A is base      → DIRECT   R = Q(B)
 *  - B is base      → INVERSE  R = 1 / Q(A)
 *  - otherwise      → CROSS    R = Q(B) / Q(A)   (both from the SAME batch)
 * where Q(X) = units of X per 1 base unit in one atomic snapshot batch.
 * Providers, as-of times and rate types are never mixed in one calculation.
 */
import { D, Dec, quantiseRate, roundToMinor, toPlain, RoundingMethod } from './money';
import type { ConversionMethod, FxBatch } from './types';

export type RateFailure =
  | { ok: false; reason: 'PAIR_NOT_IN_SNAPSHOT'; missing: string[] }
  | { ok: false; reason: 'RATE_QUARANTINED'; currencies: string[] }
  | { ok: false; reason: 'INVALID_RATE'; currencies: string[] };

export type RateSuccess = { ok: true; rate: Dec; method: ConversionMethod; snapshotIds: string[] };

export function resolveRate(batch: FxBatch | null, from: string, to: string): RateSuccess | RateFailure {
  if (from === to) return { ok: true, rate: new D(1), method: 'SAME_CURRENCY', snapshotIds: [] };
  if (!batch) return { ok: false, reason: 'PAIR_NOT_IN_SNAPSHOT', missing: [from, to] };

  const lookup = (code: string) => batch.quotes.find(q => q.quote === code);
  const needed = [from, to].filter(c => c !== batch.base);
  const quotes = needed.map(c => ({ code: c, q: lookup(c) }));

  const missing = quotes.filter(x => !x.q).map(x => x.code);
  if (missing.length) return { ok: false, reason: 'PAIR_NOT_IN_SNAPSHOT', missing };

  const quarantined = quotes.filter(x => x.q!.status !== 'ACCEPTED').map(x => x.code);
  if (quarantined.length) return { ok: false, reason: 'RATE_QUARANTINED', currencies: quarantined };

  const q = (code: string): Dec | null => {
    if (code === batch.base) return new D(1);
    const v = new D(lookup(code)!.rate);
    return v.isFinite() && v.greaterThan(0) ? v : null;
  };
  const qFrom = q(from);
  const qTo = q(to);
  const invalid = [[from, qFrom], [to, qTo]].filter(([, v]) => v === null).map(([c]) => c as string);
  if (invalid.length) return { ok: false, reason: 'INVALID_RATE', currencies: invalid };

  const snapshotIds = quotes.map(x => x.q!.snapshot_id);
  let rate: Dec;
  let method: ConversionMethod;
  if (from === batch.base) { rate = qTo!; method = 'DIRECT'; }
  else if (to === batch.base) { rate = new D(1).dividedBy(qFrom!); method = 'INVERSE'; }
  else { rate = qTo!.dividedBy(qFrom!); method = 'CROSS'; }

  // Quantise once; the SAME quantised rate is recorded and used, so any
  // result can be reproduced exactly from the stored record.
  return { ok: true, rate: quantiseRate(rate), method, snapshotIds };
}

export interface Computed {
  rate: string;     // plain decimal, ≤ 18 dp
  raw: string;      // exact product amount × rate (unrounded)
  result: string;   // rounded to the target currency's minor units
}

export function applyRate(amount: Dec, rate: Dec, targetExponent: number, rounding: RoundingMethod): Computed {
  const raw = amount.times(rate);
  return {
    rate: toPlain(rate),
    raw: toPlain(raw),
    result: roundToMinor(raw, targetExponent, rounding),
  };
}

/**
 * Aggregate already-converted rows: sum UNROUNDED raw values, round once at
 * presentation (spec §10 — never sum rounded rows).
 */
export function sumRaw(raws: string[], targetExponent: number, rounding: RoundingMethod): { raw: string; result: string } {
  const total = raws.reduce((acc, r) => acc.plus(new D(r)), new D(0));
  return { raw: toPlain(total), result: roundToMinor(total, targetExponent, rounding) };
}
