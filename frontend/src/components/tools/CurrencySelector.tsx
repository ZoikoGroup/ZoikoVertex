"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { Coins } from "lucide-react";
import { useDisplayPrefs } from "@/lib/i18nfx/displayPrefs";
import { currencyDisplayName } from "@/lib/i18nfx/money";
import { ORIGINAL_CURRENCY } from "@/lib/i18nfx/client";
import { SUGGESTED_CURRENCY, pendingCurrencySuggestion, settleCurrencySuggestion } from "@/lib/i18nfx/currencySuggestion";

/**
 * Header "Currency" control: the DISPLAY currency for amounts across the platform.
 * Independent of the interface language. Saved per user and workspace; applies at once.
 * Presentation only — nothing stored is converted (see DisplayPrefsProvider).
 * Renders nothing unless preferences and FX are enabled.
 */
export default function CurrencySelector() {
  const t = useTranslations("displayCurrency");
  const p = useDisplayPrefs();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const list = p.caps?.currencies?.currencies ?? [];
  const locale = useLocale();
  const [suggest, setSuggest] = useState<string | null>(null);
  const codes = list.map((c) => c.code).join(",");
  // Preferences known: server mode once loaded; local-dev mode as soon as it is active.
  const prefsKnown = p.source === "local-dev" || p.prefs !== null;

  // One-time suggestion after a language choice (see currencySuggestion.ts). Never applied
  // automatically, never offered over an existing currency preference.
  useEffect(() => {
    const tag = pendingCurrencySuggestion();
    if (!tag || tag !== locale) return;                       // page not yet in the chosen language
    if (!p.active || !p.caps?.features.FX || !prefsKnown) return; // try again when known
    const code = SUGGESTED_CURRENCY[tag];
    // Only suggest a currency that is offered AND has a reference rate (when the server says so):
    // suggesting one that would convert nothing is no help.
    const offered = list.find((c) => c.code === code);
    if (p.currencyChosen || !offered || offered.reference_rate === false) { settleCurrencySuggestion(tag); return; }
    setSuggest(code);
  }, [locale, p.active, p.caps, p.currencyChosen, prefsKnown, codes]);
  // Always visible in the top bar for every login. When preferences/FX are off or no rates
  // are offered, show a disabled control on "Original currency" (amounts stay as stored).
  if (!p.active || !p.caps?.features.FX || !list.length) {
    return (
      <div className="zv-i18nfx relative flex items-center" data-zv-unavailable="currency">
        <label className="sr-only" htmlFor="zv-display-currency">{t("selectLabel")}</label>
        <span aria-hidden="true" className="hidden xl:inline me-1 text-[10px] font-bold uppercase tracking-wider text-[var(--foreground-muted)]">{t("headerLabel")}</span>
        <span className="relative flex items-center">
        <Coins className="w-4 h-4 text-[var(--foreground-muted)] pointer-events-none absolute start-2" aria-hidden />
        <select
          id="zv-display-currency"
          value=""
          disabled
          aria-describedby="zv-display-currency-hint"
          title={t("unavailableHint")}
          className="h-9 max-w-[4.25rem] sm:max-w-[5.75rem] lg:max-w-[8.5rem] xl:max-w-[13rem] ps-7 pe-2 rounded-lg bg-transparent text-xs font-semibold text-[var(--foreground-muted)] opacity-70 cursor-not-allowed"
        >
          <option value="">{t("original")}</option>
        </select>
        </span>
        <span id="zv-display-currency-hint" className="sr-only">{t("unavailableHint")}</span>
      </div>
    );
  }

  // Every ISO 4217 fiat currency is offered. When the server says which ones have a daily
  // reference rate, they are grouped so a user can see beforehand that choosing a currency
  // without one keeps original amounts (nothing is converted with a guessed rate).
  const grouped = list.some((c) => typeof c.reference_rate === "boolean");
  const withRate = grouped ? list.filter((c) => c.reference_rate === true) : list;
  const withoutRate = grouped ? list.filter((c) => c.reference_rate !== true) : [];
  const option = (c: (typeof list)[number]) => (
    <option key={c.code} value={c.code}>{c.code} — {currencyDisplayName(c.code, p.formatLocale ?? "en-US", c.name)}</option>
  );

  async function choose(code: string) {
    setBusy(true); setNotice(null);
    try {
      // "Original currency" is saved explicitly (XXX) so a configured default does not replace it.
      await p.update({ display_currency: code || ORIGINAL_CURRENCY });
      setNotice(code && code !== ORIGINAL_CURRENCY ? t("savedTo", { code }) : t("savedOriginal"));
    } catch {
      setNotice(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="zv-i18nfx relative flex items-center">
      <label className="sr-only" htmlFor="zv-display-currency">{t("selectLabel")}</label>
      <span aria-hidden="true" className="hidden xl:inline me-1 text-[10px] font-bold uppercase tracking-wider text-[var(--foreground-muted)]">{t("headerLabel")}</span>
      <span className="relative flex items-center">
      <Coins className="w-4 h-4 text-[var(--foreground-muted)] pointer-events-none absolute start-2" aria-hidden />
      <select
        id="zv-display-currency"
        value={p.displayCurrency ?? ORIGINAL_CURRENCY}
        disabled={busy}
        onChange={(e) => void choose(e.target.value)}
        title={t("selectHint")}
        className="h-9 max-w-[4.25rem] sm:max-w-[5.75rem] lg:max-w-[8.5rem] xl:max-w-[13rem] ps-7 pe-2 rounded-lg bg-transparent text-xs font-semibold text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
      >
        <option value={ORIGINAL_CURRENCY}>{t("original")}</option>
        {grouped ? (
          <>
            <optgroup label={t("groupWithRate")}>{withRate.map(option)}</optgroup>
            {withoutRate.length > 0 && <optgroup label={t("groupNoRate")}>{withoutRate.map(option)}</optgroup>}
          </>
        ) : list.map(option)}
      </select>
      </span>
      <span role="status" aria-live="polite" className="sr-only">{notice ?? ""}</span>
      {suggest && (() => {
        const popover = (
          <div role="group" aria-labelledby="zv-currency-suggest-title" aria-live="polite" data-zv-currency-suggestion={suggest}
            className="zv-i18nfx fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:top-full sm:end-0 mt-2 z-50 sm:w-64 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 text-xs shadow-lg">
            <p id="zv-currency-suggest-title" className="font-semibold text-[var(--foreground)]">
              {t("suggestTitle", { code: suggest, name: currencyDisplayName(suggest, p.formatLocale ?? "en-US", suggest) })}
            </p>
            <p className="mt-1 text-[var(--foreground-muted)]">{t("suggestNote")}</p>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => { settleCurrencySuggestion(locale); setSuggest(null); }}
                className="rounded-lg px-2.5 py-1 font-semibold text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]">
                {t("suggestDismiss")}
              </button>
              <button type="button" onClick={() => { const c = suggest; settleCurrencySuggestion(locale); setSuggest(null); void choose(c); }}
                className="rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--accent-foreground)] hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]">
                {t("suggestAccept", { code: suggest })}
              </button>
            </div>
          </div>
        );
        const isNarrow = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 639px)").matches;
        return isNarrow && typeof document !== "undefined" ? createPortal(popover, document.body) : popover;
      })()}
    </div>
  );
}
