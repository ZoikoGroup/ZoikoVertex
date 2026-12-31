/**
 * Every current ISO 4217 fiat currency (155) is formatted with ISO minor units and HALF_EVEN
 * rounding in the languages that change digits, separators or grouping. Independent reference:
 * the expected digits are computed here with decimal.js from the ISO exponent, not by Intl.
 */
import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";
import { isoDisplayCurrencies } from "../iso4217";
import { displayAmount } from "../displayPrefs";
import { currencyExponent } from "../money";

import { UI_LOCALES } from "@/i18n/locales";
// Every locale of the 30-locale catalogue (2026-12-26).
const LOCALES = UI_LOCALES.map((l) => l.tag);
const VALUE = "1234.5675";

/** Native digits → ASCII (Arabic-Indic, Extended Arabic-Indic, Devanagari, Bengali, Thai). */
function asciiDigits(s: string): string {
  return s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/[\u0E50-\u0E59]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
}
function decimalSymbol(locale: string): string {
  return new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal")!.value;
}
/** The number as plain "1234.57" (grouping, symbol, bidi marks removed). */
function plainNumber(shown: string, locale: string): string {
  const dec = decimalSymbol(locale);
  const s = asciiDigits(shown);
  let out = "";
  for (const ch of s) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (ch === dec) out += ".";
  }
  return out.replace(/^\.+|\.+$/g, "");
}

describe("ISO 4217 formatting for all fiat currencies", () => {
  const all = isoDisplayCurrencies();

  it("covers the whole current list (155 codes) with ISO exponents 0, 2 or 3", () => {
    expect(all.length).toBe(155);
    expect(new Set(all.map((c) => c.exponent))).toEqual(new Set([0, 2, 3]));
    for (const c of all) expect(currencyExponent(c.code)).toBe(c.exponent);   // ISO first, never CLDR
  });

  it.each(LOCALES)("%s: every currency shows exactly its ISO minor units, rounded HALF_EVEN", (locale) => {
    const problems: string[] = [];
    for (const c of all) {
      const want = new Decimal(VALUE).toDecimalPlaces(c.exponent, Decimal.ROUND_HALF_EVEN).toFixed(c.exponent);
      const shown = displayAmount(VALUE, c.code, { formatLocale: locale, displayCurrency: null, rates: null })!.original;
      const got = plainNumber(shown, locale);
      if (got !== want) problems.push(`${c.code}: shown "${shown}" → ${got}, expected ${want}`);
    }
    expect(problems).toEqual([]);
  });

  it("a conversion keeps the original amount and rounds the result to the target's ISO units", () => {
    const rates = { to: "KWD", rates: { JPY: { rate: "0.0019215573", method: "CROSS", observed_on: "2026-12-26", status: "INDICATIVE" } }, provider: "FRANKFURTER", effective_date: "2026-12-26", rate_type: "DAILY_REFERENCE_BLENDED" };
    const a = displayAmount("1000000", "JPY", { formatLocale: "en-US", displayCurrency: "KWD", rates: rates as never })!;
    expect(plainNumber(a.original, "en-US")).toBe("1000000");                         // JPY: 0 decimals, unchanged
    expect(plainNumber(a.converted!, "en-US")).toBe(new Decimal("1000000").times("0.0019215573").toDecimalPlaces(3, Decimal.ROUND_HALF_EVEN).toFixed(3));
    expect(a.detail).toMatchObject({ rate: "0.0019215573", from: "JPY", to: "KWD", date: "2026-12-26" });
  });
});
