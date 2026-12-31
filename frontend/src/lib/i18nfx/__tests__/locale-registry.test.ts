/**
 * Locale registry integrity (frontend ↔ backend, catalogues, formatting, suggestions).
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { RETAINED_INACTIVE_CATALOGUES, UI_LOCALES, catalogOf } from "@/i18n/locales";
import { SUGGESTED_CURRENCY } from "../currencySuggestion";
import { isIsoDisplayCurrency } from "../iso4217";

const ROOT = join(__dirname, "../../../..");
const MESSAGES = join(ROOT, "messages");
const backendSrc = readFileSync(join(ROOT, "../backend/src/domains/localization/locales.ts"), "utf8");
const backend = [...backendSrc.matchAll(/\{ tag: '([^']+)',\s*direction: '(ltr|rtl)',.*?catalog_status: '([A-Z_]+)'/g)]
  .map((m) => ({ tag: m[1], direction: m[2], status: m[3] }));
// The backend's format-locale allowlist is the registry itself (2026-12-26), or a literal list.
const backendFormat = /FORMAT_LOCALES: string\[\] = UI_LOCALES\.map\(l => l\.tag\)/.test(backendSrc)
  ? backend.map((b) => `'${b.tag}'`).join(",")
  : /FORMAT_LOCALES = \[([\s\S]*?)\];/.exec(backendSrc)![1];

describe("UI locale registry", () => {
  it("frontend and backend registries list the same locales, directions and review status", () => {
    expect(backend.map((b) => b.tag)).toEqual(UI_LOCALES.map((l) => l.tag));
    for (const l of UI_LOCALES) {
      const b = backend.find((x) => x.tag === l.tag)!;
      expect(b.direction, l.tag).toBe(l.direction);
      expect(b.status, l.tag).toBe(l.catalog_status);
    }
  });

  it.each(UI_LOCALES.map((l) => l.tag))("%s is a canonical BCP 47 tag with CLDR formatting data and a direction that matches its script", (tag) => {
    expect(Intl.getCanonicalLocales(tag)[0]).toBe(tag);
    expect(new Intl.NumberFormat(tag).resolvedOptions().locale.split("-")[0]).toBe(tag.split("-")[0]);
    const script = new Intl.Locale(tag).maximize().script;
    const rtl = ["Arab", "Hebr"].includes(script ?? "");
    expect(UI_LOCALES.find((l) => l.tag === tag)!.direction).toBe(rtl ? "rtl" : "ltr");
    if (tag !== "en-US") expect(backendFormat, `${tag} missing from backend FORMAT_LOCALES`).toContain(`'${tag}'`);
  });

  it.each(UI_LOCALES.map((l) => l.tag))("%s has a message catalogue (its own or its parent's)", (tag) => {
    const cat = catalogOf(tag);
    expect(cat === "en-US" || existsSync(join(MESSAGES, `${cat}.json`)), `${tag} → ${cat}.json`).toBe(true);
    const parent = UI_LOCALES.find((l) => l.tag === cat);
    expect(parent, `${tag} catalogue ${cat} must itself be registered`).toBeDefined();
    expect(parent!.catalog, "no chained variants").toBeUndefined();
    if (cat !== tag) {
      expect(parent!.direction).toBe(UI_LOCALES.find((l) => l.tag === tag)!.direction);
      expect(tag.split("-")[0]).toBe(cat.split("-")[0]);
      // A variant may have an overlay (region-specific exclusions/strings), never a full copy.
      const own = join(MESSAGES, `${tag}.json`);
      if (existsSync(own)) {
        const o = JSON.parse(readFileSync(own, "utf8")) as { _meta?: { overlay_of?: string } };
        expect(o._meta?.overlay_of, `${tag}.json must declare overlay_of: "${cat}"`).toBe(cat);
      }
    }
  });

  it("is exactly the 30-locale catalogue of the dropdown specification, with its display names", () => {
    expect(UI_LOCALES.map((l) => [l.tag, l.autonym, l.release])).toEqual([
      ["en-US", "English (United States)", 1], ["en-GB", "English (United Kingdom)", 1], ["es-ES", "Español (España)", 1],
      ["fr-FR", "Français (France)", 1], ["de-DE", "Deutsch", 1], ["pt-BR", "Português (Brasil)", 1],
      ["ar-SA", "العربية (السعودية)", 1], ["hi-IN", "हिन्दी", 1], ["ja-JP", "日本語", 1], ["zh-Hans-CN", "简体中文", 1],
      ["es-MX", "Español (México)", 2], ["pt-PT", "Português (Portugal)", 2], ["it-IT", "Italiano", 2], ["nl-NL", "Nederlands", 2],
      ["ko-KR", "한국어", 2], ["zh-Hant-TW", "繁體中文", 2], ["fr-CA", "Français (Canada)", 2], ["fr-SN", "Français (Sénégal)", 2],
      ["ar-MA", "العربية (المغرب)", 2], ["sw-KE", "Kiswahili", 2],
      ["id-ID", "Bahasa Indonesia", 3], ["tr-TR", "Türkçe", 3], ["bn-BD", "বাংলা", 3], ["vi-VN", "Tiếng Việt", 3], ["th-TH", "ไทย", 3],
      ["pl-PL", "Polski", 3], ["ru-RU", "Русский", 3], ["ms-MY", "Bahasa Melayu", 3], ["ur-PK", "اردو", 3], ["fil-PH", "Filipino", 3],
    ]);
    // No national flags (regional-indicator emoji) in any display name.
    expect(UI_LOCALES.filter((l) => /[\u{1F1E6}-\u{1F1FF}]/u.test(l.autonym))).toEqual([]);
    expect(UI_LOCALES.filter((l) => l.direction === "rtl").map((l) => l.tag)).toEqual(["ar-SA", "ar-MA", "ur-PK"]);
  });

  it("removed locales are kept only as inactive catalogues, never registered", () => {
    for (const t of ["en-IN", "en-AU", "en-CA", "de-AT", "ar-AE", ...RETAINED_INACTIVE_CATALOGUES]) {
      expect(UI_LOCALES.find((l) => l.tag === t), t).toBeUndefined();
    }
    for (const t of RETAINED_INACTIVE_CATALOGUES) expect(existsSync(join(MESSAGES, `${t}.json`)), t).toBe(true);
  });

  it("no unreviewed locale is marked REVIEWED (only en-US is)", () => {
    expect(UI_LOCALES.filter((l) => l.catalog_status === "REVIEWED").map((l) => l.tag)).toEqual(["en-US"]);
  });

  it("every locale's one-time suggested currency is a current ISO 4217 fiat code", () => {
    for (const l of UI_LOCALES) {
      expect(SUGGESTED_CURRENCY[l.tag], l.tag).toBeDefined();
      expect(isIsoDisplayCurrency(SUGGESTED_CURRENCY[l.tag]), l.tag).toBe(true);
    }
  });
});
