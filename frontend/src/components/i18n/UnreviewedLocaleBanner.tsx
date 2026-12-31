"use client";

import { useLocale, useTranslations } from "next-intl";
import { useDisplayPrefs } from "@/lib/i18nfx/displayPrefs";
import { UI_LOCALES, i18nUiEnabled } from "@/i18n/locales";

/** English source of `language.unreviewedNotice`, shown next to the draft so the notice itself
 *  is never only machine-translated (a test keeps it identical to en-US.json). */
export const EN_UNREVIEWED_NOTICE = "This language is a machine draft that has not been reviewed. It is shown only in local preview.";

/**
 * A visible strip under the header while the interface language is an UNREVIEWED machine
 * draft (local preview only). Reviewed languages and English show nothing.
 */
export default function UnreviewedLocaleBanner() {
  const locale = useLocale();
  const p = useDisplayPrefs();
  const t = useTranslations("language");
  const tc = useTranslations("common");
  // Status from the server when it reports languages; otherwise (an API without i18n/FX routes)
  // from the frontend's own registry, so an unreviewed draft is always identified.
  const entry = p.caps?.ui_locales.length
    ? p.caps.ui_locales.find((l) => l.tag === locale)
    : i18nUiEnabled() ? UI_LOCALES.find((l) => l.tag === locale) : undefined;
  if (!entry || entry.catalog_status === "REVIEWED") return null;
  const translated = t("unreviewedNotice");
  const english = translated !== EN_UNREVIEWED_NOTICE ? EN_UNREVIEWED_NOTICE : undefined;
  // Compact: one thin line. The English source stays available (hover, and for screen readers)
  // so the notice is never only machine-translated.
  return (
    <div role="status" data-zv-unreviewed-locale={locale} title={english}
      className="zv-i18nfx shrink-0 border-b border-amber-200 bg-amber-50/70 px-4 py-0.5 text-[11px] leading-5 text-amber-900 truncate">
      <span className="me-1.5 rounded bg-amber-200/80 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide">{tc("previewShort")}</span>
      <span>{translated}</span>
      {english && <span lang="en" dir="ltr" className="sr-only"> ({english})</span>}
    </div>
  );
}
