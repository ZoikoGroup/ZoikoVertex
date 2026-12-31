"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Languages } from "lucide-react";
import { useI18nFxCapabilities } from "@/lib/i18nfx/useCapabilities";
import TranslatorPanel from "./TranslatorPanel";

/**
 * Inline "Translate" entry point for Inbox / Content Studio. Opens the
 * Translator prefilled with `text`. It never writes the translation back into
 * the caller's content: the user reviews and copies it deliberately.
 * Renders nothing unless translation is enabled for this user.
 */
export default function TranslateButton({ text, className = "" }: { text: string; className?: string }) {
  const t = useTranslations("tools");
  const caps = useI18nFxCapabilities();
  const [open, setOpen] = useState(false);
  if (!caps?.features.TRANSLATION || !text.trim()) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--foreground-muted)] hover:text-[var(--accent)] transition-colors ${className}`}
      >
        <Languages className="w-3.5 h-3.5" aria-hidden />
        {t("translator")}
      </button>
      <TranslatorPanel open={open} onClose={() => setOpen(false)} capabilities={caps} initialText={text} />
    </>
  );
}
