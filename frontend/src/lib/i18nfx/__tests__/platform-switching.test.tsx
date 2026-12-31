/**
 * Platform-wide language and display-currency switching (header controls).
 *
 * Covers: persistence (saved per user/workspace, applied without sign-out), locale
 * formatting, currency precision, the original amount staying visible, fallback,
 * permissions/feature gating, flag-off parity, and screen-reader text.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import { screen, waitFor, within } from "@testing-library/dom";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { readFileSync } from "fs";
import { join } from "path";
import en from "../../../../messages/en-US.json";
import { __resetCapabilitiesCacheForTests } from "../useCapabilities";
import { displayAmount, useLocaleFormat, DisplayPrefsProvider } from "../displayPrefs";
import type { DisplayRates } from "../client";
import Money from "@/components/i18n/Money";
import DisplayCurrencyNote from "@/components/i18n/DisplayCurrencyNote";

vi.mock("@/lib/api", () => ({ resolveAuth: vi.fn(async () => ({ ok: true, headers: { Authorization: "Bearer t" } })) }));
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }), usePathname: () => "/dashboard" }));

const wrap = (ui: React.ReactNode, locale = "en-US", messages: unknown = en) =>
  <NextIntlClientProvider locale={locale} messages={messages as typeof en}>{ui}</NextIntlClientProvider>;

// Illustrative test fixture only (not a real published rate).
const RATES: DisplayRates = {
  to: "EUR", to_exponent: 2, purpose: "display", provider: "TEST_PROVIDER", dataset: "TEST", rate_type: "DAILY_REFERENCE",
  effective_date: "2026-12-23", retrieved_at: "2026-12-23T16:00:00Z", freshness: "FRESH", fresh_until: "2026-12-24T16:00:00Z",
  policy_version: "test", indicative: true, certified: false, live_rates: false, warnings: [],
  rates: {
    USD: { rate: "0.5", method: "INVERSE", observed_on: "2026-12-23", status: "INDICATIVE" },
    JPY: { rate: "0.01", method: "CROSS", observed_on: "2026-12-23", status: "INDICATIVE" },
  },
  unavailable: {},
} as unknown as DisplayRates;

const prefsWith = (display_currency: string | null) => ({ formatLocale: "en-US", displayCurrency: display_currency, rates: RATES });

describe("displayAmount (presentation only, Decimal arithmetic)", () => {
  it("converts with exact decimals and HALF_EVEN at the target minor unit", () => {
    // 0.125 USD × 0.5 = 0.0625 EUR → 0.06 (half-even); a float path would also be fine here,
    // so use a value floats get wrong: 0.1 + 0.2 style — 1.15 × 0.5 = 0.575 → 0.58 (half-even keeps 8).
    expect(displayAmount("1.15", "USD", prefsWith("EUR"))!.converted).toBe("€0.58");
    expect(displayAmount("0.125", "USD", prefsWith("EUR"))!.converted).toBe("€0.06");
    expect(displayAmount("12345678901234.99", "USD", prefsWith("EUR"))!.converted).toBe("€6,172,839,450,617.50");
  });

  it("keeps the original amount and its currency exponent", () => {
    const a = displayAmount("500", "JPY", prefsWith("EUR"))!;
    expect(a.original).toBe("¥500");
    expect(a.converted).toBe("€5.00");
    expect(a.detail).toMatchObject({ from: "JPY", to: "EUR", rate: "0.01", provider: "TEST_PROVIDER", date: "2026-12-23", status: "INDICATIVE" });
  });

  it("does not convert without a display currency, for the same currency, or without a rate", () => {
    expect(displayAmount("10", "USD", prefsWith(null))!.converted).toBeNull();
    expect(displayAmount("10", "EUR", prefsWith("EUR"))!.converted).toBeNull();
    expect(displayAmount("10", "GBP", prefsWith("EUR"))!.converted).toBeNull(); // no GBP rate: never invented
    expect(displayAmount("10", "USD", { ...prefsWith("GBP") })!.converted).toBeNull(); // rates are for EUR, not GBP
  });

  it("refuses unknown currency or non-numeric values instead of guessing", () => {
    expect(displayAmount("10", null, prefsWith("EUR"))).toBeNull();
    expect(displayAmount("", "USD", prefsWith("EUR"))).toBeNull();
    expect(displayAmount("abc", "USD", prefsWith("EUR"))).toBeNull();
  });

  it("formats for the chosen locale (fr-FR separators)", () => {
    const a = displayAmount("1234.5", "USD", { formatLocale: "fr-FR", displayCurrency: "EUR", rates: RATES })!;
    expect(a.converted!.replace(/\s/g, " ")).toBe("617,25 €");
  });
});

describe("Money and useLocaleFormat with the feature OFF (default)", () => {
  beforeEach(() => { __resetCapabilitiesCacheForTests(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("Money renders the page's original markup unchanged and makes no request", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { container } = render(wrap(<DisplayPrefsProvider><p><Money value="10" currency="USD" fallback={<b>$10.00</b>} /></p><DisplayCurrencyNote /></DisplayPrefsProvider>));
    expect(container.innerHTML).toBe("<p><b>$10.00</b></p>");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Language and Currency stay visible in the header for every login, disabled, with no request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { default: LanguageSelector } = await import("@/components/tools/LanguageSelector");
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(wrap(<DisplayPrefsProvider><header><LanguageSelector /><CurrencySelector /></header></DisplayPrefsProvider>));
    const lang = document.getElementById("zv-ui-locale") as HTMLButtonElement;
    const cur = screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement;
    expect(lang.disabled).toBe(true);
    expect(lang.getAttribute("aria-label")).toBe(`${en.language.selectLabel}: English (United States)`);
    expect(lang.getAttribute("title")).toBe(en.language.unavailableHint);
    expect(cur.disabled).toBe(true);
    expect(cur.options[cur.selectedIndex].textContent).toBe(en.displayCurrency.original);
    expect(cur.getAttribute("title")).toBe(en.displayCurrency.unavailableHint);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("useLocaleFormat is exactly the original calls (browser default, or the hard-coded locale)", () => {
    function Probe() {
      const lf = useLocaleFormat();
      const d = "2026-03-05T14:07:00Z";
      return <pre data-testid="probe">{JSON.stringify([
        lf.date(d, { month: "short", day: "numeric" }),
        lf.date(d, { month: "short", day: "numeric", year: "numeric" }, "en-US"),
        lf.number(1234567.891),
        lf.dateTime(d),
      ])}</pre>;
    }
    render(wrap(<DisplayPrefsProvider><Probe /></DisplayPrefsProvider>));
    const out = JSON.parse(screen.getByTestId("probe").textContent!);
    const d = new Date("2026-03-05T14:07:00Z");
    expect(out).toEqual([
      d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      (1234567.891).toLocaleString(),
      d.toLocaleString(),
    ]);
  });
});

/* ── Feature ON: a tiny fake backend that persists preferences ───────────────── */

