"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { mediaSizeProblem } from "@/lib/uploadLimits";

/**
 * Translated twin of `mediaSizeError` (lib/uploadLimits): the same limits and checks,
 * with the message in the user's UI language. English text is unchanged.
 */
export function useMediaSizeError(): (file: { size: number; type: string }) => string | null {
  const t = useTranslations("uploadLimits");
  return useCallback((file: { size: number; type: string }) => {
    const p = mediaSizeProblem(file);
    if (!p) return null;
    return p.kind === "unsupported" ? t("unsupported") : t(p.kind, { size: p.size, max: p.max });
  }, [t]);
}
