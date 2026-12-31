/**
 * Finance-approved official rates (e.g. currency pegs) — spec §09, §11.
 *
 * The platform ships NO official rate values. Finance supplies them through a
 * change-controlled JSON file named by FX_OFFICIAL_RATES_FILE. Each entry must
 * carry its source and reference, a proposer and a different approver, an
 * effective date and an expiry (spec §11: overrides need a Finance proposer,
 * an independent approver, reason/evidence, scope, effective window and
 * expiry). Provider records are never replaced: an official entry is applied
 * only to conversions whose purpose it lists, and every result names it.
 *
 * Fail closed: if the file is missing, unreadable or any entry is invalid,
 * NO official rate is used (all conversions fall back to the provider's daily
 * reference rate, which is never labelled official) and the status says why.
 */
import { readFileSync } from 'fs';
import { getCurrency } from './currencyCatalog';
import { D, parseProviderRate, quantiseRate, type Dec } from './money';
import type { ConversionPurpose } from './types';

const PURPOSES: ConversionPurpose[] = ['indicative', 'reporting', 'billing_estimate', 'budget_planning'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface OfficialRateEntry {
  id: string;
  base: string;            // R = units of `quote` per 1 `base`
  quote: string;
  rate: string;            // canonical decimal string, > 0
  source: string;          // e.g. issuing central bank
  reference: string;       // document id or URL Finance relied on
  purposes: ConversionPurpose[];
  proposed_by: string;
  approved_by: string;     // must differ from proposed_by
  approved_at: string;     // ISO timestamp
  effective_from: string;  // YYYY-MM-DD, inclusive
  expires_at: string;      // YYYY-MM-DD, exclusive
}

export interface OfficialRatesState {
  status: 'NONE_CONFIGURED' | 'LOADED' | 'INVALID';
  version: string | null;
  entries: OfficialRateEntry[];
  errors: string[];
}

export function validateOfficialRates(doc: unknown): OfficialRatesState {
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { status: 'INVALID', version: null, entries: [], errors: ['document must be an object'] };
  const { version, entries } = doc as { version?: unknown; entries?: unknown };
  if (typeof version !== 'string' || !version.trim()) errors.push('version is required');
  if (!Array.isArray(entries)) return { status: 'INVALID', version: null, entries: [], errors: [...errors, 'entries must be an array'] };

  const out: OfficialRateEntry[] = [];
  const ids = new Set<string>();
  entries.forEach((raw, i) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const at = `entries[${i}]`;
    const str = (k: string) => (typeof e[k] === 'string' && (e[k] as string).trim() ? (e[k] as string).trim() : null);
    for (const k of ['id', 'base', 'quote', 'rate', 'source', 'reference', 'proposed_by', 'approved_by', 'approved_at', 'effective_from', 'expires_at']) {
      if (!str(k)) errors.push(`${at}.${k} is required`);
    }
    const id = str('id');
    if (id && ids.has(id)) errors.push(`${at}.id ${id} is duplicated`);
    if (id) ids.add(id);
    const base = getCurrency(e.base), quote = getCurrency(e.quote);
    if (str('base') && !base) errors.push(`${at}.base is not a supported currency`);
    if (str('quote') && !quote) errors.push(`${at}.quote is not a supported currency`);
    if (base && quote && base.code === quote.code) errors.push(`${at}: base and quote must differ`);
    if (str('rate') && (!/^[0-9]+(\.[0-9]+)?$/.test(str('rate')!) || !parseProviderRate(e.rate))) errors.push(`${at}.rate must be a positive plain decimal string`);
    if (str('proposed_by') && str('proposed_by') === str('approved_by')) errors.push(`${at}: approver must differ from proposer`);
    if (str('approved_at') && Number.isNaN(Date.parse(str('approved_at')!))) errors.push(`${at}.approved_at is not a timestamp`);
    const from = str('effective_from'), to = str('expires_at');
    if (from && !DATE.test(from)) errors.push(`${at}.effective_from must be YYYY-MM-DD`);
    if (to && !DATE.test(to)) errors.push(`${at}.expires_at must be YYYY-MM-DD`);
    if (from && to && DATE.test(from) && DATE.test(to) && to <= from) errors.push(`${at}: expires_at must be after effective_from`);
    const purposes = Array.isArray(e.purposes) ? e.purposes : null;
    if (!purposes || !purposes.length || purposes.some(p => !PURPOSES.includes(p as ConversionPurpose))) errors.push(`${at}.purposes must be a non-empty list of ${PURPOSES.join(', ')}`);
    if (base && quote) {
      out.push({
        id: id ?? '', base: base.code, quote: quote.code, rate: str('rate') ?? '', source: str('source') ?? '', reference: str('reference') ?? '',
        purposes: (purposes ?? []) as ConversionPurpose[], proposed_by: str('proposed_by') ?? '', approved_by: str('approved_by') ?? '',
        approved_at: str('approved_at') ?? '', effective_from: from ?? '', expires_at: to ?? '',
      });
    }
  });

  // No two entries for the same pair (either direction) may overlap in time.
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i], b = out[j];
    const samePair = (a.base === b.base && a.quote === b.quote) || (a.base === b.quote && a.quote === b.base);
    if (samePair && a.effective_from < b.expires_at && b.effective_from < a.expires_at) errors.push(`entries ${a.id} and ${b.id} overlap for ${a.base}/${a.quote}`);
  }

  if (errors.length) return { status: 'INVALID', version: typeof version === 'string' ? version : null, entries: [], errors };
  return { status: 'LOADED', version: version as string, entries: out, errors: [] };
}

let cache: { file: string | undefined; state: OfficialRatesState } | null = null;

/** Current official-rates state. The file is read once per path (restart or path change to reload). */
export function officialRates(): OfficialRatesState {
  const file = process.env.FX_OFFICIAL_RATES_FILE || undefined;
  if (cache && cache.file === file) return cache.state;
  let state: OfficialRatesState;
  if (!file) state = { status: 'NONE_CONFIGURED', version: null, entries: [], errors: [] };
  else {
    try { state = validateOfficialRates(JSON.parse(readFileSync(file, 'utf8'))); }
    catch (err) { state = { status: 'INVALID', version: null, entries: [], errors: [`file could not be read or parsed: ${err instanceof Error ? err.name : 'error'}`] }; }
    if (state.status === 'INVALID') console.error('[fx] official rates file rejected; no official rate will be used', { errors: state.errors.slice(0, 10) });
  }
  cache = { file, state };
  return state;
}

export function __resetOfficialRatesForTests() { cache = null; }

export type OfficialMatch = { entry: OfficialRateEntry; rate: Dec; inverse: boolean };

/** The active official rate for from→to on `date` and `purpose`, if Finance approved one. */
export function findOfficialRate(from: string, to: string, date: string, purpose: ConversionPurpose, state = officialRates()): OfficialMatch | null {
  if (state.status !== 'LOADED' || from === to) return null;
  for (const e of state.entries) {
    if (!e.purposes.includes(purpose) || date < e.effective_from || date >= e.expires_at) continue;
    if (e.base === from && e.quote === to) return { entry: e, rate: quantiseRate(new D(e.rate)), inverse: false };
    if (e.base === to && e.quote === from) return { entry: e, rate: quantiseRate(new D(1).dividedBy(new D(e.rate))), inverse: true };
  }
  return null;
}
