"use client";

/**
 * Platform-wide display preferences (spec ZV-ENG-I18N-FX-001, "language and currency
 * across the platform"): the user's interface language, formatting locale and DISPLAY
 * currency, applied to every dashboard page.
 *
 * Inactive (and byte-for-byte invisible) unless NEXT_PUBLIC_FEATURE_I18N_FX_UI=true AND
 * the server reports I18N_PREFERENCES. Inactive means: `useLocaleFormat()` formats with
 * the browser default exactly as the pages did before, and `<Money>` renders the
 * caller's original markup unchanged.
 *
 * Currency here is PRESENTATION ONLY. Stored amounts, transaction currencies and
 * accounting records are never changed; a converted figure is always marked "≈",
 * indicative, with the rate, source and date available, and the original amount
 * stays visible.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import Decimal from "decimal.js";
const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });
import { i18nUiEnabled, LOCALE_COOKIE } from "@/i18n/locales";
import { useI18nFxCapabilitiesState } from "./useCapabilities";
import { effectiveDisplayCurrency, i18nFxApi, ORIGINAL_CURRENCY, type Capabilities, type DisplayRates, type GlobalPreferenceFields, type PreferencesResponse } from "./client";
import { currencyExponent } from "./money";
import { DISPLAY_CATALOG_VERSION, isoDisplayCurrencies } from "./iso4217";
import { LOCAL_FX_ROUTE, LOCAL_FX_STORAGE_KEY, localFxReferenceEnabled } from "./localReference";

export interface DisplayPrefs {
  /** True when the flag and the server's I18N_PREFERENCES capability are on, or in local-dev reference mode. */
  active: boolean;
  /** "server": the Zoiko Vertex backend; "local-dev": ECB reference fallback (see localReference.ts). */
  source: "server" | "local-dev" | null;
  caps: Capabilities | null;
  prefs: PreferencesResponse | null;
  /** BCP 47 locale for dates and numbers; undefined when inactive (browser default, as before). */
  formatLocale: string | undefined;
  timeZone: string | undefined;
  /** ISO code the user chose to see amounts in; null = show amounts in their original currency. */
  displayCurrency: string | null;
  /** True once the user has saved a currency choice (including "Original currency"); false while nothing is saved. */
  currencyChosen: boolean;
  rates: DisplayRates | null;
  ratesError: string | null;
  /** Save one or more preference fields; applies immediately (no sign-out). */
  update: (patch: Partial<GlobalPreferenceFields>) => Promise<void>;
  refresh: () => Promise<void>;
}

const INACTIVE: DisplayPrefs = {
  active: false, source: null, caps: null, prefs: null, formatLocale: undefined, timeZone: undefined,
  displayCurrency: null, currencyChosen: false, rates: null, ratesError: null,
  update: async () => {}, refresh: async () => {},
};

const Ctx = createContext<DisplayPrefs>(INACTIVE);

