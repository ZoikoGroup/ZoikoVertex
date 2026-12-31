/**
 * ISO 4217 display currencies (frontend mirror of backend/src/domains/fx/iso4217.ts).
 * Data is generated from the official List One XML by backend/scripts/gen-iso4217.mjs.
 * Display only: stored amounts and transaction currencies are never changed.
 */
import { ISO4217_PUBLISHED, ISO4217_ROWS } from "./iso4217.data";

export const DISPLAY_CATALOG_VERSION = `iso4217-list-one-${ISO4217_PUBLISHED}`;

export interface IsoDisplayCurrency { code: string; numeric: string; exponent: number; name: string }

/** Every current ISO 4217 fiat currency (funds, metals and special codes excluded). */
export function isoDisplayCurrencies(): IsoDisplayCurrency[] {
  return ISO4217_ROWS.filter((r) => r.kind === "fiat" && r.exponent !== null)
    .map((r) => ({ code: r.code, numeric: r.numeric, exponent: r.exponent as number, name: r.name }));
}

export function isIsoDisplayCurrency(code: unknown): code is string {
  return typeof code === "string" && ISO4217_ROWS.some((r) => r.code === code && r.kind === "fiat");
}
