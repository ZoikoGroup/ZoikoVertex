/**
 * Localise English error/status messages sent by the backend (report §32.2).
 *
 * The backend keeps responding in English (no backend change). Known messages are extracted from
 * backend/src by scripts/i18nfx-server-errors/extract.mjs into the `serverErrors` catalogue
 * namespace; here a received message is matched (exact text, then template patterns) and shown in
 * the user's locale. Everything else passes through unchanged:
 *   - en-* locales, or no translator registered (SSR, tests): original text, byte for byte;
 *   - unknown/computed messages: original text;
 *   - a locale without an accepted translation for the key: next-intl falls back to en-US, i.e.
 *     the same English the backend sent (withheld/unreviewed strings stay English, per policy).
 * The raw response body (`data`) is never altered, so code that inspects error codes is unaffected.
 */
import data from "./serverErrors.data.json";
import { formatMoney } from "./money";

type Entry = { en: string; re?: string; ph?: string[]; money?: Record<string, string> };
export type ServerErrorTranslator = (key: string, values?: Record<string, string>) => string;

const MESSAGES = (data as { messages: Record<string, Entry> }).messages;
const EXACT = new Map<string, string>();
const PATTERNS: { key: string; re: RegExp; ph: string[]; money?: Record<string, string> }[] = [];
for (const [key, e] of Object.entries(MESSAGES)) {
  if (e.re) PATTERNS.push({ key, re: new RegExp(e.re), ph: e.ph ?? [], money: e.money });
  else EXACT.set(e.en, key);
}
// Longer fixed wording first, so a specific pattern wins over a generic one.
PATTERNS.sort((a, b) => b.re.source.length - a.re.source.length);

let translator: ServerErrorTranslator | null = null;
let translatorLocale = "en-US";

/** Registered by <ServerErrorLocalizer/> for the active non-English locale; null to disable. */
export function registerServerErrorTranslator(fn: ServerErrorTranslator | null, locale = "en-US"): void {
  translator = fn;
  translatorLocale = locale;
}

/** Catalogue key + placeholder values for a backend message, or null when it is not a known one. */
export function matchServerError(message: string): { key: string; values?: Record<string, string>; money?: Record<string, string> } | null {
  const trimmed = message.trim();
  const exact = EXACT.get(trimmed);
  if (exact) return { key: exact };
  // Guard anchored multi-wildcard regexes against polynomial backtracking on oversized bodies.
  if (trimmed.length > 512) return null;
  for (const p of PATTERNS) {
    const m = p.re.exec(trimmed);
    if (!m) continue;
    const values: Record<string, string> = {};
    p.ph.forEach((name, i) => (values[name] = m[i + 1] ?? ""));
    return p.money ? { key: p.key, values, money: p.money } : { key: p.key, values };
  }
  return null;
}

/** The message in the active locale; any non-string, unknown text, or failure returns `message` as is. */
export function localizeServerError<T>(message: T): T {
  if (!translator || typeof message !== "string" || !message) return message;
  const hit = matchServerError(message);
  if (!hit) return message;
  try {
    const values = hit.values ? { ...hit.values } : undefined;
    // A backend amount written as `$${n}` is US dollars: format it for the locale (symbol position,
    // separators, 2 decimals). Anything that is not a plain decimal keeps the original English text.
    for (const [name, currency] of Object.entries(hit.money ?? {})) {
      const v = values?.[name] ?? "";
      if (!/^-?\d+(\.\d+)?$/.test(v)) return message;
      values![name] = formatMoney(v, currency, 2, translatorLocale);
    }
    const out = translator(hit.key, values);
    return (typeof out === "string" && out && !out.startsWith("serverErrors.") ? out : message) as T;
  } catch {
    return message;
  }
}

export const SERVER_ERROR_COUNT = Object.keys(MESSAGES).length;
