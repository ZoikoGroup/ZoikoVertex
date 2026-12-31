/** Per-currency campaign totals built in the browser for APIs without the `money` block. */
import { describe, it, expect, vi, afterEach } from "vitest";

const get = vi.fn();
vi.mock("@/lib/api", () => ({ api: { get: (...a: unknown[]) => get(...a) } }));

import { campaignMoney, fetchCampaignMoney } from "../campaignMoney";

describe("campaignMoney (mirrors backend nativeTotals)", () => {
  it("groups by each campaign's own currency, Decimal sums, never mixes currencies", () => {
    const m = campaignMoney([
      { budget_currency: "INR", budget_total: "250000.00", spend_recorded: "61234.50" },
      { budget_currency: "inr", budget_total: 0.1, spend_recorded: 0.2 },
      { budget_currency: "USD", budget_total: 1500, spend_recorded: "412.37" },
      { budget_currency: null, budget_total: "10", spend_recorded: null },     // missing → USD, as the backend does
      { budget_currency: "EUR", budget_total: "abc", spend_recorded: "5" },    // invalid value left out
    ]);
    expect(m.currencies).toEqual(["EUR", "INR", "USD"]);
    expect(m.mixed_currency).toBe(true);
    expect(m.by_currency.find((g) => g.currency === "INR")).toEqual({ currency: "INR", count: 2, sums: { budget_allocated: "250000.1", spend_recorded: "61234.7" } });
    expect(m.by_currency.find((g) => g.currency === "USD")!.sums).toEqual({ budget_allocated: "1510", spend_recorded: "412.37" });
    expect(m.by_currency.find((g) => g.currency === "EUR")!.sums).toEqual({ budget_allocated: "0", spend_recorded: "5" });
  });

  it("single-currency workspace is not mixed", () => {
    const m = campaignMoney([{ budget_currency: "INR", budget_total: "100", spend_recorded: "1" }]);
    expect(m.mixed_currency).toBe(false);
    expect(m.by_currency[0].currency).toBe("INR");
  });
});

describe("fetchCampaignMoney", () => {
  afterEach(() => { vi.unstubAllEnvs(); get.mockReset(); });

  it("makes no request when the UI flag is off", async () => {
    expect(await fetchCampaignMoney()).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("builds totals from the workspace campaign list when on; null on failure", async () => {
    vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true");
    get.mockResolvedValueOnce({ success: true, data: [{ budget_currency: "INR", budget_total: "250000", spend_recorded: "100" }] });
    const m = await fetchCampaignMoney();
    expect(get).toHaveBeenCalledWith("/api/v1/campaigns");
    expect(m!.by_currency[0]).toMatchObject({ currency: "INR", sums: { budget_allocated: "250000", spend_recorded: "100" } });
    get.mockRejectedValueOnce(new Error("down"));
    expect(await fetchCampaignMoney()).toBeNull();
  });
});