const CAPS = (fx = true) => ({
  features: { I18N_PREFERENCES: true, TRANSLATION: false, FX: fx, FX_INGESTION: false, FX_REPORTING: false },
  ui_locales: [
    { tag: "en-US", direction: "ltr", autonym: "English (United States)", catalog_status: "REVIEWED", enabled: true },
    { tag: "fr-FR", direction: "ltr", autonym: "Français", catalog_status: "MACHINE_DRAFT_UNREVIEWED", enabled: true },
  ],
  unreviewed_preview: true,
  format_locales: ["en-US", "en-GB", "fr-FR", "es-ES", "pt-BR"],
  translation: null,
  currencies: { catalog_version: "c", live_rates: false, currencies: [
    { code: "EUR", numeric: "978", exponent: 2, name: "Euro" },
    { code: "USD", numeric: "840", exponent: 2, name: "US Dollar" },
  ] },
});

function fakeBackend(opts: { fx?: boolean; stored?: Record<string, unknown>; conflictOnce?: boolean } = {}) {
  let stored: Record<string, unknown> = { user_id: "u1", workspace_id: "w1", ui_locale: null, format_locale: null, target_locale: null, display_currency: null, timezone: null, version: 1, ...opts.stored };
  let conflict = !!opts.conflictOnce;
  const calls: { method: string; url: string; body?: unknown; ifMatch?: string }[] = [];
  const shape = () => ({
    stored, version: stored.version,
    resolved: {
      ui_locale: (stored.ui_locale as string) ?? "en-US", ui_locale_source: stored.ui_locale ? "user" : "default", direction: "ltr",
      format_locale: (stored.format_locale as string) ?? (stored.ui_locale as string) ?? "en-US", target_locale: null,
      display_currency: stored.display_currency ?? null, timezone: stored.timezone ?? null,
    },
  });
  const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined, ifMatch: headers["If-Match"] });
    if (url.endsWith("/global/capabilities")) return ok(CAPS(opts.fx ?? true));
    if (url.endsWith("/me/global-preferences") && method === "GET") return ok(shape());
    if (url.endsWith("/me/global-preferences") && method === "PATCH") {
      if (conflict) { // someone saved in another tab first
        conflict = false; stored = { ...stored, version: (stored.version as number) + 1 };
        return new Response(JSON.stringify({ success: false, error: { code: "VERSION_CONFLICT", message_key: "errors.version_conflict", message: "x" } }), { status: 409 });
      }
      if (headers["If-Match"] !== `"${stored.version}"`) return new Response("{}", { status: 409 });
      stored = { ...stored, ...JSON.parse(String(init!.body)), version: (stored.version as number) + 1 };
      return ok(shape());
    }
    if (url.includes("/fx/display-rates?to=EUR")) return ok(RATES);
    if (url.includes("/fx/display-rates")) return new Response(JSON.stringify({ success: false, error: { code: "FX_RATE_UNAVAILABLE", message_key: "errors.fx_rate_unavailable", message: "x" } }), { status: 503 });
    return new Response("{}", { status: 404 });
  });
  return { fetchImpl, calls, get stored() { return stored; } };
}

