"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { displayAmount, useDisplayPrefs } from "@/lib/i18nfx/displayPrefs";

/**
 * A stored monetary amount, shown in the user's display currency when they chose one.
 *
 * - Feature inactive → renders `fallback` (the page's original markup), unchanged.
 * - No display currency, same currency, or no usable rate → the original amount,
 *   formatted for the user's locale.
 * - Otherwise → "≈ converted (original)", marked indicative, rate/source/date in the
 *   tooltip and for screen readers. The stored amount is never modified.
 *
 * Never use this on accounting screens (Billing, wallet, invoices, Stripe fees):
 * those always show original amounts only (product decision 2026-12-24).
 */
export default function Money({ value, currency, fallback, compact = false, className }: {
  value: number | string | null | undefined;
  currency: string | null | undefined;
  fallback: ReactNode;
  /** Hide the bracketed original (still in the tooltip and for screen readers) for tight KPI tiles. */
  compact?: boolean;
  className?: string;
}) {
  const p = useDisplayPrefs();
  const t = useTranslations("displayCurrency");
  if (!p.active) return <>{fallback}</>;
  const a = displayAmount(value, currency, p);
  if (!a) return <>{fallback}</>;
  if (!a.converted || !a.detail) return <span className={className}>{a.original}</span>;

  const d = a.detail;
  const status = d.status === "OFFICIAL_FINANCE_APPROVED" ? t("statusOfficial") : t("statusIndicative");
  const tip = t("tooltip", { original: a.original, from: d.from, to: d.to, rate: d.rate, source: d.provider ?? "—", date: d.date ?? "—", status });
  return (
    <span className={className} title={tip} data-zv-money="converted">
      <span aria-hidden="true">≈ </span>{a.converted}
      {!compact && <span className="ms-1 text-[0.8em] font-normal opacity-70" aria-hidden="true">({a.original})</span>}
      <span className="sr-only">{t("srConverted", { original: a.original, status })}</span>
    </span>
  );
}
