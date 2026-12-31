/**
 * UI locale registry: exactly the 30 locales of ZoikoVertex_Global_Language_Dropdown v1.0
 * (2026-12-26), in its order. Mirror of backend/src/domains/localization/locales.ts — keep the
 * two in sync. No locale outside this list may be offered or saved.
 *
 * catalog_status:
 *   REVIEWED                  → selectable (release 3 also needs formal approval, see below)
 *   MACHINE_DRAFT_UNREVIEWED  → never selectable for users; local preview only when
 *                               NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW=true outside production
 *   NOT_STARTED               → no usable catalogue yet (every key falls back to en-US)
 *
 * release: 1 = primary global languages, 2 = strategic expansion (with release 1 these are the
 * 20 locales of ZV-ENG-I18N-FX-001 §05), 3 = proposed extended coverage, which also needs a formal
 * approval before production (NEXT_PUBLIC_I18N_RELEASE3_APPROVED).
 */
export type CatalogStatus = "REVIEWED" | "MACHINE_DRAFT_UNREVIEWED" | "NOT_STARTED";

export interface UiLocale {
  tag: string;
  direction: "ltr" | "rtl";
  /** Display name in its own script, exactly as the dropdown specification gives it. No flags. */
  autonym: string;
  english: string;
  catalog_status: CatalogStatus;
  release: 1 | 2 | 3;
  /**
   * Regional variant without a full catalogue: messages come from this parent catalogue (then
   * en-US). The variant may add an overlay file (messages/<tag>.json) whose `_meta.parent_excluded`
   * lists parent strings that use another region's vocabulary; those fall back to en-US. Dates,
   * numbers and currency always follow the variant's own CLDR conventions.
   */
  catalog?: string;
}

