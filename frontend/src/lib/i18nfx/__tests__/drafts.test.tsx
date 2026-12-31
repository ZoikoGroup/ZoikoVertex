import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/react";
import { screen } from "@testing-library/dom";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import TranslationDraftsPage from "@/app/(dashboard)/translations/page";
import { __resetCapabilitiesCacheForTests } from "../useCapabilities";

vi.mock("@/lib/api", () => ({ resolveAuth: vi.fn(async () => ({ ok: true, headers: { Authorization: "Bearer t" } })) }));

const wrap = (ui: React.ReactNode) => <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>;
const caps = (translation: boolean) => ({
  features: { I18N_PREFERENCES: true, TRANSLATION: translation, FX: false, FX_INGESTION: false, FX_REPORTING: false },
  ui_locales: [], unreviewed_preview: false, format_locales: ["en-US"], translation: null,
  currencies: { catalog_version: "c", live_rates: false, currencies: [] },
});
const variant = (over: Record<string, unknown> = {}) => ({
  variant_id: "11111111-1111-4111-8111-111111111111", source_locale: "en", target_locale: "ar", text: "مرحبا",
  revision: 2, status: "MACHINE_DRAFT", qualified_reviewer_required: false, machine_generated: true,
  model_id: "opus-mt-en-ar", review_item_id: null, updated_at: "2026-12-23T00:00:00Z", ...over,
});
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

describe("Translation drafts page", () => {
  beforeEach(() => { __resetCapabilitiesCacheForTests(); vi.stubEnv("NEXT_PUBLIC_FEATURE_I18N_FX_UI", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("is unavailable when the TRANSLATION flag is off and never lists variants", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith("/global/capabilities") ? ok(caps(false)) : ok([])));
    vi.stubGlobal("fetch", fetchMock);
    render(wrap(<TranslationDraftsPage />));
    expect(await screen.findByText(en.drafts.unavailable)).toBeDefined();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("translation-variants"))).toBe(false);
  });

  it("renders RTL drafts and submits the current revision for review", async () => {
    let status = "MACHINE_DRAFT";
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/global/capabilities")) return ok(caps(true));
      if (url.endsWith("/translation-variants/sync-reviews") && init?.method === "POST") return ok([variant({ status })]);
      if (url.includes("/submit-for-review") && init?.method === "POST") {
        posts.push({ url, body: JSON.parse(String(init.body)) });
        status = "REVIEW_PENDING";
        return ok(variant({ status }));
      }
      return new Response("{}", { status: 404 });
    }));
    render(wrap(<TranslationDraftsPage />));
    const text = await screen.findByText("مرحبا");
    expect(screen.queryByText(en.drafts.createdByAgent)).toBeNull();
    expect(text.getAttribute("dir")).toBe("rtl");
    expect(text.getAttribute("lang")).toBe("ar");
    fireEvent.click(screen.getByText(en.drafts.submit));
    await screen.findByText(en.drafts.submitted);
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ revision: 2 });
    await waitFor(() => expect(screen.getByText(en.drafts.status_REVIEW_PENDING)).toBeDefined());
    // In-review drafts cannot be edited or resubmitted
    expect(screen.queryByText(en.drafts.submit)).toBeNull();
    expect(screen.queryByText(en.drafts.edit)).toBeNull();
  });

  it("edits with the revision and surfaces a version conflict", async () => {
    const patches: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/global/capabilities")) return ok(caps(true));
      if (url.endsWith("/translation-variants/sync-reviews") && init?.method === "POST") return ok([variant({ status: "REJECTED", target_locale: "hi", text: "नमस्ते", created_by_agent: "agent-1" })]);
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ success: false, error: { code: "VERSION_CONFLICT", message_key: "errors.version_conflict", message: "x" } }), { status: 409 });
      }
      return new Response("{}", { status: 404 });
    }));
    render(wrap(<TranslationDraftsPage />));
    const text = await screen.findByText("नमस्ते");
    expect(screen.getByText(en.drafts.createdByAgent)).toBeDefined();
    expect(text.getAttribute("dir")).toBe("ltr");
    fireEvent.click(screen.getByText(en.drafts.edit));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "नमस्ते दुनिया" } });
    fireEvent.click(screen.getByText(en.drafts.saveEdit));
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(patches).toEqual([{ text: "नमस्ते दुनिया", revision: 2 }]);
  });
});
