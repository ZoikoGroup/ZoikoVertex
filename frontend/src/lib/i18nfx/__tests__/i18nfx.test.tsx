import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor, fireEvent } from "@testing-library/react";
import { screen, within } from "@testing-library/dom";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import { checkAmountInput, formatMoney, formatRate, roundToMinor } from "../money";
import { resolveLocale, directionOf, selectableLocales, UI_LOCALES } from "@/i18n/locales";
import { errorKey, I18nFxError } from "../client";
import { __resetCapabilitiesCacheForTests } from "../useCapabilities";

vi.mock("@/lib/api", () => ({
  resolveAuth: vi.fn(async () => ({ ok: true, headers: { Authorization: "Bearer t" } })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// jsdom lacks matchMedia (used by Drawer/Popover for reduced motion).
if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }),
  });
}

const wrap = (ui: React.ReactNode) => (
  <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>
);

// ── money ──────────────────────────────────────────────────────────────────
describe("money", () => {
  it("rounds HALF_EVEN at the minor unit without floats", () => {
    expect(roundToMinor("2.345", 2)).toBe("2.34");
    expect(roundToMinor("2.355", 2)).toBe("2.36");
    expect(roundToMinor("0.125", 2)).toBe("0.12");
    expect(roundToMinor("1234.5", 0)).toBe("1234");   // JPY-style exponent 0
    expect(roundToMinor("1.0005", 3)).toBe("1.000");  // KWD-style exponent 3
    // A value a double cannot represent exactly survives intact.
    expect(roundToMinor("9007199254740993.01", 2)).toBe("9007199254740993.01");
  });

  it("formats with the currency exponent and keeps exact digits", () => {
    expect(formatMoney("1234.565", "USD", 2, "en-US")).toBe("$1,234.56");
    expect(formatMoney("1234.5", "JPY", 0, "en-US")).toBe("¥1,234");
    expect(formatMoney("1.2345", "KWD", 3, "en-US")).toMatch(/1\.234|1\.235/);
    expect(formatMoney("1.2345", "KWD", 3, "en-US")).toContain("1.234"); // HALF_EVEN: ...45 → ...4
    expect(formatMoney("9007199254740993.01", "USD", 2, "en-US")).toBe("$9,007,199,254,740,993.01");
  });

  it("formats with locale digits and separators", () => {
    expect(formatMoney("1234.5", "EUR", 2, "de-DE")).toMatch(/1\.234,50/);
    expect(formatMoney("1234.5", "INR", 2, "hi-IN")).toMatch(/1,234\.50/);
  });

  it("formats rates without inventing precision", () => {
    expect(formatRate("1.17360000000000000", "en-US")).toBe("1.1736");
    expect(formatRate("0.000006213", "en-US")).toBe("0.000006213");
  });

  it("validates amount input strictly", () => {
    expect(checkAmountInput("100")).toEqual({ ok: true, value: "100" });
    expect(checkAmountInput(" 0.5 ")).toEqual({ ok: true, value: "0.5" });
    expect(checkAmountInput(".5")).toEqual({ ok: true, value: "0.5" });
    expect(checkAmountInput("007")).toEqual({ ok: true, value: "7" });
    expect(checkAmountInput("")).toEqual({ ok: false, reason: "EMPTY" });
    expect(checkAmountInput("1,234.00")).toEqual({ ok: false, reason: "FORMAT" });
    expect(checkAmountInput("1e3")).toEqual({ ok: false, reason: "FORMAT" });
    expect(checkAmountInput("1.1234567")).toEqual({ ok: false, reason: "SCALE" });
    expect(checkAmountInput("-5")).toEqual({ ok: false, reason: "NEGATIVE" });
    expect(checkAmountInput("1000000000000000.01")).toEqual({ ok: false, reason: "MAGNITUDE" });
  });
});

