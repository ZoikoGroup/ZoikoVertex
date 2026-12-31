/**
 * One-time currency SUGGESTION after a language choice. Language and currency stay independent:
 *  - nothing is changed automatically; the user must accept;
 *  - offered only when the user has no display currency yet (an existing preference is never
 *    replaced or questioned);
 *  - offered at most once per language (remembered in this browser);
 *  - only for a currency the rate source actually offers.
 * The mapping is a convenience default for the language's main market, not an inference about
 * the user (a German speaker may budget in USD).
 */
export const SUGGESTED_CURRENCY: Record<string, string> = {
  // Release 1
  "en-US": "USD", "en-GB": "GBP", "es-ES": "EUR", "fr-FR": "EUR", "de-DE": "EUR", "pt-BR": "BRL",
  "ar-SA": "SAR", "hi-IN": "INR", "ja-JP": "JPY", "zh-Hans-CN": "CNY",
  // Release 2
  "es-MX": "MXN", "pt-PT": "EUR", "it-IT": "EUR", "nl-NL": "EUR", "ko-KR": "KRW", "zh-Hant-TW": "TWD",
  "fr-CA": "CAD", "fr-SN": "XOF", "ar-MA": "MAD", "sw-KE": "KES",
  // Release 3
  "id-ID": "IDR", "tr-TR": "TRY", "bn-BD": "BDT", "vi-VN": "VND", "th-TH": "THB", "pl-PL": "PLN",
  "ru-RU": "RUB", "ms-MY": "MYR", "ur-PK": "PKR", "fil-PH": "PHP",
};

const PENDING = "zv_currency_suggestion_pending";   // sessionStorage: the language just chosen
const OFFERED = "zv_currency_suggestion_offered";   // localStorage: languages already offered

function offered(): string[] {
  try { return JSON.parse(window.localStorage.getItem(OFFERED) ?? "[]") as string[]; } catch { return []; }
}

/** Called by the language menu after the user picks a language. */
export function queueCurrencySuggestion(tag: string): void {
  if (!SUGGESTED_CURRENCY[tag] || offered().includes(tag)) return;
  try { window.sessionStorage.setItem(PENDING, tag); } catch { /* storage blocked: no suggestion */ }
}

export function pendingCurrencySuggestion(): string | null {
  try { return window.sessionStorage.getItem(PENDING); } catch { return null; }
}

/** Accepted or dismissed (or not applicable): never offer for this language again. */
export function settleCurrencySuggestion(tag: string): void {
  try {
    window.sessionStorage.removeItem(PENDING);
    const o = offered();
    if (!o.includes(tag)) window.localStorage.setItem(OFFERED, JSON.stringify([...o, tag]));
  } catch { /* storage blocked */ }
}
