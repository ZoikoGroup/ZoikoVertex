/**
 * Native-currency totals (spec rule: "no aggregate across mixed currencies
 * without normalisation"). Groups monetary values by their own currency using
 * decimal arithmetic and never adds amounts of different currencies together.
 *
 * Read-only helper: it only summarises values it is given; it never writes,
 * converts or changes stored financial records.
 */
import { D, toPlain } from './money';

export interface NativeTotal {
  currency: string;
  /** Decimal strings, exact (no float accumulation). */
  sums: Record<string, string>;
  count: number;
}

export interface NativeTotalsResult {
  by_currency: NativeTotal[];
  currencies: string[];
  mixed_currency: boolean;
  /** Rows whose currency was missing and took the caller's default. */
  currency_defaulted: number;
  /** Values that were present but not valid decimals (left out of the sums). */
  invalid_values: number;
}

const DECIMAL_RE = /^-?(0|[1-9][0-9]*|[0-9]+)(\.[0-9]+)?$/;

function toDecimal(v: unknown): InstanceType<typeof D> | null | 'INVALID' {
  if (v === null || v === undefined || v === '') return null;
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v).trim();
  if (!DECIMAL_RE.test(s)) return 'INVALID';
  return new D(s);
}

export function nativeTotals<T>(
  rows: T[],
  currencyOf: (row: T) => string | null | undefined,
  fields: Record<string, (row: T) => unknown>,
  opts: { defaultCurrency?: string } = {},
): NativeTotalsResult {
  const groups = new Map<string, { sums: Record<string, InstanceType<typeof D>>; count: number }>();
  let defaulted = 0;
  let invalid = 0;
  for (const row of rows) {
    let cur = (currencyOf(row) ?? '').trim().toUpperCase();
    if (!cur) {
      if (!opts.defaultCurrency) continue;
      cur = opts.defaultCurrency;
      defaulted++;
    }
    let g = groups.get(cur);
    if (!g) {
      g = { sums: Object.fromEntries(Object.keys(fields).map(k => [k, new D(0)])), count: 0 };
      groups.set(cur, g);
    }
    g.count++;
    for (const [k, get] of Object.entries(fields)) {
      const d = toDecimal(get(row));
      if (d === 'INVALID') { invalid++; continue; }
      if (d) g.sums[k] = g.sums[k].plus(d);
    }
  }
  const by_currency = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, g]) => ({
      currency,
      count: g.count,
      sums: Object.fromEntries(Object.entries(g.sums).map(([k, v]) => [k, toPlain(v)])),
    }));
  return {
    by_currency,
    currencies: by_currency.map(g => g.currency),
    mixed_currency: by_currency.length > 1,
    currency_defaulted: defaulted,
    invalid_values: invalid,
  };
}
