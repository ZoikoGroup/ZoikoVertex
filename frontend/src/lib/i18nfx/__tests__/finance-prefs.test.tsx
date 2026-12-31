import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { screen } from "@testing-library/dom";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import CurrencyBudgetRows from "@/components/finance/CurrencyBudgetRows";
import { __resetCapabilitiesCacheForTests } from "../useCapabilities";

vi.mock("@/lib/api", () => ({ resolveAuth: vi.fn(async () => ({ ok: true, headers: { Authorization: "Bearer t" } })) }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const wrap = (ui: React.ReactNode) => <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>;

describe("CurrencyBudgetRows", () => {
  it("shows each currency separately and never a combined total", () => {
    // The component now reads its labels from the catalogue, like every page in the app.
    render(wrap(<CurrencyBudgetRows rows={[
      { currency: "INR", count: 1, sums: { budget_allocated: "50000", spend_recorded: "12345.5" } },
      { currency: "USD", count: 2, sums: { budget_allocated: "1000.10", spend_recorded: "0.3" } },
      { currency: "JPY", count: 1, sums: { budget_allocated: "0", spend_recorded: "500" } },
    ]} />));
    expect(screen.getByText(/₹12,345\.50 \/ ₹50,000\.00/)).toBeDefined();
    expect(screen.getByText(/\$0\.30 \/ \$1,000\.10/)).toBeDefined();
    expect(screen.getByText(/¥500 \/ ¥0/)).toBeDefined();
    expect(screen.getByText("24.7%")).toBeDefined();          // 12345.5 / 50000
    expect(screen.getByText("—")).toBeDefined();               // zero budget → no utilisation
    expect(screen.getByText(/not combined/)).toBeDefined();
    // No figure adds INR + USD + JPY
    expect(document.body.textContent).not.toMatch(/51,000|51000|62,345/);
  });
});

const CAPS = {
  features: { I18N_PREFERENCES: true, TRANSLATION: false, FX: true, FX_INGESTION: false, FX_REPORTING: false },
  ui_locales: [{ tag: "en-US", direction: "ltr", autonym: "English (United States)", catalog_status: "REVIEWED", enabled: true }],
  unreviewed_preview: false,
  format_locales: ["en-US", "de-DE", "hi-IN"],
  translation: null,
  currencies: { catalog_version: "c", live_rates: false, currencies: [{ code: "EUR", numeric: "978", exponent: 2, name: "Euro" }] },
};

describe("GlobalPreferencesCard", () => {
  beforeEach(() => { __resetCapabilitiesCacheForTests(); vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("saves with If-Match and reloads on version conflict", async () => {
    let version = 3;
    const seen: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
      if (url.endsWith("/global/capabilities")) return ok(CAPS);
      if (url.endsWith("/me/global-preferences") && (!init?.method || init.method === "GET"))
        // The backend's real shape (preferences.ts getPreferences): stored row + resolved values + version.
        return ok({
          stored: { user_id: "u1", workspace_id: "w1", ui_locale: null, format_locale: "de-DE", target_locale: null, display_currency: null, timezone: "UTC", version, updated_at: "2026-12-24T00:00:00Z" },
          resolved: { ui_locale: "en-US", ui_locale_source: "default", direction: "ltr", format_locale: "de-DE", target_locale: null, display_currency: null, timezone: "UTC" },
          version,
        });
      if (init?.method === "PATCH") {
        seen.push(init);
        version = 4; // someone else saved first
        return new Response(JSON.stringify({ success: false, error: { code: "VERSION_CONFLICT", message_key: "errors.version_conflict", message: "x" } }), { status: 409 });
      }
      return new Response("{}", { status: 404 });
    }));
    const { default: Card } = await import("@/components/settings/GlobalPreferencesCard");
    render(wrap(<Card />));
    await screen.findByText("Language & region");
    expect(await screen.findByText(/Preview: .*1\.234\.567,89/)).toBeDefined(); // de-DE formatting
    fireEvent.change(screen.getAllByRole("combobox")[3], { target: { value: "EUR" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed elsewhere/);
    expect((seen[0].headers as Record<string, string>)["If-Match"]).toBe('"3"');
    expect(JSON.parse(String(seen[0].body)).display_currency).toBe("EUR");
    // Only patchable fields are sent; the backend refuses anything else (422).
    expect(Object.keys(JSON.parse(String(seen[0].body))).sort()).toEqual(["display_currency", "format_locale", "target_locale", "timezone", "ui_locale"]);
  });

  it("saves successfully against the real response shape and sets the locale cookie from the resolved locale", async () => {
    let stored: Record<string, unknown> = { user_id: "u1", workspace_id: "w1", ui_locale: null, format_locale: null, target_locale: null, display_currency: null, timezone: null, version: 1 };
    const patches: Record<string, unknown>[] = [];
    const shape = () => ({
      stored, version: stored.version,
      resolved: { ui_locale: (stored.ui_locale as string) ?? "en-US", ui_locale_source: stored.ui_locale ? "user" : "default", direction: "ltr", format_locale: (stored.format_locale as string) ?? "en-US", target_locale: null, display_currency: stored.display_currency ?? null, timezone: null },
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
      if (url.endsWith("/global/capabilities")) return ok(CAPS);
      if (url.endsWith("/me/global-preferences") && (!init?.method || init.method === "GET")) return ok(shape());
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        const unknown = Object.keys(body).filter((k) => !["ui_locale", "format_locale", "target_locale", "display_currency", "timezone"].includes(k));
        if (unknown.length) return new Response(JSON.stringify({ success: false, error: { code: "VALIDATION_FAILED", message_key: "errors.validation_failed", message: "x" } }), { status: 422 });
        patches.push(body);
        stored = { ...stored, ...body, version: (stored.version as number) + 1 };
        return ok(shape());
      }
      return new Response("{}", { status: 404 });
    }));
    const { default: Card } = await import("@/components/settings/GlobalPreferencesCard");
    render(wrap(<Card />));
    await screen.findByText("Language & region");
    fireEvent.change(screen.getAllByRole("combobox")[3], { target: { value: "EUR" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/saved/i);
    expect(patches).toHaveLength(1);
    expect(patches[0].display_currency).toBe("EUR");
    expect(document.cookie).toMatch(/en-US/);
  });
});
