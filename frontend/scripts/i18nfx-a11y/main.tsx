/**
 * Accessibility harness: mounts the real translator, converter, preferences
 * card and language selector with the app's real Tailwind CSS, in a real
 * browser, against a FAKE backend (fixture data below). No feature flag, no
 * backend, no model and no exchange-rate provider is involved; every value
 * here is a labelled fixture, not a translation or a rate.
 *
 * Query: ?locale=en-US|ar-SA|hi-IN|de-DE|fr-FR|ja-JP|zh-Hans-CN &view=translator|converter|prefs &theme=light|dark
 */
import "../../src/app/globals.css";
import "../../src/i18n/scripts.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en-US.json";
import ar from "../../messages/ar-SA.json";
import hi from "../../messages/hi-IN.json";
import de from "../../messages/de-DE.json";
import fr from "../../messages/fr-FR.json";
import ja from "../../messages/ja-JP.json";
import zh from "../../messages/zh-Hans-CN.json";
import TranslatorPanel from "@/components/tools/TranslatorPanel";
import CurrencyConverterPanel from "@/components/tools/CurrencyConverterPanel";
import GlobalPreferencesCard from "@/components/settings/GlobalPreferencesCard";
import LanguageSelector from "@/components/tools/LanguageSelector";

const q = new URLSearchParams(location.search);
const locale = q.get("locale") ?? "en-US";
const view = q.get("view") ?? "translator";
const theme = q.get("theme") ?? "light";
const rtl = locale.startsWith("ar");

// Same fallback as src/i18n/request.ts: missing keys come from en-US (one level of namespaces).
function merge(base: Record<string, any>, over: Record<string, any>) {
  const out: Record<string, any> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...(base[k] ?? {}), ...v } : v;
  return out;
}
const CATALOGS: Record<string, Record<string, any>> = { "ar-SA": ar, "hi-IN": hi, "de-DE": de, "fr-FR": fr, "ja-JP": ja, "zh-Hans-CN": zh };
const messages = CATALOGS[locale] ? merge(en, CATALOGS[locale]) : en;

document.documentElement.lang = locale;
document.documentElement.dir = rtl ? "rtl" : "ltr";
if (theme === "dark") document.documentElement.classList.add("dark");