// ── locales ────────────────────────────────────────────────────────────────
describe("locales", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("only en-US is selectable by default", () => {
    expect(selectableLocales().map((l) => l.tag)).toEqual(["en-US"]);
    expect(resolveLocale("ar-SA")).toBe("en-US");
    expect(resolveLocale("xx-YY")).toBe("en-US");
    expect(resolveLocale(undefined)).toBe("en-US");
  });

  it("unreviewed drafts only in non-production preview", () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW", "true");
    expect(resolveLocale("ar-SA")).toBe("ar-SA");
    expect(resolveLocale("fr-FR")).toBe("fr-FR"); // machine draft: preview only
    expect(resolveLocale("sw-KE")).toBe("sw-KE"); // failed local review; enabled for preview at user approval (report §30.13)
    expect(resolveLocale("it-IT")).toBe("it-IT"); // registered 2026-12-25: machine draft, preview only
    expect(resolveLocale("ko-KR")).toBe("ko-KR"); // empty catalogue (all English), preview at user approval (report §30.13)
    expect(resolveLocale("he-IL")).toBe("en-US"); // retained inactive: not in the 30-locale list
    expect(resolveLocale("ru-RU")).toBe("ru-RU"); // failed local review; enabled for preview at user approval (report §30.13)
    expect(resolveLocale("vi-VN")).toBe("vi-VN"); // re-drafted 2026-12-26 (mkh model): machine draft, preview only
    expect(resolveLocale("es-MX")).toBe("es-MX"); // regional variant (es-ES text), preview only
    vi.stubEnv("NODE_ENV", "production");
    expect(resolveLocale("ar-SA")).toBe("en-US");
    expect(resolveLocale("fr-FR")).toBe("en-US");
    expect(resolveLocale("it-IT")).toBe("en-US");
    expect(resolveLocale("ko-KR")).toBe("en-US");
    expect(resolveLocale("es-MX")).toBe("en-US");
  });

  it("NEXT_PUBLIC_I18N_PREVIEW_LOCALES narrows preview to the listed drafts and never widens it", () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_PREVIEW_LOCALES", "fr-FR,de-DE");
    expect(resolveLocale("fr-FR")).toBe("en-US");            // preview switch still off
    vi.stubEnv("NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW", "true");
    expect(resolveLocale("fr-FR")).toBe("fr-FR");
    expect(resolveLocale("hi-IN")).toBe("en-US");            // draft, but not listed
    vi.stubEnv("NODE_ENV", "production");
    expect(resolveLocale("fr-FR")).toBe("en-US");
  });

  it("knows direction", () => {
    expect(directionOf("ar-SA")).toBe("rtl");
    expect(directionOf("hi-IN")).toBe("ltr");
  });

  it("matches the backend registry", async () => {
    const be = await import("../../../../../backend/src/domains/localization/locales");
    const pick = (l: { tag: string; direction: string; catalog_status: string }) => [l.tag, l.direction, l.catalog_status];
    expect(UI_LOCALES.map(pick)).toEqual(be.UI_LOCALES.map(pick));
  });
});

// ── catalogs ───────────────────────────────────────────────────────────────
describe("message catalogs", () => {
  it("every warning/error code the backend emits has an en-US message", () => {
    const warnings = ["PAIR_NOT_VALIDATED", "CONTAINS_PERSONAL_DATA", "HIGH_RISK_CONTENT_REQUIRES_QUALIFIED_REVIEW",
      "FALLBACK_MODEL_USED", "SEGMENT_PROTECTION_USED", "COMPUTE_MAY_HAVE_RUN", "RATE_DELAYED",
      "CARRIED_FORWARD_FROM_EARLIER_DATE", "BLENDED_DAILY_REFERENCE", "POLICY_NOT_APPROVED"];
    for (const w of warnings) expect(en.warnings).toHaveProperty(w);
  });

  it("maps API errors to message keys", () => {
    const mk = (code: string, fields?: Record<string, string>) =>
      new I18nFxError(422, { code, message_key: "", message: "", fields });
    expect(errorKey(mk("CONTENT_BLOCKED"))).toBe("content_blocked");
    expect(errorKey(mk("VALIDATION_FAILED", { source_locale: "confirmation_required" }))).toBe("source_locale_confirmation_required");
    expect(errorKey(mk("SOMETHING_NEW"))).toBe("generic");
    expect(errorKey(new Error("x"))).toBe("generic");
    for (const k of ["content_blocked", "generic", "source_locale_confirmation_required", "fx_rate_unavailable"]) {
      expect(en.errors).toHaveProperty(k);
    }
  });
});

