/**
 * Decimal arithmetic for currency (spec §10).
 *
 * - Uses an isolated decimal.js constructor (60 significant digits, never the
 *   global Decimal config) so other code cannot change our precision/rounding.
 * - All API values are canonical decimal STRINGS; never JS floats.
 */
import Decimal from 'decimal.js';

export const D = Decimal.clone({
  precision: 60,                       // ≥ 50-digit intermediate precision
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -100,
  toExpPos: 100,
});
export type Dec = InstanceType<typeof D>;

export type RoundingMethod = 'HALF_EVEN' | 'HALF_UP';

const ROUNDING: Record<RoundingMethod, Decimal.Rounding> = {
  HALF_EVEN: Decimal.ROUND_HALF_EVEN,
  HALF_UP: Decimal.ROUND_HALF_UP,
};

/** Canonical API amount: optional '-', digits, optional '.digits'. No '+', exponent, spaces or separators. */
const CANONICAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

export interface ParseAmountOptions {
  maxScale: number;           // maximum fractional digits accepted (reject, never truncate)
  maxAbs?: string;            // maximum absolute magnitude, inclusive
  allowNegative: boolean;
}

export class AmountParseError extends Error {
  constructor(readonly reason: 'FORMAT' | 'SCALE' | 'MAGNITUDE' | 'NEGATIVE') {
    super(reason);
  }
}

export function parseCanonicalAmount(input: unknown, opts: ParseAmountOptions): Dec {
  if (typeof input !== 'string' || !CANONICAL.test(input)) throw new AmountParseError('FORMAT');
  if (input === '-0' || /^-0\.0*$/.test(input)) throw new AmountParseError('FORMAT');
  const frac = input.split('.')[1];
  if (frac && frac.length > opts.maxScale) throw new AmountParseError('SCALE');
  const value = new D(input);
  if (!opts.allowNegative && value.isNegative()) throw new AmountParseError('NEGATIVE');
  if (opts.maxAbs && value.abs().greaterThan(new D(opts.maxAbs))) throw new AmountParseError('MAGNITUDE');
  return value;
}

/** Parse a provider rate (may arrive in exponent form). Must be finite and strictly positive. */
export function parseProviderRate(input: unknown): Dec | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const s = String(input).trim();
  if (!/^[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$/.test(s)) return null;
  let v: Dec;
  try { v = new D(s); } catch { return null; }
  if (!v.isFinite() || v.lessThanOrEqualTo(0)) return null;
  return v;
}

/** Plain (non-exponent) string with trailing fractional zeros trimmed. */
export function toPlain(v: Dec): string {
  const s = v.toFixed();
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Round to a currency's minor-unit exponent and render with exactly that many digits. */
export function roundToMinor(v: Dec, exponent: number, method: RoundingMethod): string {
  const mode = ROUNDING[method];
  // An unknown method (e.g. a mistyped Finance policy value) must not silently
  // fall back to the library default.
  if (mode === undefined) throw new Error(`Unsupported rounding method: ${String(method)}`);
  // Bounded by the amount persistence scale, decimal(38,12).
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 12) throw new Error(`Unsupported minor-unit exponent: ${exponent}`);
  return v.toDecimalPlaces(exponent, mode).toFixed(exponent);
}

/** Quantise a rate to the persistence scale (decimal(38,18)). */
export const RATE_SCALE = 18;
export function quantiseRate(v: Dec): Dec {
  return v.toDecimalPlaces(RATE_SCALE, Decimal.ROUND_HALF_EVEN);
}
