"use client";

import { useTranslations } from "next-intl";
import { currencyExponent, formatMoney, subtractDecimal, utilisationPct } from "@/lib/i18nfx/money";
import Money from "@/components/i18n/Money";

/** Shape of `money` returned by GET /api/v1/campaigns/stats. */
export interface CurrencyMoney {
  by_currency: Array<{ currency: string; count: number; sums: { budget_allocated: string; spend_recorded: string } }>;
  currencies: string[];
  mixed_currency: boolean;
}

/** Spend/budget per currency. Amounts in different currencies are never added together. */
export default function CurrencyBudgetRows({ rows }: { rows: CurrencyMoney["by_currency"] }) {
  const t = useTranslations("finance");
  return (
    <div className="space-y-4">
      {rows.map(({ currency, sums }) => {
        const exp = currencyExponent(currency);
        const pct = utilisationPct(sums.spend_recorded, sums.budget_allocated);
        const remaining = subtractDecimal(sums.budget_allocated, sums.spend_recorded);
        return (
          <div key={currency}>
            <div className="flex justify-between mb-1">
              <span className="text-xs font-bold text-[var(--foreground)]">{currency}</span>
              <span className="text-xs text-[var(--foreground-muted)] tabular-nums">
                <Money value={sums.spend_recorded} currency={currency} fallback={formatMoney(sums.spend_recorded, currency, exp)} /> / <Money value={sums.budget_allocated} currency={currency} fallback={formatMoney(sums.budget_allocated, currency, exp)} />
              </span>
            </div>
            <div className="h-2 bg-[var(--surface)] rounded-full overflow-hidden">
              <div className="h-full bg-success-text rounded-full" style={{ width: `${pct ?? 0}%` }} />
            </div>
            <div className="flex justify-between mt-1">
              <span className="text-[10px] text-[var(--foreground-muted)]">
                {t.rich("remainingAmount", {
                  amount: () => <Money value={remaining} currency={currency} fallback={formatMoney(remaining, currency, exp)} />,
                })}
              </span>
              <span className="text-[10px] font-bold text-success-text">{pct === null ? "—" : `${pct}%`}</span>
            </div>
          </div>
        );
      })}
      <p className="text-[10px] text-[var(--foreground-muted)]">
        {t("perCurrencyNote")}
      </p>
    </div>
  );
}
