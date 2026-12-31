/**
 * UI locale registry and formatting/timezone validation (spec §04–§05).
 *
 * catalog_status reflects human review of the UI message catalog:
 *   REVIEWED                  → may be enabled
 *   MACHINE_DRAFT_UNREVIEWED  → never enabled for users; local preview only when
 *                               I18N_ALLOW_UNREVIEWED_PREVIEW=true outside production
 *
 * Keep in sync with frontend/src/i18n/locales.ts.
 */
export type CatalogStatus = 'REVIEWED' | 'MACHINE_DRAFT_UNREVIEWED' | 'NOT_STARTED';

export interface UiLocale {
  tag: string;             // BCP 47
  direction: 'ltr' | 'rtl';
  autonym: string;         // name in its own script, exactly as the dropdown specification gives it (no flags)
  english: string;
  catalog_status: CatalogStatus;
  /** 1 primary, 2 strategic expansion (with 1: ZV-ENG-I18N-FX-001 §05), 3 proposed (formal approval needed). */
  release: 1 | 2 | 3;
  /** Regional variant that reuses this catalogue's text (frontend/src/i18n/locales.ts). */
  catalog?: string;
}

/** Exactly the 30 locales of ZoikoVertex_Global_Language_Dropdown v1.0 (2026-12-26), in its order. */
export const UI_LOCALES: UiLocale[] = [
  // Release 1 — primary global languages
  { tag: 'en-US', direction: 'ltr', autonym: 'English (United States)', english: 'American English', catalog_status: 'REVIEWED', release: 1 },
  { tag: 'en-GB', direction: 'ltr', autonym: 'English (United Kingdom)', english: 'British English', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'es-ES', direction: 'ltr', autonym: 'Español (España)', english: 'Spanish', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'fr-FR', direction: 'ltr', autonym: 'Français (France)', english: 'French', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'de-DE', direction: 'ltr', autonym: 'Deutsch', english: 'German', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'pt-BR', direction: 'ltr', autonym: 'Português (Brasil)', english: 'Brazilian Portuguese', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'ar-SA', direction: 'rtl', autonym: 'العربية (السعودية)', english: 'Arabic', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'hi-IN', direction: 'ltr', autonym: 'हिन्दी', english: 'Hindi', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'ja-JP', direction: 'ltr', autonym: '日本語', english: 'Japanese', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  { tag: 'zh-Hans-CN', direction: 'ltr', autonym: '简体中文', english: 'Simplified Chinese', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 1 },
  // Release 2 — strategic market expansion
  { tag: 'es-MX', direction: 'ltr', autonym: 'Español (México)', english: 'Mexican Spanish', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2, catalog: 'es-ES' },
  { tag: 'pt-PT', direction: 'ltr', autonym: 'Português (Portugal)', english: 'European Portuguese', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2 },
  { tag: 'it-IT', direction: 'ltr', autonym: 'Italiano', english: 'Italian', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2 },
  { tag: 'nl-NL', direction: 'ltr', autonym: 'Nederlands', english: 'Dutch', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2 },
  { tag: 'ko-KR', direction: 'ltr', autonym: '한국어', english: 'Korean', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2 },
  { tag: 'zh-Hant-TW', direction: 'ltr', autonym: '繁體中文', english: 'Traditional Chinese', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2 },
  { tag: 'fr-CA', direction: 'ltr', autonym: 'Français (Canada)', english: 'Canadian French', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2, catalog: 'fr-FR' },
  { tag: 'fr-SN', direction: 'ltr', autonym: 'Français (Sénégal)', english: 'French — Senegal', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2, catalog: 'fr-FR' },
  { tag: 'ar-MA', direction: 'rtl', autonym: 'العربية (المغرب)', english: 'Arabic — Morocco', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2, catalog: 'ar-SA' },
  { tag: 'sw-KE', direction: 'ltr', autonym: 'Kiswahili', english: 'Swahili', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 2 },
  // Release 3 — extended global coverage (proposed; formal approval required before production)
  { tag: 'id-ID', direction: 'ltr', autonym: 'Bahasa Indonesia', english: 'Indonesian', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'tr-TR', direction: 'ltr', autonym: 'Türkçe', english: 'Turkish', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'bn-BD', direction: 'ltr', autonym: 'বাংলা', english: 'Bengali', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'vi-VN', direction: 'ltr', autonym: 'Tiếng Việt', english: 'Vietnamese', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'th-TH', direction: 'ltr', autonym: 'ไทย', english: 'Thai', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'pl-PL', direction: 'ltr', autonym: 'Polski', english: 'Polish', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'ru-RU', direction: 'ltr', autonym: 'Русский', english: 'Russian', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'ms-MY', direction: 'ltr', autonym: 'Bahasa Melayu', english: 'Malay', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'ur-PK', direction: 'rtl', autonym: 'اردو', english: 'Urdu', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
  { tag: 'fil-PH', direction: 'ltr', autonym: 'Filipino', english: 'Filipino', catalog_status: 'MACHINE_DRAFT_UNREVIEWED', release: 3 },
];

export const DEFAULT_UI_LOCALE = 'en-US';

export function unreviewedPreviewAllowed(): boolean {
  return process.env.I18N_ALLOW_UNREVIEWED_PREVIEW === 'true' && process.env.NODE_ENV !== 'production';
}

/**
 * Optional local-preview allowlist of draft locales (e.g. "fr-FR,es-ES"). When set, only the
 * listed MACHINE_DRAFT_UNREVIEWED locales are previewable. It narrows, never widens.
 */
export function previewLocaleAllowed(tag: string): boolean {
  const raw = process.env.I18N_PREVIEW_LOCALES;
  if (raw === undefined || raw.trim() === '') return true;
  return raw.split(',').map(s => s.trim()).includes(tag);
}

/** Release 3 locales are proposed: even when REVIEWED they stay off until formally approved. */
export function release3Approved(): boolean {
  return process.env.I18N_RELEASE3_APPROVED === 'true';
}

/** Locales a user may select right now. */
export function enabledUiLocales(): UiLocale[] {
  return UI_LOCALES.filter(l =>
    (l.catalog_status === 'REVIEWED' && (l.release < 3 || release3Approved())) ||
    (l.catalog_status === 'MACHINE_DRAFT_UNREVIEWED' && unreviewedPreviewAllowed() && previewLocaleAllowed(l.tag)));
}

export function isEnabledUiLocale(tag: unknown): tag is string {
  return typeof tag === 'string' && enabledUiLocales().some(l => l.tag === tag);
}

/** Formatting locales: independent of UI language (spec §04), restricted to the 30 registry tags. */
export const FORMAT_LOCALES: string[] = UI_LOCALES.map(l => l.tag);   // the same 30 tags; nothing else is accepted

export function isSupportedFormatLocale(tag: unknown): tag is string {
  if (typeof tag !== 'string' || !FORMAT_LOCALES.includes(tag)) return false;
  try { return Intl.getCanonicalLocales(tag)[0] === tag; } catch { return false; }
}

/** IANA timezone check via Intl (rejects unknown zones and offsets). */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
