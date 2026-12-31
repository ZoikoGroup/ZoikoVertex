/**
 * Translator and currency converter: swap, clear, detection override, quota,
 * session history, poll retry, currency search, reset, copy, conversion
 * history, official-rate attribution, and automated accessibility checks
 * (axe-core in jsdom: structure, names, ARIA; colour contrast needs a real
 * browser and is not checked here).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, waitFor, act } from "@testing-library/react";
import { screen, within } from "@testing-library/dom";
import { NextIntlClientProvider } from "next-intl";
import axe from "axe-core";
import en from "../../../../messages/en-US.json";
import { filterCurrencies } from "@/components/tools/CurrencyConverterPanel";
import { isTransientError } from "@/components/tools/TranslatorPanel";
import { I18nFxError } from "../client";
import { currencyDisplayName } from "../money";

vi.mock("@/lib/api", () => ({
  resolveAuth: vi.fn(async () => ({ ok: true, headers: { Authorization: "Bearer t" } })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }),
  });
}

const wrap = (ui: React.ReactNode) => <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>;

type Handler = (init?: RequestInit) => unknown | { __status: number; error: Record<string, unknown> };
function mockFetch(routes: Record<string, Handler>) {
  const calls: Array<[string, RequestInit | undefined]> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    const h = routes[`${init?.method ?? "GET"} ${url.replace(/\?.*$/, "")}`];
    if (!h) return new Response(JSON.stringify({ success: false, error: { code: "NOT_FOUND", message: "nf" } }), { status: 404 });
    const out = h(init) as { __status?: number; error?: unknown };
    if (out && typeof out === "object" && "__status" in out) {
      return new Response(JSON.stringify({ success: false, error: out.error }), { status: out.__status });
    }
    return new Response(JSON.stringify({ success: true, data: out }), { status: 200 });
  }));
  return calls;
}

async function a11y(container: HTMLElement) {
  const r = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

const CAPS = {
  features: { I18N_PREFERENCES: true, TRANSLATION: true, FX: true, FX_INGESTION: false, FX_REPORTING: false },
  ui_locales: [], unreviewed_preview: false, format_locales: ["en-US"], currencies: null,
  translation: { service_status: "UP", limits: { max_code_points: 10000, max_utf8_bytes: 40960, file_uploads: false },
    pairs: [
      { source: "en", target: "ar", validation_status: "PENDING_HUMAN_REVIEW", enabled: true },
      { source: "ar", target: "en", validation_status: "PENDING_HUMAN_REVIEW", enabled: true },
    ] },
};
const job = (over: Record<string, unknown> = {}) => ({
  job_id: "j1", status: "COMPLETED", source_locale: "en", target_locale: "ar", model_id: "opus-mt-en-ar", pair_validated: false,
  risk_class: "LOW", warnings: [], error: null, result: "مرحبا", machine_generated: true, ...over,
});

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("TranslatorPanel features", () => {
  it("shows quota, detection with override, swap translates back, session history restores, clear empties", async () => {
    const calls = mockFetch({
      "GET /api/v1/translations/quota": () => ({ period: "2026-12", committed: 1200, reserved: 0, limit: 500000, remaining: 498800, unit: "unicode_code_points" }),
      "POST /api/v1/translations": () => job({ detection: { language: "en", confidence: 0.97, method: "script+lexicon" } }),
    });
    const { default: Panel } = await import("@/components/tools/TranslatorPanel");
    const { baseElement } = render(wrap(<Panel open onClose={() => {}} capabilities={CAPS as never} />));
    expect(await screen.findByText("1,200 of 500,000 characters used this month")).toBeDefined();

    const swap = screen.getByRole("button", { name: "Swap languages and translate back" }) as HTMLButtonElement;
    expect(swap.disabled).toBe(true);   // source is "auto" and nothing detected yet

    fireEvent.change(screen.getByPlaceholderText(/Paste or type/), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    const region = await screen.findByRole("region", { name: "Machine translation" });
    expect(within(region).getByText("Detected: English.")).toBeDefined();
    expect(await a11y(baseElement as HTMLElement)).toEqual([]);

    fireEvent.click(within(region).getByRole("button", { name: "Use as source language" }));
    expect((screen.getByRole("combobox", { name: "From" }) as HTMLSelectElement).value).toBe("en");

    expect(swap.disabled).toBe(false);  // en→ar done, ar→en is enabled
    fireEvent.click(swap);
    expect((screen.getByRole("combobox", { name: "From" }) as HTMLSelectElement).value).toBe("ar");
    expect((screen.getByRole("combobox", { name: "To" }) as HTMLSelectElement).value).toBe("en");
    expect((screen.getByPlaceholderText(/Paste or type/) as HTMLTextAreaElement).value).toBe("مرحبا");

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect((screen.getByPlaceholderText(/Paste or type/) as HTMLTextAreaElement).value).toBe("");

    expect(screen.getByText("This session (1)")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Restore “Hello”" }));
    expect((screen.getByPlaceholderText(/Paste or type/) as HTMLTextAreaElement).value).toBe("Hello");
    expect((screen.getByRole("combobox", { name: "From" }) as HTMLSelectElement).value).toBe("en");
    // Session history is memory only: nothing about it is sent to the server or stored.
    expect(calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1);
  });

  it("hides the quota line when it cannot be read", async () => {
    mockFetch({});
    const { default: Panel } = await import("@/components/tools/TranslatorPanel");
    render(wrap(<Panel open onClose={() => {}} capabilities={CAPS as never} />));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/characters used this month/)).toBeNull();
  });

  it("retries a transient poll failure and then shows the result", async () => {
    let polls = 0;
    mockFetch({
      "POST /api/v1/translations": () => job({ status: "PROCESSING", result: undefined }),
      "GET /api/v1/translations/j1": () => (++polls === 1
        ? { __status: 503, error: { code: "PROVIDER_UNAVAILABLE", message_key: "errors.provider_unavailable", message: "down", retryable: true } }
        : job()),
    });
    const { default: Panel } = await import("@/components/tools/TranslatorPanel");
    render(wrap(<Panel open onClose={() => {}} capabilities={CAPS as never} />));
    fireEvent.change(screen.getByPlaceholderText(/Paste or type/), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(await screen.findByText("Connection interrupted. Retrying…", {}, { timeout: 3000 })).toBeDefined();
    const region = await screen.findByRole("region", { name: "Machine translation" }, { timeout: 5000 });
    expect(within(region).getByText("مرحبا")).toBeDefined();
    expect(polls).toBe(2);
  }, 10_000);

  it("reads the text with GET when POST returns an already COMPLETED job without it (repeat request)", async () => {
    // The backend's POST never includes `result`; a repeat request within the TTL is answered 200 COMPLETED.
    let gets = 0;
    mockFetch({
      "POST /api/v1/translations": () => job({ result: undefined }),
      "GET /api/v1/translations/j1": () => { gets++; return job(); },
    });
    const { default: Panel } = await import("@/components/tools/TranslatorPanel");
    render(wrap(<Panel open onClose={() => {}} capabilities={CAPS as never} />));
    fireEvent.change(screen.getByPlaceholderText(/Paste or type/), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    const region = await screen.findByRole("region", { name: "Machine translation" });
    expect(within(region).getByText("مرحبا")).toBeDefined();
    expect(screen.queryByText("Something went wrong. Please try again.")).toBeNull();
    expect(gets).toBe(1);
  });

  it("does not retry non-transient errors", () => {
    expect(isTransientError(new I18nFxError(503, { code: "PROVIDER_UNAVAILABLE", message_key: "", message: "" }))).toBe(true);
    expect(isTransientError(new I18nFxError(0, { code: "NETWORK", message_key: "", message: "" }))).toBe(true);
    expect(isTransientError(new I18nFxError(404, { code: "NOT_FOUND", message_key: "", message: "" }))).toBe(false);
    expect(isTransientError(new I18nFxError(401, { code: "AUTH_EXPIRED", message_key: "", message: "", retryable: true }))).toBe(false);
    expect(isTransientError(new Error("x"))).toBe(false);
  });
});

const CURRENCIES = [
  { code: "USD", numeric: "840", exponent: 2, name: "US Dollar" },
  { code: "AED", numeric: "784", exponent: 2, name: "UAE Dirham" },
  { code: "INR", numeric: "356", exponent: 2, name: "Indian Rupee" },
  { code: "JPY", numeric: "392", exponent: 0, name: "Yen" },
];

describe("CurrencyConverterPanel features", () => {
  it("filterCurrencies matches code or name and keeps the current selections", () => {
    expect(filterCurrencies(CURRENCIES, "rupee", []).map((c) => c.code)).toEqual(["INR"]);
    expect(filterCurrencies(CURRENCIES, "jp", ["USD"]).map((c) => c.code)).toEqual(["USD", "JPY"]);
    expect(filterCurrencies(CURRENCIES, "  ", []).length).toBe(4);
  });

  it("finds currencies by their CLDR name in the UI locale, keeping the ISO name searchable", () => {
    expect(filterCurrencies(CURRENCIES, "roupie", [], "fr-FR").map((c) => c.code)).toEqual(["INR"]);
    expect(filterCurrencies(CURRENCIES, "रुपया", [], "hi-IN").map((c) => c.code)).toEqual(["INR"]);
    expect(filterCurrencies(CURRENCIES, "円", [], "ja-JP").map((c) => c.code)).toEqual(["JPY"]);
    expect(filterCurrencies(CURRENCIES, "rupee", [], "ar-SA").map((c) => c.code)).toEqual(["INR"]);
    expect(currencyDisplayName("INR", "fr-FR", "Indian Rupee")).toBe("roupie indienne");
    expect(currencyDisplayName("ZZZ", "fr-FR", "Fallback")).toBe("Fallback");
    expect(currencyDisplayName("INR", "not a locale!", "Indian Rupee")).toBe("Indian Rupee");
  });

  it("labels a Finance-approved official rate with its attribution, offers copy/reset, lists history", async () => {
    let history: unknown[] = [];
    mockFetch({
      "GET /api/v1/fx/currencies": () => ({ catalog_version: "c", live_rates: false, currencies: CURRENCIES }),
      "GET /api/v1/fx/status": () => ({ available: true, provider: "FRANKFURTER", dataset: "BLENDED", effective_date: "2026-12-22", live_rates: false,
        official_rates: { status: "LOADED", version: "fixture-1", entries: [{ id: "OR-1", base: "USD", quote: "AED" }] } }),
      "GET /api/v1/fx/conversions": () => history,
      "POST /api/v1/fx/conversions": () => {
        history = [{ conversion_id: "c1", created_at: "2026-12-23T09:00:00Z", purpose: "indicative", amount: "100", from: "USD", to: "AED",
          rate: "3.6725", result: "367.25", result_exponent: 2, method: "OFFICIAL", freshness: "FRESH", official_rate_id: "OR-1" }];
        return { conversion_id: "c1", amount: "100", from: "USD", to: "AED", rate: "3.6725", result: "367.25", result_exponent: 2,
          method: "OFFICIAL", provider: "TEST_FIXTURE", dataset: "FINANCE_APPROVED", asOf: "2026-12-01", freshness: "FRESH",
          indicative: true, certified: false, warnings: ["POLICY_NOT_APPROVED"],
          officialRate: { id: "OR-1", version: "fixture-1", source: "TEST_FIXTURE", reference: "fixture-ref", approved_at: "2026-12-01T10:00:00Z", effective_from: "2026-12-01", expires_at: "2027-01-01" } };
      },
    });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { default: Panel } = await import("@/components/tools/CurrencyConverterPanel");
    const { baseElement } = render(wrap(<Panel open onClose={() => {}} initialFrom="USD" initialTo="AED" />));
    expect(await screen.findByText(/1 Finance-approved official rate in force/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Convert" }));
    const region = await screen.findByRole("region", { name: "Converted amount" });
    expect(within(region).getByText(/Finance-approved official rate$/)).toBeDefined();
    expect(within(region).getByText("Official rate OR-1 from TEST_FIXTURE (ref. fixture-ref), valid 2026-12-01 to 2027-01-01.")).toBeDefined();
    expect(within(region).getByText(/Not certified for billing/)).toBeDefined();
    fireEvent.click(within(region).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String((writeText.mock.calls[0] as unknown[])[0]).replace(/\s/g, " ")).toBe("AED 367.25");
    expect(await screen.findByText("Your recent conversions (1)")).toBeDefined();
    expect(await a11y(baseElement as HTMLElement)).toEqual([]);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("100");
    expect(screen.queryByRole("region", { name: "Converted amount" })).toBeNull();
  });

  it("search narrows both selects and announces the count", async () => {
    mockFetch({
      "GET /api/v1/fx/currencies": () => ({ catalog_version: "c", live_rates: false, currencies: CURRENCIES }),
      "GET /api/v1/fx/status": () => ({ available: false, live_rates: false }),
    });
    const { default: Panel } = await import("@/components/tools/CurrencyConverterPanel");
    render(wrap(<Panel open onClose={() => {}} initialFrom="USD" initialTo="AED" />));
    await screen.findByText(/No exchange rates have been loaded yet/);
    await act(async () => { fireEvent.change(screen.getByRole("searchbox", { name: "Search currencies" }), { target: { value: "rupee" } }); });
    const from = screen.getByRole("combobox", { name: "From" });
    expect(within(from).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual(["USD", "AED", "INR"]);
    expect(screen.getByText("1 currency matches")).toBeDefined();
    // A non-official result never shows official attribution.
    expect(screen.queryByText(/Official rate/)).toBeNull();
  });
});
