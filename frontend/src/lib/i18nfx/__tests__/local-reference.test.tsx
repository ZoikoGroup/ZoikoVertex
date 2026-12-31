/**
 * Local-development display-currency fallback (ECB reference via Frankfurter) for a frontend
 * whose API has no i18n/FX routes. Fixture numbers below are ILLUSTRATIVE test inputs, not
 * published rates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import { screen, waitFor } from "@testing-library/dom";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import { __resetCapabilitiesCacheForTests } from "../useCapabilities";
import { DisplayPrefsProvider, displayAmount } from "../displayPrefs";
import { isoDisplayCurrencies } from "../iso4217";
import { buildLocalDisplayRates, parseEcbReference, LOCAL_FX_STORAGE_KEY, localFxReferenceEnabled } from "../localReference";
import Money from "@/components/i18n/Money";
import DisplayCurrencyNote from "@/components/i18n/DisplayCurrencyNote";

vi.mock("@/lib/api", () => ({ resolveAuth: vi.fn(async () => ({ ok: true, headers: { Authorization: "Bearer t" } })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/dashboard" }));

// Raw JSON text (as the upstream sends it): a JS literal would already be rounded to a double.
const RAW = '[{"date":"2026-12-24","base":"EUR","quote":"USD","rate":1.25},' +
  '{"date":"2026-12-24","base":"EUR","quote":"GBP","rate":0.8},' +
  '{"date":"2026-12-24","base":"EUR","quote":"INR","rate":100.123456789012345},' +
  '{"date":"2026-12-24","base":"EUR","quote":"EUR","rate":1.0}]';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
  };
}
const NOW = new Date("2026-12-25T10:00:00Z");

describe("ECB reference parsing and rates (Decimal only)", () => {
  it("keeps upstream digits exactly (no float round-trip)", () => {
    const ref = parseEcbReference(RAW);
    expect(ref.date).toBe("2026-12-24");
    expect(ref.quotes.INR).toBe("100.123456789012345");
    expect(ref.quotes.EUR).toBe("1");
  });

  it("builds DIRECT, INVERSE and CROSS rates into the display currency", () => {
    const ref = parseEcbReference(RAW);
    const eur = buildLocalDisplayRates(ref, "EUR", "t", NOW)!;
    expect(eur.rates.USD).toMatchObject({ rate: "0.8", method: "INVERSE", status: "INDICATIVE", observed_on: "2026-12-24" });
    const usd = buildLocalDisplayRates(ref, "USD", "t", NOW)!;
    expect(usd.rates.EUR).toMatchObject({ rate: "1.25", method: "DIRECT" });
    expect(usd.rates.GBP).toMatchObject({ rate: "1.5625", method: "CROSS" });   // 1.25 / 0.8
    expect(usd).toMatchObject({ indicative: true, certified: false, live_rates: false, rate_type: "DAILY_REFERENCE", freshness: "FRESH" });
    expect(usd.warnings).toContain("LOCAL_DEV_REFERENCE_NOT_GOVERNED");
    // 1.15 USD → EUR: 1.15 × 0.8 = 0.92
    expect(displayAmount("1.15", "USD", { formatLocale: "en-US", displayCurrency: "EUR", rates: eur })!.converted).toBe("€0.92");
  });

  it("refuses an unknown display currency, data older than 7 days, and malformed input", () => {
    const ref = parseEcbReference(RAW);
    expect(buildLocalDisplayRates(ref, "XYZ", "t", NOW)).toBeNull();
    expect(buildLocalDisplayRates(ref, "USD", "t", new Date("2027-01-05T00:00:00Z"))).toBeNull();
    expect(buildLocalDisplayRates(ref, "USD", "t", new Date("2026-12-30T00:00:00Z"))!.freshness).toBe("STALE");
    expect(() => parseEcbReference("[]")).toThrow();
    expect(() => parseEcbReference(JSON.stringify([{ date: "2026-12-24", base: "USD", quote: "EUR", rate: 1 }]))).toThrow();
    expect(() => parseEcbReference(JSON.stringify([{ date: "2026-12-24", base: "EUR", quote: "USD", rate: -1 }]))).toThrow();
    expect(() => parseEcbReference(JSON.stringify([
      { date: "2026-12-24", base: "EUR", quote: "USD", rate: 1 }, { date: "2026-12-23", base: "EUR", quote: "GBP", rate: 1 },
    ]))).toThrow();
  });

  it("is off by default and in production builds", () => {
    expect(localFxReferenceEnabled()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    expect(localFxReferenceEnabled()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(localFxReferenceEnabled()).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("dev route", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("answers 404 unless enabled; validates `to`; never calls upstream when off", async () => {
    const upstream = vi.fn(async (_url: string) => new Response(RAW, { status: 200 }));
    vi.stubGlobal("fetch", upstream);
    const { GET } = await import("@/app/api/i18nfx-local/display-rates/route");
    expect((await GET(new Request("http://x/api/i18nfx-local/display-rates?to=EUR"))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    expect((await GET(new Request("http://x/api/i18nfx-local/display-rates?to=eur;"))).status).toBe(422);
    const ok = await GET(new Request("http://x/api/i18nfx-local/display-rates?to=GBP"));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.data.to).toBe("GBP");
    expect(body.data.provider).toMatch(/ECB.*local development/);
    expect(String(upstream.mock.calls[0][0])).toBe("https://api.frankfurter.dev/v2/providers/ECB/rates?base=EUR");
  });
});

describe("header Currency on a frontend whose API has no i18n/FX routes", () => {
  beforeEach(() => {
    __resetCapabilitiesCacheForTests();
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("sessionStorage", memoryStorage());
    vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  function stubFetch() {
    const ref = parseEcbReference(RAW);
    const calls: { url: string; method: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url); calls.push({ url: u, method: init?.method ?? "GET" });
      if (u.startsWith("/api/i18nfx-local/display-rates")) {
        const to = new URL(u, "http://x").searchParams.get("to");
        const data = to ? buildLocalDisplayRates(ref, to, "2026-12-25T00:00:00Z", NOW) : { currencies: Object.keys(ref.quotes).sort(), effective_date: ref.date };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 }); // the API has no i18n/FX routes
    }));
    return calls;
  }

  const ui = async (locale = "en-US") => {
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    return render(
      <NextIntlClientProvider locale={locale} messages={en}>
        <DisplayPrefsProvider>
          <CurrencySelector />
          <DisplayCurrencyNote />
          <p data-testid="amount"><Money value="1.15" currency="USD" fallback="$1.15" /></p>
        </DisplayPrefsProvider>
      </NextIntlClientProvider>,
    );
  };

  it("stays disabled without the local-reference flag (no local route call)", async () => {
    const calls = stubFetch();
    await ui();
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect((screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement).disabled).toBe(true);
    expect(calls.some((c) => c.url.startsWith("/api/i18nfx-local"))).toBe(false);
  });

  it("with the flag: choose EUR → converted at once, labelled, kept in this browser, nothing saved server-side", async () => {
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    const calls = stubFetch();
    await ui();
    const sel = await waitFor(() => {
      const s = screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement;
      expect(s.disabled).toBe(false);
      return s;
    }, { timeout: 3000 });
    // Every current ISO 4217 fiat currency is offered; the ones the ECB reference quotes come
    // first in their own group, the rest are labelled as having no exchange rate.
    const groups = [...sel.querySelectorAll("optgroup")];
    expect(groups.map((g) => g.label)).toEqual([en.displayCurrency.groupWithRate, en.displayCurrency.groupNoRate]);
    expect([...groups[0].querySelectorAll("option")].map((o) => o.value)).toEqual(["EUR", "GBP", "INR", "USD"]);
    expect(sel.options[0].value).toBe("XXX");          // "Original currency" (ISO 4217 XXX = no currency)
    expect(sel.value).toBe("XXX");                      // nothing saved, no default configured → original currency
    expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBeNull();
    expect(sel.options.length).toBe(1 + isoDisplayCurrencies().length);
    expect([...groups[1].querySelectorAll("option")].map((o) => o.value)).toEqual(expect.arrayContaining(["JPY", "KWD", "ISK", "VND"]));
    await act(async () => { fireEvent.change(sel, { target: { value: "EUR" } }); });
    await waitFor(() => expect(screen.getByTestId("amount").textContent).toContain("€0.92"));
    expect(screen.getByTestId("amount").textContent).toContain("($1.15)");
    expect(screen.getByRole("note").textContent).toMatch(/ECB via Frankfurter \(local development\)/);
    expect(screen.getByRole("note").textContent).toMatch(/2026-12-24/);
    expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBe("EUR");
    expect(calls.some((c) => c.method !== "GET")).toBe(false);
    // Back to original: saved explicitly, so a configured default does not replace it after reload.
    await act(async () => { fireEvent.change(sel, { target: { value: "XXX" } }); });
    await waitFor(() => expect(screen.getByTestId("amount").textContent).toBe("$1.15"));
    expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBe("XXX");
    expect(sel.value).toBe("XXX");
  });

  it("with a configured default (NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY=USD): nothing saved → US dollars (display only, original kept)", async () => {
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    vi.stubEnv("NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY", "USD");
    stubFetch();
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(
      <NextIntlClientProvider locale="en-US" messages={en}>
        <DisplayPrefsProvider>
          <CurrencySelector />
          <p data-testid="eur"><Money value="1.00" currency="EUR" fallback="€1.00" /></p>
        </DisplayPrefsProvider>
      </NextIntlClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("eur").textContent).toMatch(/\$.*\(€1\.00\)/), { timeout: 3000 });
    expect((screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement).value).toBe("USD");
    expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBeNull();
  });

  it("no default configured, or an invalid one (XAU, lower case): nothing saved → original currency, nothing converted", async () => {
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    for (const v of ["", "XAU", "usd"]) {
      vi.stubEnv("NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY", v);
      stubFetch();
      const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
      const r = render(
        <NextIntlClientProvider locale="en-US" messages={en}>
          <DisplayPrefsProvider>
            <CurrencySelector />
            <p data-testid="eur"><Money value="1.00" currency="EUR" fallback="€1.00" /></p>
          </DisplayPrefsProvider>
        </NextIntlClientProvider>,
      );
      const sel = await waitFor(() => { const s = screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement; expect(s.disabled).toBe(false); return s; }, { timeout: 3000 });
      expect(sel.value).toBe("XXX");
      expect(screen.getByTestId("eur").textContent).toBe("€1.00");
      r.unmount();
    }
  });

  it("with a configured default: a saved 'Original currency' choice is kept after reload (default not applied)", async () => {
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    vi.stubEnv("NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY", "USD");
    window.localStorage.setItem(LOCAL_FX_STORAGE_KEY, "XXX");
    stubFetch();
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(
      <NextIntlClientProvider locale="en-US" messages={en}>
        <DisplayPrefsProvider>
          <CurrencySelector />
          <p data-testid="eur"><Money value="1.00" currency="EUR" fallback="€1.00" /></p>
        </DisplayPrefsProvider>
      </NextIntlClientProvider>,
    );
    const sel = await waitFor(() => { const s = screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement; expect(s.disabled).toBe(false); return s; }, { timeout: 3000 });
    expect(sel.value).toBe("XXX");
    expect(screen.getByTestId("eur").textContent).toBe("€1.00");
  });

  it("with the flag: a saved choice is applied after reload", async () => {
    vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
    window.localStorage.setItem(LOCAL_FX_STORAGE_KEY, "GBP");
    stubFetch();
    await ui();
    await waitFor(() => expect(screen.getByTestId("amount").textContent).toContain("£0.74"), { timeout: 3000 }); // 1.15 × 0.64 = 0.736
  });

  describe("one-time currency suggestion after a language choice", () => {
    it("offers EUR after choosing German when no currency is set; accepting applies it and it is not offered again", async () => {
      vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
      stubFetch();
      const { queueCurrencySuggestion } = await import("../currencySuggestion");
      queueCurrencySuggestion("de-DE");
      const r = await ui("de-DE");
      const box = await waitFor(() => { const b = document.querySelector("[data-zv-currency-suggestion]"); expect(b).not.toBeNull(); return b!; }, { timeout: 3000 });
      expect(box.getAttribute("data-zv-currency-suggestion")).toBe("EUR");
      expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBeNull(); // nothing applied automatically
      await act(async () => { fireEvent.click(screen.getByText(en.displayCurrency.suggestAccept.replace("{code}", "EUR"))); });
      await waitFor(() => expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBe("EUR"));
      expect(document.querySelector("[data-zv-currency-suggestion]")).toBeNull();
      r.unmount();
      queueCurrencySuggestion("de-DE");                  // same language again → not offered twice
      expect(window.sessionStorage.getItem("zv_currency_suggestion_pending")).toBeNull();
    });

    it("never questions or replaces an existing currency preference", async () => {
      vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
      window.localStorage.setItem(LOCAL_FX_STORAGE_KEY, "GBP");
      stubFetch();
      const { queueCurrencySuggestion } = await import("../currencySuggestion");
      queueCurrencySuggestion("hi-IN");
      await ui("hi-IN");
      await waitFor(() => expect(screen.getByTestId("amount").textContent).toContain("£"), { timeout: 3000 });
      await waitFor(() => expect(window.sessionStorage.getItem("zv_currency_suggestion_pending")).toBeNull());
      expect(document.querySelector("[data-zv-currency-suggestion]")).toBeNull();
      expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBe("GBP");
    });

    it("'Not now' changes nothing", async () => {
      vi.stubEnv("NEXT_PUBLIC_FX_LOCAL_REFERENCE", "true");
      stubFetch();
      const { queueCurrencySuggestion } = await import("../currencySuggestion");
      queueCurrencySuggestion("en-GB");
      await ui("en-GB");
      await waitFor(() => expect(document.querySelector("[data-zv-currency-suggestion]")).not.toBeNull(), { timeout: 3000 });
      await act(async () => { fireEvent.click(screen.getByText(en.displayCurrency.suggestDismiss)); });
      expect(document.querySelector("[data-zv-currency-suggestion]")).toBeNull();
      expect(window.localStorage.getItem(LOCAL_FX_STORAGE_KEY)).toBeNull();
      expect(screen.getByTestId("amount").textContent).toBe("US$1.15"); // en-GB formatting of the original; not converted
      expect(screen.getByTestId("amount").querySelector("[data-zv-money=converted]")).toBeNull();
    });
  });
});
