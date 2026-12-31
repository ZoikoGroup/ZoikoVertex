/**
 * Per-currency campaign totals computed in the browser, for APIs that predate the backend's
 * `money` block (GET /campaigns/stats → data.money). Mirrors backend nativeTotals() exactly:
 * groups by each campaign's own budget_currency (missing → USD, as the backend does), sums
 * budget_total and spend_recorded with Decimal, never adds different currencies together,
 * and leaves invalid values out. Read-only: it changes nothing stored.
 */
import Decimal from "decimal.js";
import type { CurrencyMoney } from "@/components/finance/CurrencyBudgetRows";
import { api } from "@/lib/api";
import { i18nUiEnabled } from "@/i18n/locales";

export interface CampaignMoneyRow {
  budget_currency?: string | null;
  budget_total?: number | string | null;
  spend_recorded?: number | string | null;
}

const DECIMAL_RE = /^-?(0|[1-9][0-9]*|[0-9]+)(\.[0-9]+)?$/;

function dec(v: unknown): Decimal | null {
  if (v === null || v === undefined || v === "") return null;
  const s = typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : String(v).trim();
  return DECIMAL_RE.test(s) ? new Decimal(s) : null;
}

export function campaignMoney(rows: CampaignMoneyRow[]): CurrencyMoney {
  const groups = new Map<string, { budget: Decimal; spend: Decimal; count: number }>();
  for (const r of rows) {
    const cur = (r.budget_currency ?? "").trim().toUpperCase() || "USD";
    const g = groups.get(cur) ?? { budget: new Decimal(0), spend: new Decimal(0), count: 0 };
    g.count++;
    const b = dec(r.budget_total); if (b) g.budget = g.budget.plus(b);
    const s = dec(r.spend_recorded); if (s) g.spend = g.spend.plus(s);
    groups.set(cur, g);
  }
  const by_currency = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, g]) => ({
      currency, count: g.count,
      sums: { budget_allocated: g.budget.toFixed(), spend_recorded: g.spend.toFixed() },
    }));
  return { by_currency, currencies: by_currency.map((g) => g.currency), mixed_currency: by_currency.length > 1 };
}

/**
 * When the UI flag is on and the stats response has no `money` block (older API), build it
 * from the workspace's campaign list (same table and scope as /campaigns/stats). Returns null
 * when the flag is off or the list cannot be read — callers then keep their previous display.
 */
export async function fetchCampaignMoney(): Promise<CurrencyMoney | null> {
  if (!i18nUiEnabled()) return null;
  try {
    const res = await api.get("/api/v1/campaigns");
    const rows = res?.success ? res.data : res;
    return Array.isArray(rows) ? campaignMoney(rows as CampaignMoneyRow[]) : null;
  } catch {
    return null;
  }
}