// ── components ─────────────────────────────────────────────────────────────
type FetchArgs = [string, RequestInit | undefined];

function mockFetch(routes: Record<string, (init?: RequestInit) => unknown>) {
  const calls: FetchArgs[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    const key = `${init?.method ?? "GET"} ${url.replace(/\?.*$/, "")}`;
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ success: false, error: { code: "NOT_FOUND", message: "nf" } }), { status: 404 });
    return new Response(JSON.stringify({ success: true, data: h(init) }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

const CAPS = {
  features: { I18N_PREFERENCES: true, TRANSLATION: true, FX: true, FX_INGESTION: false, FX_REPORTING: false },
  ui_locales: [{ tag: "en-US", direction: "ltr", autonym: "English (United States)", catalog_status: "REVIEWED", enabled: true }],
  unreviewed_preview: false,
  format_locales: ["en-US"],
  translation: { service_status: "UP", limits: { max_code_points: 10000, max_utf8_bytes: 40960, file_uploads: false },
    pairs: [{ source: "en", target: "ar", validation_status: "PENDING_HUMAN_REVIEW", enabled: true }] },
  currencies: null,
};

describe("ToolsMenu", () => {
  beforeEach(() => { __resetCapabilitiesCacheForTests(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("renders nothing and makes no request when the UI flag is off", async () => {
    const calls = mockFetch({});
    const { default: ToolsMenu } = await import("@/components/tools/ToolsMenu");
    const { container } = render(wrap(<ToolsMenu />));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe("");
    expect(calls).toHaveLength(0);
  });

  it("renders nothing when the server reports tools disabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true");
    mockFetch({ "GET /api/v1/global/capabilities": () => ({ ...CAPS, features: { ...CAPS.features, TRANSLATION: false, FX: false } }) });
    const { default: ToolsMenu } = await import("@/components/tools/ToolsMenu");
    const { container } = render(wrap(<ToolsMenu />));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe("");
  });

  it("shows Translator and Currency converter when enabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true");
    mockFetch({ "GET /api/v1/global/capabilities": () => CAPS });
    const { default: ToolsMenu } = await import("@/components/tools/ToolsMenu");
    render(wrap(<ToolsMenu />));
    const btn = await screen.findByRole("button", { name: "Tools" });
    fireEvent.click(btn);
    expect(await screen.findByRole("menuitem", { name: /Translator/ })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: /Currency converter/ })).toBeDefined();
    // The Popover primitive only sets top/left; without `fixed` the menu is laid out at the end
    // of <body>, below the page, and is not visible (found in the local preview).
    const surface = screen.getByRole("menuitem", { name: /Translator/ }).closest("[style*='z-index']") as HTMLElement;
    expect(surface.className.split(/\s+/)).toContain("fixed");
  });
});