function Page() {
  // A stand-in for a dashboard page: a translated heading, a date, and an amount.
  const t = useTranslations("dashboard");
  const lf = useLocaleFormat();
  return (
    <main>
      <DisplayCurrencyNote />
      <h1>{t(Object.entries((en as unknown as Record<string, Record<string, string>>).dashboard).find(([, v]) => !/[{<]/.test(v))![0])}</h1>
      <p data-testid="date">{lf.date("2026-03-05T12:00:00Z", { day: "numeric", month: "long", year: "numeric" })}</p>
      <p data-testid="amount"><Money value="1.15" currency="USD" fallback="$1.15" /></p>
    </main>
  );
}

describe("header controls with the feature ON", () => {
  beforeEach(() => {
    __resetCapabilitiesCacheForTests();
    vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true");
    document.cookie = "zv_ui_locale=; max-age=0; path=/";
    routerRefresh.mockClear();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("Language still switches when the backend has no i18n/FX routes (cookie only, nothing saved); Currency stays disabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW", "true");
    vi.stubEnv("NEXT_PUBLIC_I18N_PREVIEW_LOCALES", "fr-FR,es-ES,pt-BR");
    const calls: { url: string; method: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "content-type": "application/json" } });
    }));
    const { default: LanguageSelector } = await import("@/components/tools/LanguageSelector");
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(wrap(<DisplayPrefsProvider><header><LanguageSelector /><CurrencySelector /></header></DisplayPrefsProvider>));
    const lang = document.getElementById("zv-ui-locale") as HTMLButtonElement;
    expect(lang.disabled).toBe(false);
    await act(async () => { fireEvent.click(lang); });
    // Spec order (ZoikoVertex_Global_Language_Dropdown v1.0), only the allowed previews; de/hi/ar/ja/zh stay off
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.getAttribute("data-tag"))).toEqual(["en-US", "es-ES", "fr-FR", "pt-BR"]);
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: /Español/ })); });
    expect(document.cookie).toMatch(/zv_ui_locale=es-ES/);
    await waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const cur = screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement;
    expect(cur.disabled).toBe(true); // no rates service → never an invented rate
    expect(calls.some((c) => c.url.includes("/fx/display-rates"))).toBe(false);
  });

  // The control is always rendered; wait until capabilities load and it becomes usable.
  const enabledCurrencySelect = () => waitFor(() => {
    const s = screen.getByLabelText(en.displayCurrency.selectLabel) as HTMLSelectElement;
    expect(s.disabled).toBe(false);
    return s;
  }, { timeout: 3000 });

  it("Currency: choosing EUR saves it (If-Match), then every amount converts at once — original kept, marked indicative", async () => {
    const be = fakeBackend();
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(wrap(<DisplayPrefsProvider><CurrencySelector /><Page /></DisplayPrefsProvider>));

    const select = await enabledCurrencySelect();
    expect(screen.getByTestId("amount").textContent).toBe("$1.15"); // nothing chosen → original only
    await act(async () => { fireEvent.change(select, { target: { value: "EUR" } }); });

    const patch = be.calls.find((c) => c.method === "PATCH")!;
    expect(patch.body).toEqual({ display_currency: "EUR" });
    expect(patch.ifMatch).toBe('"1"');
    expect(be.stored.display_currency).toBe("EUR"); // persisted server-side, per user+workspace

    await waitFor(() => expect(screen.getByTestId("amount").querySelector("[data-zv-money=converted]")).not.toBeNull());
    const money = screen.getByTestId("amount").querySelector("[data-zv-money=converted]")!;
    expect(money.textContent).toContain("€0.58");
    expect(money.textContent).toContain("($1.15)");            // original stays visible
    expect(money.getAttribute("title")).toMatch(/0\.5/);         // rate
    expect(money.getAttribute("title")).toMatch(/TEST_PROVIDER/); // source
    expect(money.getAttribute("title")).toMatch(/2026-12-23/);   // date
    expect(money.querySelector(".sr-only")!.textContent).toMatch(/\$1\.15/); // screen readers hear the original
    expect(screen.getByRole("note").textContent).toMatch(/2026-12-23/);     // page-level rate note
    expect(be.calls.some((c) => c.method === "PATCH" && JSON.stringify(c.body).includes("amount"))).toBe(false);
  });

  it("Currency: 'Original currency' switches conversion off again", async () => {
    const be = fakeBackend({ stored: { display_currency: "EUR" } });
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(wrap(<DisplayPrefsProvider><CurrencySelector /><Page /></DisplayPrefsProvider>));
    await waitFor(() => expect(screen.getByTestId("amount").textContent).toContain("€0.58"));
    await act(async () => { fireEvent.change(screen.getByLabelText(en.displayCurrency.selectLabel), { target: { value: "XXX" } }); });
    expect(be.stored.display_currency).toBe("XXX"); // explicit "Original currency" is saved, so a configured default does not replace it
    await waitFor(() => expect(screen.getByTestId("amount").textContent).toBe("$1.15"));
  });

  it("Currency: nothing saved and no default configured → original currency (no conversion, nothing written)", async () => {
    const be = fakeBackend();
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(wrap(<DisplayPrefsProvider><CurrencySelector /><Page /></DisplayPrefsProvider>));
    const select = await enabledCurrencySelect();
    await new Promise((r) => setTimeout(r, 50));
    expect(select.value).toBe("XXX");
    expect(be.calls.some((c) => c.url.includes("display-rates"))).toBe(false);
    expect(be.calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(screen.getByTestId("amount").textContent).toBe("$1.15");
  });

  it("Currency: with a configured default (older server without display_currency_source), nothing saved → that default; nothing written", async () => {
    vi.stubEnv("NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY", "USD");
    const be = fakeBackend();
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    render(wrap(<DisplayPrefsProvider><CurrencySelector /><Page /></DisplayPrefsProvider>));
    const select = await enabledCurrencySelect();
    await waitFor(() => expect(select.value).toBe("USD"));
    expect(be.calls.some((c) => c.url.includes("/fx/display-rates?to=USD") || c.url.includes("to=USD"))).toBe(true);
    expect(be.calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(be.stored.display_currency).toBeNull();
  });

  it("Currency: a concurrent change elsewhere (409) is reloaded and the choice applied once more", async () => {
    const be = fakeBackend({ conflictOnce: true });
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    const { container } = render(wrap(<DisplayPrefsProvider><CurrencySelector /></DisplayPrefsProvider>));
    expect(container.querySelector("#zv-display-currency")).not.toBeNull(); // visible from the first render
    const select = await enabledCurrencySelect();
    await act(async () => { fireEvent.change(select, { target: { value: "EUR" } }); });
    expect(be.calls.filter((c) => c.method === "PATCH")).toHaveLength(2);
    expect(be.stored.display_currency).toBe("EUR");
    expect((await screen.findByRole("status")).textContent).toMatch(/EUR/);
  });

  it("Currency: no usable rate → the original amount is shown alone with an 'unavailable' note, never an invented rate", async () => {
    const be = fakeBackend({ stored: { display_currency: "USD" } });
    vi.stubGlobal("fetch", be.fetchImpl);
    render(wrap(<DisplayPrefsProvider><Page /></DisplayPrefsProvider>));
    await waitFor(() => expect(screen.getByRole("note").textContent).toBe(en.displayCurrency.unavailable.replace("{to}", "USD")));
    expect(screen.getByTestId("amount").textContent).toBe("$1.15");
  });

  it("Currency control stays visible but disabled on 'Original currency' when the server reports FX off", async () => {
    const be = fakeBackend({ fx: false, stored: { display_currency: "EUR" } });
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    const { container } = render(wrap(<DisplayPrefsProvider><CurrencySelector /><Page /></DisplayPrefsProvider>));
    await waitFor(() => expect(be.calls.some((c) => c.url.endsWith("/me/global-preferences"))).toBe(true));
    const sel = container.querySelector("#zv-display-currency") as HTMLSelectElement;
    expect(sel).not.toBeNull();
    expect(sel.disabled).toBe(true);
    expect([...sel.options].map((o) => o.value)).toEqual([""]); // only "Original currency"
    expect(sel.getAttribute("title")).toBe(en.displayCurrency.unavailableHint);
    expect(be.calls.some((c) => c.url.includes("/fx/display-rates"))).toBe(false);
    expect(screen.getByTestId("amount").textContent).toBe("$1.15");
  });

  it("Language: a saved language follows the user to a new browser (cookie set, page re-rendered once, no sign-out)", async () => {
    const be = fakeBackend({ stored: { ui_locale: "fr-FR" } });
    vi.stubGlobal("fetch", be.fetchImpl);
    render(wrap(<DisplayPrefsProvider><Page /></DisplayPrefsProvider>));
    await waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
    expect(document.cookie).toMatch(/zv_ui_locale=fr-FR/);
  });

  it("Language and currency are independent: a French interface can keep original currencies, and formats follow the language", async () => {
    const be = fakeBackend({ stored: { ui_locale: "fr-FR" } });
    vi.stubGlobal("fetch", be.fetchImpl);
    const fr = JSON.parse(readFileSync(join(__dirname, "../../../../messages/fr-FR.json"), "utf8"));
    const merged: Record<string, unknown> = { ...en };
    for (const [ns, v] of Object.entries(fr)) if (!ns.startsWith("_")) merged[ns] = { ...(en as Record<string, object>)[ns], ...(v as object) };
    render(wrap(<DisplayPrefsProvider><Page /></DisplayPrefsProvider>, "fr-FR", merged));
    await waitFor(() => expect(screen.getByTestId("date").textContent).toBe("5 mars 2026"));
    expect(screen.getByTestId("amount").textContent!.replace(/\s/g, " ")).toBe("1,15 $US"); // still USD, French format
  });

  it("falls back to English for any key a draft catalogue lacks", () => {
    const first = Object.entries((en as unknown as Record<string, Record<string, string>>).dashboard).find(([, v]) => !/[{<]/.test(v))![0];
    const partial = { ...en, dashboard: { ...(en as Record<string, object>).dashboard } } as unknown as Record<string, Record<string, string>>;
    // Same merge as src/i18n/request.ts: a missing key keeps its en-US text.
    const fr = { dashboard: {} as Record<string, string> };
    const merged = { ...partial, dashboard: { ...partial.dashboard, ...fr.dashboard } };
    function H() { const t = useTranslations("dashboard"); return <h1>{t(first)}</h1>; }
    render(wrap(<H />, "fr-FR", merged));
    expect(screen.getByRole("heading").textContent).toBe((en as unknown as Record<string, Record<string, string>>).dashboard[first]);
  });
});

describe("scope guards", () => {
  const SRC = join(__dirname, "../../..");
  it("billing / wallet / invoice screens never use display conversion (original currency only)", () => {
    for (const f of ["app/(dashboard)/admin/billing/page.tsx", "app/(dashboard)/wallet/page.tsx"]) {
      let s = "";
      try { s = readFileSync(join(SRC, f), "utf8"); } catch { continue; }
      expect(s).not.toMatch(/components\/i18n\/Money|displayAmount/);
    }
  });

  it("phase-1 pages are wired to the catalogue (no page left on hard-coded English only)", () => {
    for (const f of [
      "app/(dashboard)/dashboard/page.tsx", "app/(dashboard)/analytics/page.tsx", "app/(dashboard)/campaigns/page.tsx",
      "app/(dashboard)/campaigns/[id]/page.tsx", "app/(dashboard)/inbox/page.tsx", "app/(dashboard)/publish/page.tsx",
      "app/(dashboard)/profile/page.tsx", "components/Sidebar.tsx", "components/Header.tsx",
    ]) expect(readFileSync(join(SRC, f), "utf8")).toMatch(/useTranslations\(/);
  });

  it("ad-spend pages show no bare '$' amount outside a display-currency wrapper", () => {
    for (const f of ["app/(dashboard)/campaigns/[id]/page.tsx", "app/(dashboard)/accounts/page.tsx"]) {
      const lines = readFileSync(join(SRC, f), "utf8").split("\n");
      const bare = lines.filter((l) =>
        /(>\$\{|`\$\$\{)/.test(l) && !/fallback=|moneyText\(/.test(l) && !/toFixed\(1\)\},|\.x\.toFixed/.test(l));
      expect(bare, f).toEqual([]);
    }
  });
});

describe("unreviewed-language strip", () => {
  it("keeps its English source identical to the catalogue", async () => {
    const { EN_UNREVIEWED_NOTICE } = await import("@/components/i18n/UnreviewedLocaleBanner");
    expect(EN_UNREVIEWED_NOTICE).toBe(en.language.unreviewedNotice);
  });
});

describe("unreviewed-language strip rendering", () => {
  beforeEach(() => { __resetCapabilitiesCacheForTests(); vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("is shown (with the English source) for a machine-draft language and hidden for English", async () => {
    const be = fakeBackend();
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: Banner } = await import("@/components/i18n/UnreviewedLocaleBanner");
    const fr = { ...en, language: { ...en.language, unreviewedNotice: "Brouillon automatique." } };
    const a = render(wrap(<DisplayPrefsProvider><Banner /></DisplayPrefsProvider>, "fr-FR", fr));
    const strip = await screen.findByRole("status");
    expect(strip.textContent).toContain("Brouillon automatique.");
    expect(strip.textContent).toContain(en.language.unreviewedNotice);
    a.unmount();
    const b = render(wrap(<DisplayPrefsProvider><Banner /></DisplayPrefsProvider>));
    await waitFor(() => expect(be.calls.some((c) => c.url.endsWith("/global/capabilities"))).toBe(true));
    expect(b.container.querySelector("[data-zv-unreviewed-locale]")).toBeNull();
  });

  it("is still shown when the API has no i18n/FX routes (status from the frontend registry), compact with the English source on hover", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const { default: Banner } = await import("@/components/i18n/UnreviewedLocaleBanner");
    const nl = { ...en, language: { ...en.language, unreviewedNotice: "Automatisch concept." } };
    render(wrap(<DisplayPrefsProvider><Banner /></DisplayPrefsProvider>, "nl-NL", nl));
    const strip = await screen.findByRole("status");
    expect(strip.getAttribute("data-zv-unreviewed-locale")).toBe("nl-NL");
    expect(strip.textContent).toContain(en.common.previewShort);
    expect(strip.textContent).toContain("Automatisch concept.");
    expect(strip.getAttribute("title")).toBe(en.language.unreviewedNotice);
  });

  it("language menu: exact native names (no flags), every unreviewed language marked Preview, current one selected", async () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW", "true");
    vi.stubEnv("NEXT_PUBLIC_I18N_PREVIEW_LOCALES", "fr-FR,de-DE,nl-NL");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const { default: LanguageSelector } = await import("@/components/tools/LanguageSelector");
    render(wrap(<DisplayPrefsProvider><LanguageSelector /></DisplayPrefsProvider>));
    const btn = document.getElementById("zv-ui-locale") as HTMLButtonElement;
    expect(btn.textContent).toBe("English (United States)");
    await act(async () => { fireEvent.click(btn); });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const opts = screen.getAllByRole("option");
    expect(opts.map((o) => o.textContent)).toEqual([
      "English (United States)", "Français (France)Preview", "DeutschPreview", "NederlandsPreview",
    ]);
    expect(opts.map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
  });

  it("language menu: search filters by native or English name, keyboard chooses, Escape closes and returns focus", async () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW", "true");
    vi.stubEnv("NEXT_PUBLIC_I18N_PREVIEW_LOCALES", "fr-FR,de-DE,nl-NL,ar-SA");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    document.cookie = "zv_ui_locale=; max-age=0; path=/";
    const { default: LanguageSelector } = await import("@/components/tools/LanguageSelector");
    render(wrap(<DisplayPrefsProvider><LanguageSelector /></DisplayPrefsProvider>));
    const btn = document.getElementById("zv-ui-locale") as HTMLButtonElement;
    await act(async () => { fireEvent.click(btn); });
    const search = screen.getByRole("combobox");
    await act(async () => { fireEvent.change(search, { target: { value: "arabic" } }); });
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("data-tag"))).toEqual(["ar-SA"]);
    await act(async () => { fireEvent.change(search, { target: { value: "francais" } }); }); // accent-insensitive
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("data-tag"))).toEqual(["fr-FR"]);
    await act(async () => { fireEvent.change(search, { target: { value: "zzz" } }); });
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByText(en.language.noMatches.replace("{query}", "zzz"))).toBeTruthy();
    await act(async () => { fireEvent.keyDown(search, { key: "Escape" }); });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(btn);
    await act(async () => { fireEvent.click(btn); });
    const s2 = screen.getByRole("combobox");
    // Reopened after a search: full list, focus in the search box, current language (en-US) highlighted.
    expect(document.activeElement).toBe(s2);
    expect((s2 as HTMLInputElement).value).toBe("");
    expect(s2.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0]!.id);
    await act(async () => { fireEvent.keyDown(s2, { key: "End" }); });
    expect(s2.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option").at(-1)!.id);
    await act(async () => { fireEvent.keyDown(s2, { key: "Enter" }); }); // last in spec order: nl-NL (Release 2)
    expect(document.cookie).toMatch(/zv_ui_locale=nl-NL/);
  });
});

describe("accessibility of the header controls and converted amounts (axe, jsdom)", () => {
  beforeEach(() => { __resetCapabilitiesCacheForTests(); vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("Language + Currency selectors, a converted amount, the rate note and the preview strip have no axe violations", async () => {
    const be = fakeBackend({ stored: { display_currency: "EUR" } });
    vi.stubGlobal("fetch", be.fetchImpl);
    const { default: CurrencySelector } = await import("@/components/tools/CurrencySelector");
    const { default: LanguageSelector } = await import("@/components/tools/LanguageSelector");
    const { default: Banner } = await import("@/components/i18n/UnreviewedLocaleBanner");
    const { container } = render(wrap(
      <DisplayPrefsProvider><header><LanguageSelector /><CurrencySelector /></header><Banner /><Page /></DisplayPrefsProvider>, "fr-FR"));
    await waitFor(() => expect(container.querySelector("[data-zv-money=converted]")).not.toBeNull());
    expect(container.querySelector("#zv-display-currency")).not.toBeNull();
    const axe = (await import("axe-core")).default;
    // color-contrast needs real layout; it is covered by the browser harness (report §24.12).
    const r = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
