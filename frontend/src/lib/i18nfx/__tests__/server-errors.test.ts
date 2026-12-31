import { afterEach, describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import en from "../../../../messages/en-US.json";
import de from "../../../../messages/de-DE.json";
import data from "../serverErrors.data.json";
import {
  localizeServerError,
  matchServerError,
  registerServerErrorTranslator,
  SERVER_ERROR_COUNT,
} from "../serverErrors";

type Entry = { en: string; re?: string; ph?: string[]; money?: Record<string, string> };
const MESSAGES = (data as { messages: Record<string, Entry> }).messages;

/** The string the backend would send for a templated entry, with sample values. */
function sample(e: Entry): { text: string; values: Record<string, string> } {
  const values: Record<string, string> = {};
  (e.ph ?? []).forEach((n, i) => (values[n] = `V${i}x`));
  // A money placeholder is sent by the backend with a literal "$" in front (`$${amount}`).
  const text = e.en
    .replace(/\{([A-Za-z0-9_]+)\}/g, (_, n: string) => (e.money?.[n] ? "$" : "") + values[n])
    .replace(/''/g, "'");
  return { text, values };
}

afterEach(() => registerServerErrorTranslator(null));

describe("serverErrors catalogue (report §32.2)", () => {
  it("en-US namespace mirrors the generated data exactly", () => {
    const ns = (en as unknown as { serverErrors: Record<string, string> }).serverErrors;
    expect(Object.keys(ns).length).toBe(SERVER_ERROR_COUNT);
    for (const [k, e] of Object.entries(MESSAGES)) expect(ns[k]).toBe(e.en);
  });

  it("every message formats back to the exact English the backend sends", () => {
    const t = createTranslator({ locale: "en-US", messages: en, namespace: "serverErrors" });
    for (const [key, e] of Object.entries(MESSAGES)) {
      const { text, values } = e.re ? sample(e) : { text: e.en, values: undefined };
      const hit = matchServerError(text);
      expect(hit, text).not.toBeNull();
      // A more specific pattern may claim it; whichever key matches must reproduce the text.
      const shown = { ...hit!.values };
      for (const n of Object.keys(hit!.money ?? {})) shown[n] = "$" + shown[n];
      expect(t(hit!.key as never, shown as never), key).toBe(text);
      if (!e.re) expect(hit!.key).toBe(key);
    }
  });
});

describe("localizeServerError", () => {
  it("returns the original value when no translator is registered (SSR, en-*)", () => {
    expect(localizeServerError("Campaign is already paused")).toBe("Campaign is already paused");
    expect(localizeServerError(undefined)).toBeUndefined();
  });

  it("translates known messages, fills template values, and leaves unknown text alone", () => {
    const fake = {
      serverErrors: {
        campaign_is_already_paused: "La campagne est déjà en pause",
        cannot_reopen_case_in_status_x: "Impossible de rouvrir le dossier au statut : {status}",
      },
    };
    const t = createTranslator({ locale: "fr-FR", messages: fake, namespace: "serverErrors" });
    registerServerErrorTranslator((k, v) => t(k as never, v as never));
    expect(localizeServerError("Campaign is already paused")).toBe("La campagne est déjà en pause");
    expect(localizeServerError("Cannot reopen case in status: closed")).toBe(
      "Impossible de rouvrir le dossier au statut : closed",
    );
    expect(localizeServerError("Some brand-new backend message")).toBe("Some brand-new backend message");
    expect(localizeServerError(42)).toBe(42);
  });

  it("falls back to the backend text when the translator throws or returns a raw key", () => {
    registerServerErrorTranslator(() => {
      throw new Error("missing");
    });
    expect(localizeServerError("Campaign is already paused")).toBe("Campaign is already paused");
    registerServerErrorTranslator((k) => `serverErrors.${k}`);
    expect(localizeServerError("Campaign is already paused")).toBe("Campaign is already paused");
  });

  it("formats a backend US-dollar amount for the locale instead of a hard-coded \"$\" (report §37)", () => {
    const t = createTranslator({ locale: "de-DE", messages: de as unknown as typeof en, namespace: "serverErrors" });
    registerServerErrorTranslator((k, v) => t(k as never, v as never), "de-DE");
    const out = localizeServerError("$1234.5 queued as PROCESSING, available at 2026-12-31");
    const amount = new Intl.NumberFormat("de-DE", { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" }).format(1234.5);
    expect(out).toContain(amount);
    expect(out).toContain("2026-12-31");
    expect(out).not.toMatch(/\$\s?1234/);
    expect(MESSAGES.x_queued_as_processing_available_at_x.money).toEqual({ netCredits: "USD" });
  });

  it("keeps the backend text when a money value is not a plain decimal", () => {
    const t = createTranslator({ locale: "de-DE", messages: de as unknown as typeof en, namespace: "serverErrors" });
    registerServerErrorTranslator((k, v) => t(k as never, v as never), "de-DE");
    const msg = "$abc queued as PROCESSING, available at 2026-12-31";
    expect(localizeServerError(msg)).toBe(msg);
  });
});