// ── Fake backend (fixtures) ────────────────────────────────────────────────
const CAPS = {
  features: { I18N_PREFERENCES: true, TRANSLATION: true, FX: true, FX_INGESTION: false, FX_REPORTING: false },
  ui_locales: [
    // Shape of the real capabilities response (backend locales.ts). Enabled here
    // only inside this fixture harness; the real ar-SA/hi-IN catalogs stay disabled.
    { tag: "en-US", autonym: "English (US)", direction: "ltr", enabled: true, catalog_status: "REVIEWED" },
    { tag: "ar-SA", autonym: "العربية", direction: "rtl", enabled: true, catalog_status: "MACHINE_DRAFT_UNREVIEWED" },
    { tag: "hi-IN", autonym: "हिन्दी", direction: "ltr", enabled: true, catalog_status: "MACHINE_DRAFT_UNREVIEWED" },
  ],
  unreviewed_preview: true, format_locales: ["en-US", "ar-SA", "hi-IN", "de-DE"],
  translation: {
    service_status: "UP", limits: { max_code_points: 10000, max_utf8_bytes: 40960, file_uploads: false },
    pairs: [
      { source: "en", target: "ar", validation_status: "PENDING_HUMAN_REVIEW", enabled: true },
      { source: "ar", target: "en", validation_status: "PENDING_HUMAN_REVIEW", enabled: true },
      { source: "en", target: "hi", validation_status: "PENDING_HUMAN_REVIEW", enabled: true },
    ],
  },
  currencies: { catalog_version: "fixture", live_rates: false, currencies: [] },
};
const CURRENCIES = [
  { code: "USD", numeric: "840", exponent: 2, name: "US Dollar" },
  { code: "EUR", numeric: "978", exponent: 2, name: "Euro" },
  { code: "INR", numeric: "356", exponent: 2, name: "Indian Rupee" },
  { code: "JPY", numeric: "392", exponent: 0, name: "Yen" },
  { code: "KWD", numeric: "414", exponent: 3, name: "Kuwaiti Dinar" },
];
let conversions: unknown[] = [];
const FIXTURE_OUTPUT = rtl ? "[نص تجريبي — fixture output, not a translation]" : "[fixture output, not a translation]";
const routes: Record<string, (body: any) => unknown> = {
  "GET /api/v1/global/capabilities": () => CAPS,
  "GET /api/v1/translations/quota": () => ({ period: "2026-12", committed: 1200, reserved: 0, limit: 200000, remaining: 198800, unit: "unicode_code_points" }),
  "POST /api/v1/translations": () => ({
    job_id: "fixture-job", status: "COMPLETED", source_locale: "en", target_locale: "ar", model_id: "fixture-model", pair_validated: false,
    risk_class: "LOW", warnings: ["PAIR_NOT_VALIDATED"], error: null, result: FIXTURE_OUTPUT, machine_generated: true,
    detection: { language: "en", confidence: 0.97, method: "script+lexicon" },
  }),
  "GET /api/v1/fx/currencies": () => ({ catalog_version: "fixture", live_rates: false, currencies: CURRENCIES }),
  "GET /api/v1/fx/status": () => ({ available: true, provider: "HARNESS_FIXTURE", dataset: "FIXTURE", effective_date: "2026-12-22", freshness: "FRESH", live_rates: false,
    official_rates: { status: "NONE_CONFIGURED", version: null, entries: [] } }),
  "GET /api/v1/fx/conversions": () => conversions,
  "POST /api/v1/fx/conversions": (b) => {
    const r = { conversion_id: `fx-${conversions.length + 1}`, created_at: "2026-12-24T09:00:00Z", purpose: "indicative", amount: b.amount, from: b.from, to: b.to,
      rate: "1.234500", result: "123.45", result_exponent: 2, method: "DIRECT", freshness: "FRESH", official_rate_id: null };
    conversions = [r, ...conversions];
    return { ...r, provider: "HARNESS_FIXTURE", dataset: "FIXTURE", asOf: "2026-12-22", indicative: true, certified: false, warnings: ["BLENDED_DAILY_REFERENCE", "POLICY_NOT_APPROVED"] };
  },
  "GET /api/v1/me/global-preferences": () => ({ stored: null, resolved: { ui_locale: locale, ui_locale_source: "default", direction: rtl ? "rtl" : "ltr", format_locale: locale, target_locale: null, display_currency: null, timezone: null }, version: 0 }),
  "PATCH /api/v1/me/global-preferences": (b) => ({ stored: { ...b, version: 1 }, resolved: { ui_locale: b.ui_locale ?? locale, ui_locale_source: "user", direction: "ltr", format_locale: b.format_locale ?? locale, target_locale: null, display_currency: b.display_currency ?? null, timezone: b.timezone ?? null }, version: 1 }),
};
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const h = routes[`${init?.method ?? "GET"} ${url.pathname}`];
  await new Promise((r) => setTimeout(r, 30));
  if (!h) return new Response(JSON.stringify({ success: false, error: { code: "NOT_FOUND", message: "fixture route missing" } }), { status: 404 });
  return new Response(JSON.stringify({ success: true, data: h(init?.body ? JSON.parse(String(init.body)) : undefined) }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

function App() {
  const [open, setOpen] = useState(true);
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)] p-4">
        <h1 className="text-lg font-semibold">Accessibility harness ({locale}, {view}, fixtures only)</h1>
        <div className="my-3"><LanguageSelector /></div>
        <button type="button" className="underline" onClick={() => setOpen(true)} data-testid="reopen">Open panel</button>
        {view === "prefs" && <GlobalPreferencesCard />}
        {view === "translator" && <TranslatorPanel open={open} onClose={() => setOpen(false)} capabilities={CAPS as never} />}
        {view === "converter" && <CurrencyConverterPanel open={open} onClose={() => setOpen(false)} initialFrom="USD" initialTo="EUR" />}
      </main>
    </NextIntlClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