describe("CurrencyConverterPanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends a decimal string with an Idempotency-Key and shows provenance + indicative label", async () => {
    const calls = mockFetch({
      "GET /api/v1/fx/currencies": () => ({ catalog_version: "c", live_rates: false, currencies: [
        { code: "USD", numeric: "840", exponent: 2, name: "US Dollar" },
        { code: "JPY", numeric: "392", exponent: 0, name: "Yen" }] }),
      "GET /api/v1/fx/status": () => ({ available: true, provider: "FRANKFURTER", dataset: "BLENDED", effective_date: "2026-12-22", freshness: "FRESH", live_rates: false }),
      "POST /api/v1/fx/conversions": () => ({
        conversion_id: "c1", amount: "100.10", from: "USD", to: "JPY", rate: "156.12", result: "15627.612", result_exponent: 0,
        method: "CROSS", provider: "FRANKFURTER", dataset: "BLENDED", asOf: "2026-12-22", freshness: "FRESH",
        indicative: true, certified: false, warnings: ["BLENDED_DAILY_REFERENCE", "POLICY_NOT_APPROVED"] }),
    });
    const { default: Panel } = await import("@/components/tools/CurrencyConverterPanel");
    render(wrap(<Panel open onClose={() => {}} initialFrom="USD" initialTo="JPY" />));
    await screen.findByText(/Reference rate published 2026-12-22/);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "100.10" } });
    fireEvent.click(screen.getByRole("button", { name: "Convert" }));
    await screen.findByText("¥15,628");
    const post = calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ amount: "100.10", from: "USD", to: "JPY", purpose: "indicative" });
    expect((post[1]!.headers as Record<string, string>)["Idempotency-Key"]).toMatch(/^[A-Za-z0-9-]{8,}$/);
    expect(screen.getByText(/Not certified for billing/)).toBeDefined();
    expect(screen.getAllByText(/not live/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Finance/)).toBeDefined();
  });

  it("rejects ambiguous amount input without calling the API", async () => {
    const calls = mockFetch({
      "GET /api/v1/fx/currencies": () => ({ catalog_version: "c", live_rates: false, currencies: [{ code: "USD", numeric: "840", exponent: 2, name: "US Dollar" }, { code: "EUR", numeric: "978", exponent: 2, name: "Euro" }] }),
      "GET /api/v1/fx/status": () => ({ available: false, live_rates: false }),
    });
    const { default: Panel } = await import("@/components/tools/CurrencyConverterPanel");
    render(wrap(<Panel open onClose={() => {}} />));
    await screen.findByText(/No exchange rates have been loaded yet/);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "1,000" } });
    expect(screen.getByText(/dot as the decimal separator/)).toBeDefined();
    expect((screen.getByRole("button", { name: "Convert" }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls.some(([, i]) => i?.method === "POST")).toBe(false);
  });
});

describe("TranslatorPanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("polls the job and labels the output as machine-generated, RTL for Arabic", async () => {
    let polls = 0;
    mockFetch({
      "POST /api/v1/translations": () => ({ job_id: "j1", status: "PROCESSING", source_locale: "en", target_locale: "ar", model_id: null, pair_validated: false, risk_class: "LOW", warnings: [], error: null }),
      "GET /api/v1/translations/j1": () => (++polls < 2
        ? { job_id: "j1", status: "PROCESSING", source_locale: "en", target_locale: "ar", model_id: null, pair_validated: false, risk_class: "LOW", warnings: [], error: null }
        : { job_id: "j1", status: "COMPLETED", source_locale: "en", target_locale: "ar", model_id: "opus-mt-en-ar", pair_validated: false, risk_class: "LOW", warnings: ["PAIR_NOT_VALIDATED"], error: null, result: "[stub output]", machine_generated: true }),
    });
    const { default: Panel } = await import("@/components/tools/TranslatorPanel");
    render(wrap(<Panel open onClose={() => {}} capabilities={CAPS as never} />));
    fireEvent.change(screen.getByPlaceholderText(/Paste or type/), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    // Scoped to the result region: the session history below repeats the output.
    const region = await screen.findByRole("region", { name: "Machine translation" }, { timeout: 4000 });
    const out = within(region).getByText("[stub output]");
    expect(out.getAttribute("dir")).toBe("rtl");
    expect(out.getAttribute("lang")).toBe("ar");
    expect(screen.getByText(/Machine-generated/)).toBeDefined();
    expect(screen.getByText(/has not passed quality validation/)).toBeDefined();
  });

  it("shows the DLP block message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: "CONTENT_BLOCKED", message_key: "errors.content_blocked", message: "x" } }), { status: 422 })));
    const { default: Panel } = await import("@/components/tools/TranslatorPanel");
    render(wrap(<Panel open onClose={() => {}} capabilities={CAPS as never} />));
    fireEvent.change(screen.getByPlaceholderText(/Paste or type/), { target: { value: "sk-xxxxxxxx" } });
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/secret key or card number/);
  });
});
