/**
 * LOCAL DEVELOPMENT ONLY: display-currency rates without the Zoiko Vertex backend.
 *
 * Used when the UI flag is on but the configured API does not serve the i18n/FX routes
 * (for example a local frontend pointed at an API that predates them). Rates are the
 * European Central Bank's euro foreign exchange reference rates, fetched from Frankfurter
 * (the provider the backend's governed ingestion already uses), and nothing else:
 *   - never invented, never hard-coded, never "live": daily reference rates, dated;
 *   - indicative and for display only: stored amounts are never converted or written;
 *   - refused when the data is older than MAX_AGE_DAYS;
 *   - off unless NEXT_PUBLIC_FX_LOCAL_REFERENCE=true, and always off in production builds.
 *
 * Arithmetic is Decimal only; upstream digits are kept as strings (never a JS float).
 */
import Decimal from "decimal.js";
import type { DisplayRates } from "./client";
import { currencyExponent } from "./money";
import { isIsoDisplayCurrency } from "./iso4217";

export const LOCAL_FX_UPSTREAM = "https://api.frankfurter.dev/v2/providers/ECB/rates?base=EUR";
export const LOCAL_FX_ROUTE = "/api/i18nfx-local/display-rates";
export const LOCAL_FX_STORAGE_KEY = "zv_display_currency_local";
export const LOCAL_FX_PROVIDER = "ECB via Frankfurter (local development)";
/** ECB publishes on TARGET working days; allow long weekends and holidays, refuse older data. */
export const MAX_AGE_DAYS = 7;
export const FRESH_DAYS = 4;

export function localFxReferenceEnabled(): boolean {
  return process.env.NEXT_PUBLIC_FX_LOCAL_REFERENCE === "true" && process.env.NODE_ENV !== "production";
}

export interface EcbReference {
  date: string;
  /** EUR → quote, as exact decimal strings; includes EUR = "1". */
  quotes: Record<string, string>;
}

/** Parse the Frankfurter ECB response, keeping the rate digits exactly. Throws on anything unexpected. */
export function parseEcbReference(rawJson: string): EcbReference {
  const quoted = rawJson.replace(/"rate"\s*:\s*(-?[0-9][0-9.eE+-]*)/g, '"rate":"$1"');
  const rows = JSON.parse(quoted) as Array<{ date?: unknown; base?: unknown; quote?: unknown; rate?: unknown }>;
  if (!Array.isArray(rows) || !rows.length) throw new Error("ECB reference: empty response");
  const quotes: Record<string, string> = { EUR: "1" };
  const dates = new Set<string>();
  for (const r of rows) {
    if (r.base !== "EUR") throw new Error(`ECB reference: unexpected base ${String(r.base)}`);
    if (typeof r.quote !== "string" || !/^[A-Z]{3}$/.test(r.quote)) continue;
    if (typeof r.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) throw new Error("ECB reference: invalid date");
    if (typeof r.rate !== "string" || !/^[0-9]+(\.[0-9]+)?$/.test(r.rate)) throw new Error(`ECB reference: invalid rate for ${r.quote}`);
    const d = new Decimal(r.rate);
    if (!d.isFinite() || d.lte(0)) throw new Error(`ECB reference: non-positive rate for ${r.quote}`);
    quotes[r.quote] = d.toString();
    dates.add(r.date);
  }
  if (dates.size !== 1) throw new Error("ECB reference: mixed or missing dates");
  return { date: [...dates][0], quotes };
}

function ageDays(date: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

const D = Decimal.clone({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN });

/**
 * Rates INTO `to` for every ECB currency (1 FROM = rate TO), in the shape the backend's
 * GET /fx/display-rates returns. `to` may be any current ISO 4217 fiat currency; when the ECB
 * does not publish it, every source is listed as unavailable. Returns null for a non-ISO/non-fiat
 * code or data that is too old.
 */
export function buildLocalDisplayRates(ref: EcbReference, to: string, retrievedAt: string, now = new Date()): DisplayRates | null {
  if (!isIsoDisplayCurrency(to)) return null;
  const age = ageDays(ref.date, now);
  if (age > MAX_AGE_DAYS || age < -1) return null;
  const rates: DisplayRates["rates"] = {};
  const unavailable: DisplayRates["unavailable"] = {};
  // A display currency the ECB does not publish: nothing can be converted into it. Every source
  // is reported as unavailable and pages keep the original amounts (no rate is ever guessed).
  const qToS = ref.quotes[to];
  for (const [from, qFromS] of Object.entries(ref.quotes)) {
    if (from === to) continue;
    if (!qToS) { unavailable[from] = "PAIR_NOT_IN_SNAPSHOT"; continue; }
    const qTo = new D(qToS);
    const rate = qTo.div(new D(qFromS)).toSignificantDigits(12);
    rates[from] = {
      rate: rate.toString(),
      method: from === "EUR" ? "DIRECT" : to === "EUR" ? "INVERSE" : "CROSS",
      observed_on: ref.date,
      status: "INDICATIVE",
    };
  }
  return {
    to,
    to_exponent: currencyExponent(to),
    purpose: "display",
    provider: LOCAL_FX_PROVIDER,
    dataset: "ECB",
    rate_type: "DAILY_REFERENCE",
    effective_date: ref.date,
    retrieved_at: retrievedAt,
    freshness: age <= FRESH_DAYS ? "FRESH" : "STALE",
    fresh_until: null,
    policy_version: "local-dev-reference",
    indicative: true,
    certified: false,
    live_rates: false,
    warnings: ["LOCAL_DEV_REFERENCE_NOT_GOVERNED"],
    rates,
    unavailable,
  };
}
