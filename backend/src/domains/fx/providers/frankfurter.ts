/**
 * Frankfurter v2 adapter (https://frankfurter.dev, MIT-licensed, self-hostable).
 *
 * Two modes:
 *  - dataset 'BLENDED' : /v2/rates — Frankfurter's consensus rate across many
 *    central banks (outlier screening, recency weighting, pegs, rounding).
 *    Broadest coverage, but it is a computed composite of observations that may
 *    be several days old, rounded to ~5 significant figures.
 *  - dataset '<KEY>'   : /v2/providers/<KEY>/rates — a single official source
 *    (e.g. ECB). Clearer provenance, narrower coverage.
 *
 * These are DAILY REFERENCE rates. They are never presented as live/market rates.
 * Point FX_FRANKFURTER_BASE_URL at a self-hosted instance for production use.
 *
 * Rate values are extracted from the raw JSON text as strings, so they never
 * pass through a JS float.
 */
import type { FxProviderAdapter, ProviderBatch, ProviderQuote } from './types';
import { ProviderError } from './types';
import { parseProviderRate, toPlain } from '../money';

const DEFAULT_BASE_URL = 'https://api.frankfurter.dev';

/** Quote every JSON `"rate": <number>` so JSON.parse keeps the exact digits. */
export function preserveRateDigits(rawJson: string): string {
  return rawJson.replace(/"rate"\s*:\s*(-?[0-9][0-9.eE+-]*)/g, '"rate":"$1"');
}

interface RawRow {
  date?: unknown;
  base?: unknown;
  quote?: unknown;
  rate?: unknown;
  providers?: Array<{ key?: unknown; date?: unknown; rate?: unknown; excluded?: unknown }>;
}

export function parseFrankfurterRows(rawJson: string, expectedBase: string): { effective_date: string; quotes: ProviderQuote[] } {
  let rows: unknown;
  try {
    rows = JSON.parse(preserveRateDigits(rawJson));
  } catch {
    throw new ProviderError('Frankfurter returned malformed JSON', false);
  }
  if (!Array.isArray(rows)) throw new ProviderError('Frankfurter response is not an array', false);

  const quotes: ProviderQuote[] = [];
  const dates = new Set<string>();
  for (const r of rows as RawRow[]) {
    if (typeof r.base !== 'string' || r.base !== expectedBase) throw new ProviderError(`Unexpected base ${String(r.base)}`, false);
    if (typeof r.quote !== 'string' || !/^[A-Z]{3}$/.test(r.quote)) continue;
    if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) throw new ProviderError('Missing/invalid date', false);
    const rate = parseProviderRate(r.rate);
    if (!rate) throw new ProviderError(`Invalid rate for ${r.quote}`, false);
    dates.add(r.date);
    quotes.push({
      quote: r.quote,
      rate: toPlain(rate),
      observation_date: r.date,
      contributing_providers: Array.isArray(r.providers)
        ? r.providers
            .filter(p => typeof p.key === 'string')
            .map(p => ({ key: String(p.key), date: String(p.date ?? ''), ...(p.excluded === true ? { excluded: true } : {}) }))
        : undefined,
    });
  }
  if (!quotes.length) throw new ProviderError('Frankfurter returned no usable quotes', false);
  // The batch date is the latest publication date present; per-quote dates are kept.
  const sortedDates = [...dates].sort();
  const effective_date = sortedDates[sortedDates.length - 1];
  return { effective_date, quotes };
}

export interface FrankfurterOptions {
  baseUrl?: string;
  dataset?: string;               // 'BLENDED' (default) or a provider key such as 'ECB'
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class FrankfurterAdapter implements FxProviderAdapter {
  readonly provider = 'FRANKFURTER';
  readonly dataset: string;
  readonly rateType;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: FrankfurterOptions = {}) {
    this.dataset = (opts.dataset || 'BLENDED').toUpperCase();
    this.rateType = this.dataset === 'BLENDED' ? 'DAILY_REFERENCE_BLENDED' as const : 'DAILY_REFERENCE' as const;
    this.baseUrl = (opts.baseUrl || process.env.FX_FRANKFURTER_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
    if (!/^https:\/\//.test(this.baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(this.baseUrl)) {
      throw new Error('FX_FRANKFURTER_BASE_URL must be https (or http://localhost for a local self-hosted instance)');
    }
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  }

  private url(base: string, quotes: string[], date?: string): string {
    const path = this.dataset === 'BLENDED' ? '/v2/rates' : `/v2/providers/${encodeURIComponent(this.dataset)}/rates`;
    const qs = new URLSearchParams({ base });
    // Frankfurter rejects the WHOLE request (HTTP 422) if any listed code is one it does not
    // publish, so the full ISO list cannot be named; an empty list fetches everything it has.
    if (quotes.length) qs.set('quotes', quotes.join(','));
    if (date) qs.set('date', date);
    if (this.dataset === 'BLENDED') qs.set('expand', 'providers');
    return `${this.baseUrl}${path}?${qs.toString()}`;
  }

  async fetchBatch(args: { base: string; quotes: string[]; date?: string }): Promise<ProviderBatch> {
    const url = this.url(args.base, args.quotes, args.date);
    let attempt = 0;
    for (;;) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      try {
        const res = await this.fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers.get('retry-after'));
          throw Object.assign(new ProviderError(`Frankfurter HTTP ${res.status}`, true, res.status), { retryAfter });
        }
        if (!res.ok) throw new ProviderError(`Frankfurter HTTP ${res.status}`, false, res.status);
        const text = await res.text();
        const { effective_date, quotes } = parseFrankfurterRows(text, args.base);
        return { provider: this.provider, dataset: this.dataset, rate_type: this.rateType, base: args.base, effective_date, quotes };
      } catch (err: any) {
        const transient = err?.name === 'AbortError' || err instanceof TypeError || (err instanceof ProviderError && err.transient);
        if (!transient || attempt >= this.maxRetries) {
          if (err instanceof ProviderError) throw err;
          throw new ProviderError(err?.name === 'AbortError' ? 'Frankfurter request timed out' : 'Frankfurter request failed', true);
        }
        attempt += 1;
        const retryAfterMs = Number.isFinite(err?.retryAfter) && err.retryAfter > 0 ? Math.min(err.retryAfter, 60) * 1000 : 0;
        const backoff = Math.min(8000, 500 * 2 ** attempt);
        await this.sleep(Math.max(retryAfterMs, backoff / 2 + Math.random() * (backoff / 2)));
      } finally {
        clearTimeout(timer);
      }
    }
  }
}
