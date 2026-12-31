/**
 * Money display helpers (spec §09). Amounts travel as canonical decimal
 * strings; we never convert them to JS numbers. Rounding to the currency's
 * minor unit is done with decimal.js (HALF_EVEN), and Intl.NumberFormat is
 * given the string so no binary floating point is involved in formatting.
 */
import { ISO4217_ROWS } from "./iso4217.data";
import Decimal from "decimal.js";

const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });

const CANONICAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

export type AmountCheck =
  | { ok: true; value: string }
  | { ok: false; reason: "EMPTY" | "FORMAT" | "SCALE" | "MAGNITUDE" | "NEGATIVE" };

/**
 * Validate user input for an amount field. Accepts only a dot decimal separator
 * and no grouping (locale-aware parsing is deliberately out of scope: "1,234"
 * means different things in different locales, so we reject it instead of guessing).
 */
export function checkAmountInput(raw: string, opts: { maxScale?: number; allowNegative?: boolean } = {}): AmountCheck {
  const s = raw.trim();
  if (!s) return { ok: false, reason: "EMPTY" };
  // Normalise leading zeros / a bare leading dot the user may type ("007", ".5").
  const norm = s.startsWith(".") ? `0${s}` : s.replace(/^(-?)0+(?=\d)/, "$1");
  if (!CANONICAL.test(norm)) return { ok: false, reason: "FORMAT" };
  const scale = norm.includes(".") ? norm.split(".")[1].length : 0;
  if (scale > (opts.maxScale ?? 6)) return { ok: false, reason: "SCALE" };
  const d = new D(norm);
  if (d.isNegative() && !d.isZero() && !opts.allowNegative) return { ok: false, reason: "NEGATIVE" };
  if (d.abs().greaterThan("1e15")) return { ok: false, reason: "MAGNITUDE" };
  return { ok: true, value: norm };
}

export function roundToMinor(value: string, exponent: number): string {
  return new D(value).toDecimalPlaces(exponent, Decimal.ROUND_HALF_EVEN).toFixed(exponent);
}

/**
 * Format a decimal-string amount for display. Rounds to the currency exponent
 * first (HALF_EVEN), then lets Intl apply grouping/symbol/digits for `locale`.
 */
export function formatMoney(value: string, currency: string, exponent: number, locale = "en-US"): string {
  const rounded = roundToMinor(value, exponent);
  const nf = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
    currencyDisplay: "narrowSymbol",
  });
  // Intl.NumberFormat accepts decimal strings exactly (ECMA-402 NumberFormat v3).
  return nf.format(rounded as unknown as number);
}

/**
 * Localised currency name from the runtime's CLDR data (Intl.DisplayNames), e.g.
 * INR → "roupie indienne" (fr-FR) or "भारतीय रुपया" (hi-IN). Display only: the ISO code
 * stays the identifier. Falls back to the ISO 4217 English name when the runtime has
 * no data for the locale or code.
 */
export function currencyDisplayName(code: string, locale: string, fallback: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: "currency", fallback: "none" }).of(code);
    return name && name !== code ? name : fallback;
  } catch {
    return fallback;
  }
}

/** Format an exchange rate for display without inventing precision. */
export function formatRate(rate: string, locale = "en-US", maxSig = 10): string {
  const d = new D(rate).toSignificantDigits(maxSig, Decimal.ROUND_HALF_EVEN);
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 20, maximumSignificantDigits: maxSig });
  return nf.format(d.toFixed() as unknown as number);
}

const ISO_EXPONENT = new Map(
  ISO4217_ROWS.filter((r) => r.exponent !== null).map((r) => [r.code, r.exponent as number]),
);

/**
 * ISO 4217 minor-unit exponent. The official ISO 4217 list (iso4217.data.ts) is authoritative:
 * runtime CLDR data differs for 16 currencies (e.g. IQD 3 vs 0, IDR/HUF/COP/PKR 2 vs 0), so Intl
 * is only a fallback for codes the ISO list does not have (fallback 2).
 */
export function currencyExponent(currency: string): number {
  const iso = ISO_EXPONENT.get(currency);
  if (iso !== undefined) return iso;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Utilisation percentage from decimal strings, capped at 100, one decimal place. */
export function utilisationPct(spend: string, budget: string): string | null {
  const b = new D(budget);
  if (b.lte(0)) return null;
  const pct = D.min(new D(spend).div(b).times(100), 100);
  return pct.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
}

export function subtractDecimal(a: string, b: string): string {
  return new D(a).minus(b).toFixed();
}
