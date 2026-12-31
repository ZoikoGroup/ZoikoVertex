"use client";

import { useEffect } from "react";
import { useLocale, useTranslations } from "next-intl";
import { registerServerErrorTranslator } from "@/lib/i18nfx/serverErrors";

/**
 * Connects lib/api's error messages to the `serverErrors` catalogue for the active locale
 * (report §32.2). English locales register nothing, so en-US/en-GB output is unchanged.
 */
export default function ServerErrorLocalizer() {
  const locale = useLocale();
  const t = useTranslations("serverErrors");
  useEffect(() => {
    if (locale.startsWith("en")) {
      registerServerErrorTranslator(null);
      return;
    }
    registerServerErrorTranslator((key, values) => t(key as never, values as never), locale);
    return () => registerServerErrorTranslator(null);
  }, [locale, t]);
  return null;
}