export const UI_LOCALES: UiLocale[] = [
  // Release 1 — primary global languages
  { tag: "en-US", direction: "ltr", autonym: "English (United States)", english: "American English", catalog_status: "REVIEWED", release: 1 },
  { tag: "en-GB", direction: "ltr", autonym: "English (United Kingdom)", english: "British English", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "es-ES", direction: "ltr", autonym: "Español (España)", english: "Spanish", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "fr-FR", direction: "ltr", autonym: "Français (France)", english: "French", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "de-DE", direction: "ltr", autonym: "Deutsch", english: "German", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "pt-BR", direction: "ltr", autonym: "Português (Brasil)", english: "Brazilian Portuguese", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "ar-SA", direction: "rtl", autonym: "العربية (السعودية)", english: "Arabic", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "hi-IN", direction: "ltr", autonym: "हिन्दी", english: "Hindi", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "ja-JP", direction: "ltr", autonym: "日本語", english: "Japanese", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  { tag: "zh-Hans-CN", direction: "ltr", autonym: "简体中文", english: "Simplified Chinese", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 1 },
  // Release 2 — strategic market expansion
  { tag: "es-MX", direction: "ltr", autonym: "Español (México)", english: "Mexican Spanish", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2, catalog: "es-ES" },
  { tag: "pt-PT", direction: "ltr", autonym: "Português (Portugal)", english: "European Portuguese", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2 },
  { tag: "it-IT", direction: "ltr", autonym: "Italiano", english: "Italian", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2 },
  { tag: "nl-NL", direction: "ltr", autonym: "Nederlands", english: "Dutch", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2 },
  { tag: "ko-KR", direction: "ltr", autonym: "한국어", english: "Korean", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2 },
  { tag: "zh-Hant-TW", direction: "ltr", autonym: "繁體中文", english: "Traditional Chinese", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2 },
  { tag: "fr-CA", direction: "ltr", autonym: "Français (Canada)", english: "Canadian French", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2, catalog: "fr-FR" },
  { tag: "fr-SN", direction: "ltr", autonym: "Français (Sénégal)", english: "French — Senegal", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2, catalog: "fr-FR" },
  { tag: "ar-MA", direction: "rtl", autonym: "العربية (المغرب)", english: "Arabic — Morocco", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2, catalog: "ar-SA" },
  { tag: "sw-KE", direction: "ltr", autonym: "Kiswahili", english: "Swahili", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 2 },
  // Release 3 — extended global coverage (proposed; formal approval required before production)
  { tag: "id-ID", direction: "ltr", autonym: "Bahasa Indonesia", english: "Indonesian", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "tr-TR", direction: "ltr", autonym: "Türkçe", english: "Turkish", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "bn-BD", direction: "ltr", autonym: "বাংলা", english: "Bengali", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "vi-VN", direction: "ltr", autonym: "Tiếng Việt", english: "Vietnamese", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "th-TH", direction: "ltr", autonym: "ไทย", english: "Thai", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "pl-PL", direction: "ltr", autonym: "Polski", english: "Polish", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "ru-RU", direction: "ltr", autonym: "Русский", english: "Russian", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "ms-MY", direction: "ltr", autonym: "Bahasa Melayu", english: "Malay", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "ur-PK", direction: "rtl", autonym: "اردو", english: "Urdu", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
  { tag: "fil-PH", direction: "ltr", autonym: "Filipino", english: "Filipino", catalog_status: "MACHINE_DRAFT_UNREVIEWED", release: 3 },
];

/**
 * Catalogues kept as inactive resources after the 30-locale restriction (2026-12-26). They are not
 * in UI_LOCALES, so they are never offered, accepted or loaded; a saved preference for one of
 * them resolves to en-US. Kept for reuse if Product ever approves the language.
 */
export const RETAINED_INACTIVE_CATALOGUES = ["he-IL", "uk-UA", "sv-SE"] as const;

export const DEFAULT_LOCALE = "en-US";
export const LOCALE_COOKIE = "zv_ui_locale";

/** Master switch for the localization UI. Off by default; when off nothing reads cookies. */
export function i18nUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_FEATURE_I18N_FX_UI === "true";
}

export function unreviewedPreviewAllowed(): boolean {
  return (
    process.env.NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

/**
 * Optional local-preview allowlist of draft locales (e.g. "fr-FR,es-ES"). When set, only the
 * listed MACHINE_DRAFT_UNREVIEWED locales are previewable. It narrows, never widens.
 */
export function previewLocaleAllowed(tag: string): boolean {
  const raw = process.env.NEXT_PUBLIC_I18N_PREVIEW_LOCALES;
  if (raw === undefined || raw.trim() === "") return true;
  return raw.split(",").map((s) => s.trim()).includes(tag);
}

/** Release 3 locales are proposed: even when REVIEWED they stay off until formally approved. */
export function release3Approved(): boolean {
  return process.env.NEXT_PUBLIC_I18N_RELEASE3_APPROVED === "true";
}

export function selectableLocales(): UiLocale[] {
  return UI_LOCALES.filter(
    (l) =>
      (l.catalog_status === "REVIEWED" && (l.release < 3 || release3Approved())) ||
      (l.catalog_status === "MACHINE_DRAFT_UNREVIEWED" && unreviewedPreviewAllowed() && previewLocaleAllowed(l.tag)),
  );
}

/** Resolve a requested tag to a selectable locale, else the default. Never throws. */
export function resolveLocale(requested: string | null | undefined): string {
  if (!requested) return DEFAULT_LOCALE;
  return selectableLocales().some((l) => l.tag === requested) ? requested : DEFAULT_LOCALE;
}

/** Which message catalogue a locale reads (its own, or its parent's for a regional variant). */
export function catalogOf(tag: string): string {
  return UI_LOCALES.find((l) => l.tag === tag)?.catalog ?? tag;
}

export function directionOf(tag: string): "ltr" | "rtl" {
  return UI_LOCALES.find((l) => l.tag === tag)?.direction ?? "ltr";
}
