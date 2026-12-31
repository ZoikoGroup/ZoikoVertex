/**
 * ISO 4217 DISPLAY-currency registry: every current fiat currency in the official ISO 4217
 * List One (generated into iso4217.data.ts by backend/scripts/gen-iso4217.mjs; never edited
 * by hand). Funds (BOV, CLF, USN …) and special codes (metals, XDR, test/no-currency codes)
 * are not offered.
 *
 * Scope: presentation only — the header currency selector, saved display preferences and
 * /fx/display-rates. Finance paths (conversion records, budget tiers, campaign spend minor
 * units, official rates) keep using the Finance-scoped Release 1 catalogue in
 * currencyCatalog.ts, so widening this list changes no financial behaviour.
 * Minor units always come from ISO 4217, never from CLDR/Intl defaults.
 */
import { ISO4217_PUBLISHED, ISO4217_ROWS } from './iso4217.data';

export const DISPLAY_CATALOG_VERSION = `iso4217-list-one-${ISO4217_PUBLISHED}`;

export interface DisplayCurrencyRef { code: string; numeric: string; exponent: number; name: string }

const FIAT = new Map<string, DisplayCurrencyRef>(
  ISO4217_ROWS.filter(r => r.kind === 'fiat' && r.exponent !== null)
    .map(r => [r.code, { code: r.code, numeric: r.numeric, exponent: r.exponent as number, name: r.name }]),
);

/** Every current ISO 4217 fiat currency, sorted by code. */
export function displayCurrencies(): DisplayCurrencyRef[] {
  return [...FIAT.values()];
}

/** Exact, upper-case ISO code lookup among fiat currencies ('usd', CNH, XAU, BOV → undefined). */
export function getDisplayCurrency(code: unknown): DisplayCurrencyRef | undefined {
  if (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)) return undefined;
  return FIAT.get(code);
}

/** All current ISO 4217 alphabetic codes (fiat, funds and special), e.g. for protecting codes in text. */
export function allIsoCodes(): string[] {
  return ISO4217_ROWS.map(r => r.code);
}