export function DisplayPrefsProvider({ children }: { children: ReactNode }) {
  const { caps: serverCaps, settled } = useI18nFxCapabilitiesState();
  const uiLocale = useLocale();
  const router = useRouter();
  const [prefs, setPrefs] = useState<PreferencesResponse | null>(null);
  const [rates, setRates] = useState<DisplayRates | null>(null);
  const [ratesError, setRatesError] = useState<string | null>(null);
  const synced = useRef(false);

  // Local development only: the backend offers no i18n/FX capabilities (e.g. an API without
  // these routes) and NEXT_PUBLIC_FX_LOCAL_REFERENCE=true → ECB reference rates from the
  // frontend's own dev route; the choice is kept in this browser. Never in production builds.
  const localMode = i18nUiEnabled() && localFxReferenceEnabled() && settled && !serverCaps;
  const [localCaps, setLocalCaps] = useState<Capabilities | null>(null);
  const [localCurrency, setLocalCurrency] = useState<string | null>(null);

  useEffect(() => {
    if (!localMode) return;
    const ac = new AbortController();
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(LOCAL_FX_STORAGE_KEY); } catch { /* storage blocked */ }
    fetch(LOCAL_FX_ROUTE, { signal: ac.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { data: { currencies: string[]; effective_date: string } }) => {
        const quoted = new Set(j.data.currencies);
        const iso = isoDisplayCurrencies();
        setLocalCurrency(stored && (stored === ORIGINAL_CURRENCY || iso.some((c) => c.code === stored)) ? stored : null);
        setLocalCaps({
          features: { I18N_PREFERENCES: false, TRANSLATION: false, FX: true, FX_INGESTION: false, FX_REPORTING: false },
          ui_locales: [], unreviewed_preview: false, format_locales: [], translation: null,
          currencies: {
            catalog_version: `${DISPLAY_CATALOG_VERSION}+local-ecb-${j.data.effective_date}`,
            currencies: iso.map((c) => ({ ...c, reference_rate: quoted.has(c.code) })),
            live_rates: false,
          },
        });
      })
      .catch(() => { /* reference unavailable: the controls stay disabled */ });
    return () => ac.abort();
  }, [localMode]);

  const serverActive = i18nUiEnabled() && !!serverCaps?.features.I18N_PREFERENCES;
  const localActive = !serverActive && localMode && !!localCaps;
  const active = serverActive || localActive;
  const caps = serverActive ? serverCaps : localActive ? localCaps : null;
  const fxOn = serverActive ? !!serverCaps?.features.FX : localActive;

  const refresh = useCallback(async () => {
    if (!serverActive) return;
    try { setPrefs((await i18nFxApi.getPreferences()).data); } catch { /* keep the last known */ }
  }, [serverActive]);

  useEffect(() => { void refresh(); }, [refresh]);

  // The saved interface language follows the user to any browser: if it differs from the
  // cookie this page was rendered with, set the cookie and re-render once.
  useEffect(() => {
    if (!serverActive || !prefs || synced.current) return;
    synced.current = true;
    const saved = prefs.stored?.ui_locale as string | null | undefined;
    const allowed = (caps?.ui_locales ?? []).some((l) => l.enabled && l.tag === saved);
    if (saved && allowed && saved !== uiLocale) {
      const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(saved)}; path=/; max-age=31536000; SameSite=Lax${secure}`;
      router.refresh();
    }
  }, [serverActive, prefs, caps, uiLocale, router]);

  // Nothing saved → the configured default, if any (off unless Finance/Product approve; display
  // only); an explicit "Original currency" is saved as XXX.
  // Server mode: the backend resolves it; an older server without `display_currency_source`
  // returns the raw saved value, which effectiveDisplayCurrency maps the same way.
  const displayCurrency = !fxOn ? null
    : serverActive ? (prefs ? (prefs.resolved.display_currency_source ? prefs.resolved.display_currency : effectiveDisplayCurrency(prefs.resolved.display_currency)) : null)
    : effectiveDisplayCurrency(localCurrency);
  const currencyChosen = serverActive
    ? (prefs?.resolved.display_currency_source ? prefs.resolved.display_currency_source === "user" : !!prefs?.stored?.display_currency)
    : localCurrency !== null;

  useEffect(() => {
    if (!displayCurrency) { setRates(null); setRatesError(null); return; }
    const ac = new AbortController();
    const load: Promise<{ data: DisplayRates }> = serverActive
      ? i18nFxApi.displayRates(displayCurrency, ac.signal)
      : fetch(`${LOCAL_FX_ROUTE}?to=${encodeURIComponent(displayCurrency)}`, { signal: ac.signal, cache: "no-store" })
          .then(async (r) => { if (!r.ok) throw { code: "FX_RATE_UNAVAILABLE" }; return r.json(); });
    load
      .then((r) => { setRates(r.data); setRatesError(null); })
      .catch((e) => { if (!ac.signal.aborted) { setRates(null); setRatesError(e?.code ?? "FX_RATE_UNAVAILABLE"); } });
    return () => ac.abort();
  }, [displayCurrency, serverActive]);

  const update = useCallback(async (patch: Partial<GlobalPreferenceFields>) => {
    if (localActive) {
      // Local-dev mode keeps only the display currency, in this browser.
      if ("display_currency" in patch) {
        const code = (patch.display_currency as string | null | undefined) ?? null;
        try {
          if (code) window.localStorage.setItem(LOCAL_FX_STORAGE_KEY, code);
          else window.localStorage.removeItem(LOCAL_FX_STORAGE_KEY);
        } catch { /* storage blocked: applies to this page only */ }
        setLocalCurrency(code);
      }
      return;
    }
    if (!serverActive) return;
    const cur = prefs ?? (await i18nFxApi.getPreferences()).data;
    try {
      setPrefs((await i18nFxApi.patchPreferences(patch, cur.version)).data);
    } catch (e) {
      // A concurrent change elsewhere (the backend answers VERSION_CONFLICT = 409; 412 is the
      // generic If-Match status): reload and apply once more on the fresh version.
      const status = (e as { status?: number })?.status;
      if (status === 409 || status === 412) {
        const fresh = (await i18nFxApi.getPreferences()).data;
        setPrefs((await i18nFxApi.patchPreferences(patch, fresh.version)).data);
      } else {
        throw e;
      }
    }
  }, [localActive, serverActive, prefs]);

  const value = useMemo<DisplayPrefs>(() => (active ? {
    active, source: serverActive ? "server" : "local-dev", caps, prefs: serverActive ? prefs : null,
    formatLocale: (serverActive ? prefs?.resolved.format_locale : undefined) ?? uiLocale,
    timeZone: (serverActive ? prefs?.resolved.timezone : undefined) ?? undefined,
    displayCurrency, currencyChosen, rates, ratesError, update, refresh,
  } : INACTIVE), [active, serverActive, caps, prefs, uiLocale, displayCurrency, currencyChosen, rates, ratesError, update, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDisplayPrefs(): DisplayPrefs {
  return useContext(Ctx);
}

/**
 * Locale-aware formatting for page code. When inactive, every function is exactly the
 * call it replaces with no locale argument (browser default), so pages are unchanged.
 */
export function useLocaleFormat() {
  const { formatLocale, timeZone, active } = useDisplayPrefs();
  return useMemo(() => {
    const tz = active ? timeZone : undefined;
    const withTz = <T extends Intl.DateTimeFormatOptions | undefined>(o: T) => (tz ? { ...(o ?? {}), timeZone: tz } : o);
    // `fixed` is the locale a call site hard-coded before (e.g. "en-US"): it is kept while the
    // feature is inactive, so English pages render exactly as before; when active the user's
    // locale wins, so dates are not left in US English on a French screen.
    const loc = (fixed?: string) => formatLocale ?? fixed;
    return {
      locale: formatLocale,
      /** ≡ new Date(d).toLocaleDateString(fixed ?? undefined, opts) when inactive */
      date: (d: Date | string | number, opts?: Intl.DateTimeFormatOptions, fixed?: string) => new Date(d).toLocaleDateString(loc(fixed), withTz(opts)),
      /** ≡ new Date(d).toLocaleTimeString(fixed ?? undefined, opts) when inactive */
      time: (d: Date | string | number, opts?: Intl.DateTimeFormatOptions, fixed?: string) => new Date(d).toLocaleTimeString(loc(fixed), withTz(opts)),
      /** ≡ new Date(d).toLocaleString(fixed ?? undefined, opts) when inactive */
      dateTime: (d: Date | string | number, opts?: Intl.DateTimeFormatOptions, fixed?: string) => new Date(d).toLocaleString(loc(fixed), withTz(opts)),
      /** ≡ Number(n).toLocaleString(fixed ?? undefined, opts) when inactive */
      number: (n: number | string, opts?: Intl.NumberFormatOptions, fixed?: string) => Number(n).toLocaleString(loc(fixed), opts),
    };
  }, [formatLocale, timeZone, active]);
}

export interface DisplayAmount {
  /** The original amount formatted in its own currency (always available). */
  original: string;
  /** The indicative converted amount, or null when not converting. */
  converted: string | null;
  /** Rate details for a tooltip / screen reader; null when not converting. */
  detail: { rate: string; from: string; to: string; provider: string | null; date: string | null; status: string; rateType: string | null } | null;
}

function fmt(value: string, currency: string, locale: string | undefined) {
  const exp = currencyExponent(currency);
  const v = new D(value).toDecimalPlaces(exp, D.ROUND_HALF_EVEN).toFixed(exp);
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: exp, maximumFractionDigits: exp })
      .format(v as unknown as number);
  } catch {
    return `${v} ${currency}`;
  }
}

/**
 * Compute what to show for a stored amount. Decimal arithmetic only; the stored value
 * is never modified. Returns converted=null when there is no display currency, it equals
 * the source currency, or no usable rate exists (the original is then shown alone).
 */
export function displayAmount(value: number | string | null | undefined, currency: string | null | undefined, p: Pick<DisplayPrefs, "formatLocale" | "displayCurrency" | "rates">): DisplayAmount | null {
  if (value === null || value === undefined || value === "" || !currency) return null;
  let dec: Decimal;
  try { dec = new D(String(value)); } catch { return null; }
  if (!dec.isFinite()) return null;
  const from = currency.toUpperCase();
  const original = fmt(dec.toString(), from, p.formatLocale);
  const to = p.displayCurrency;
  const r = to && p.rates && p.rates.to === to ? p.rates.rates[from] : undefined;
  if (!to || to === from || !r) return { original, converted: null, detail: null };
  const converted = fmt(dec.times(r.rate).toString(), to, p.formatLocale);
  return {
    original,
    converted,
    detail: { rate: r.rate, from, to, provider: p.rates!.provider, date: r.observed_on ?? p.rates!.effective_date, status: r.status, rateType: p.rates!.rate_type },
  };
}
