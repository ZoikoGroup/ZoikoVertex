"use client";

import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import { useDisplayPrefs } from "@/lib/i18nfx/displayPrefs";

/**
 * One line per page that converts amounts: which rate, from where, how old, and that it
 * is indicative. Renders nothing unless the user chose a display currency.
 */
export default function DisplayCurrencyNote({ className = "" }: { className?: string }) {
  const p = useDisplayPrefs();
  const t = useTranslations("displayCurrency");
  if (!p.active || !p.displayCurrency) return null;
  // A currency the rate source does not publish (e.g. one without a daily reference rate):
  // nothing converts, so say that instead of describing a conversion that is not happening.
  const nothingConverts = !!p.rates && p.rates.to !== undefined &&
    Object.keys(p.rates.rates).every((c) => c === p.rates!.to) && Object.keys(p.rates.unavailable ?? {}).length > 0;
  const text = p.rates && !nothingConverts
    ? t("note", {
        to: p.displayCurrency,
        source: p.rates.provider ?? "—",
        rateType: p.rates.rate_type === "DAILY_REFERENCE_BLENDED" ? t("rateTypeBlended") : t("rateTypeDaily"),
        date: p.rates.effective_date ?? "—",
      })
    : p.ratesError || nothingConverts
      ? t("unavailable", { to: p.displayCurrency })
      : null;
  if (!text) return null;
  return (
    <p role="note" className={`flex items-start gap-1.5 text-[11px] text-[var(--foreground-muted)] ${className}`}>
      <Info className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  );
}
