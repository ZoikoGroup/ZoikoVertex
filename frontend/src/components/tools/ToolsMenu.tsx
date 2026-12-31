"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Wrench, Languages, Coins } from "lucide-react";
import { Popover } from "@/components/ui/primitives";
import { useI18nFxCapabilities } from "@/lib/i18nfx/useCapabilities";
import TranslatorPanel from "./TranslatorPanel";
import CurrencyConverterPanel from "./CurrencyConverterPanel";

type Tool = "translator" | "currency" | null;

/**
 * Header "Tools" menu. Renders nothing unless the UI flag is on AND the server
 * reports at least one tool enabled for this user — so with flags off the
 * header is exactly as before.
 */
export default function ToolsMenu() {
  const t = useTranslations("tools");
  const caps = useI18nFxCapabilities();
  const anchor = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tool, setTool] = useState<Tool>(null);

  const translation = !!caps?.features.TRANSLATION;
  const fx = !!caps?.features.FX;
  if (!caps || (!translation && !fx)) return null;

  const open = (which: Tool) => { setMenuOpen(false); setTool(which); };
  const itemCls =
    "w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] outline-none transition-colors";

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={t("menuLabel")}
        className="relative w-9 h-9 flex items-center justify-center rounded-lg text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-all duration-200"
      >
        <Wrench className="w-4 h-4" />
      </button>
      <Popover open={menuOpen} onClose={() => setMenuOpen(false)} anchorRef={anchor} align="end" className="fixed w-72 p-1.5">
        <div role="menu" aria-label={t("menuLabel")}>
          {translation && (
            <button role="menuitem" type="button" className={itemCls} onClick={() => open("translator")}>
              <Languages className="w-4 h-4 mt-0.5 shrink-0 text-[var(--accent)]" />
              <span>
                <span className="block text-sm font-semibold text-[var(--foreground)]">{t("translator")}</span>
                <span className="block text-xs text-[var(--foreground-muted)]">{t("translatorHint")}</span>
              </span>
            </button>
          )}
          {fx && (
            <button role="menuitem" type="button" className={itemCls} onClick={() => open("currency")}>
              <Coins className="w-4 h-4 mt-0.5 shrink-0 text-[var(--accent)]" />
              <span>
                <span className="block text-sm font-semibold text-[var(--foreground)]">{t("currencyConverter")}</span>
                <span className="block text-xs text-[var(--foreground-muted)]">{t("currencyConverterHint")}</span>
              </span>
            </button>
          )}
        </div>
      </Popover>
      {translation && (
        <TranslatorPanel open={tool === "translator"} onClose={() => setTool(null)} capabilities={caps} />
      )}
      {fx && <CurrencyConverterPanel open={tool === "currency"} onClose={() => setTool(null)} />}
    </>
  );
}
