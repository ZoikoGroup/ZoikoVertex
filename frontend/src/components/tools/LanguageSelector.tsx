"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronDown, Globe, Search } from "lucide-react";
import { LOCALE_COOKIE, UI_LOCALES, i18nUiEnabled, selectableLocales } from "@/i18n/locales";
import { useI18nFxCapabilities } from "@/lib/i18nfx/useCapabilities";
import { i18nFxApi } from "@/lib/i18nfx/client";
import { useDisplayPrefs } from "@/lib/i18nfx/displayPrefs";
import { queueCurrencySuggestion } from "@/lib/i18nfx/currencySuggestion";

type Option = { tag: string; autonym: string; catalog_status: string };

/** Case- and accent-insensitive match on the native name, the English name and the tag. */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("en-US");
}

/** Cookie drives server rendering; one year, lax, path=/, Secure on HTTPS. */
function writeLocaleCookie(tag: string): void {
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(tag)}; path=/; max-age=31536000; SameSite=Lax${secure}`;
}

/**
 * Interface language selector (ZoikoVertex_Global_Language_Dropdown v1.0 §4): a globe button
 * showing the current language opens a searchable, scrollable list of the locales the server
 * offers (only REVIEWED catalogues, or unreviewed drafts in local preview), named in their own
 * scripts exactly as specified, without flags. Keyboard: Enter/Space/↓ open; ↑/↓/Home/End move;
 * Enter chooses; Escape closes and returns focus. On narrow screens the list is a bottom sheet,
 * rendered in a portal on <body>: the header's backdrop blur makes the header the containing block
 * of position:fixed descendants, which pinned the sheet to the header and pushed it off-screen
 * (found by the §30 mobile browser run).
 */
export default function LanguageSelector() {
  const t = useTranslations("language");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const caps = useI18nFxCapabilities();
  const prefs = useDisplayPrefs();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Narrow screens (< Tailwind "sm", 640 px) get the bottom sheet; jsdom/SSR default to the dropdown.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 639.98px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Server list when the backend offers it. If the UI flag is on but the backend does not
  // serve capabilities (e.g. an API without the i18n/FX routes), fall back to the same
  // frontend-gated list the server renderer accepts (selectableLocales), so switching still
  // works from the cookie alone. Nothing is saved server-side in that case.
  const options: Option[] = caps
    ? caps.ui_locales.filter((l) => l.enabled)
    : i18nUiEnabled() ? selectableLocales() : [];
  const current = UI_LOCALES.find((l) => l.tag === locale);
  const currentName = current?.autonym ?? locale;

  const filtered = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return options;
    return options.filter((o) => {
      const reg = UI_LOCALES.find((l) => l.tag === o.tag);
      return [o.autonym, reg?.english ?? "", o.tag].some((s) => fold(s).includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, caps, options.length]);

  // Opening: search box focused, the current language highlighted and scrolled into view.
  // The query is cleared on close (not on open), so reopening does not reset the highlight to the
  // first row; focus moves synchronously after the list renders, so keys typed at once reach it.
  useEffect(() => {
    if (!open) { setQuery(""); return; }
    setActive(Math.max(0, options.findIndex((o) => o.tag === locale)));
    searchRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, open, filtered.length]);
  // Close on an outside click (the list is otherwise modal-less, like a menu).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!rootRef.current?.contains(t) && !sheetRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Always visible in the top bar for every login. When the feature is off or the server
  // offers nothing to choose between, show a disabled control on the current language.
  // No request is made in that state (useI18nFxCapabilities does not fetch when the flag is off).
  if (options.length < 2) {
    return (
      <div className="zv-i18nfx relative flex items-center" data-zv-unavailable="language">
        <span aria-hidden="true" className="hidden xl:inline me-1 text-[10px] font-bold uppercase tracking-wider text-[var(--foreground-muted)]">{t("headerLabel")}</span>
        <button
          type="button"
          id="zv-ui-locale"
          disabled
          aria-label={`${t("selectLabel")}: ${currentName}`}
          aria-describedby="zv-ui-locale-hint"
          title={t("unavailableHint")}
          className="h-9 inline-flex items-center gap-1.5 px-2 rounded-lg text-xs font-semibold text-[var(--foreground-muted)] opacity-70 cursor-not-allowed"
        >
          <Globe className="w-4 h-4 shrink-0" aria-hidden />
          <span lang={locale} className="hidden sm:inline max-w-[8.5rem] xl:max-w-[13rem] truncate">{currentName}</span>
        </button>
        <span id="zv-ui-locale-hint" className="sr-only">{t("unavailableHint")}</span>
      </div>
    );
  }

  async function choose(tag: string) {
    setOpen(false);
    buttonRef.current?.focus();
    if (tag === locale) return;
    setNotice(null);
    writeLocaleCookie(tag);
    queueCurrencySuggestion(tag);   // offered once by the Currency control; never applied automatically
    if (caps?.features.I18N_PREFERENCES) {
      try {
        const cur = await i18nFxApi.getPreferences();
        await i18nFxApi.patchPreferences({ ui_locale: tag }, cur.data.version);
        await prefs.refresh();   // keep the platform-wide preferences in step (no-op outside the dashboard)
      } catch {
        setNotice(t("saveFailed"));
      }
    }
    startTransition(() => router.refresh());
  }

  function onKey(e: React.KeyboardEvent) {
    const last = filtered.length - 1;
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); setActive((i) => Math.min(last, i + 1)); break;
      case "ArrowUp": e.preventDefault(); setActive((i) => Math.max(0, i - 1)); break;
      case "Home": e.preventDefault(); setActive(0); break;
      case "End": e.preventDefault(); setActive(Math.max(0, last)); break;
      case "Enter": e.preventDefault(); if (filtered[active]) void choose(filtered[active].tag); break;
      case "Escape": e.preventDefault(); setOpen(false); buttonRef.current?.focus(); break;
      case "Tab": setOpen(false); break;
    }
  }

  const optionId = (i: number) => `${listId}-o${i}`;
  const popover = (
    <div
      ref={sheetRef}
      dir={UI_LOCALES.find((l) => l.tag === locale)?.direction ?? "ltr"}
      className={narrow
        ? "fixed inset-x-2 bottom-2 z-[61] rounded-xl border border-[var(--border)] bg-[var(--surface,#0f172a)] shadow-2xl"
        : "absolute top-full end-0 mt-1 w-72 z-50 rounded-xl border border-[var(--border)] bg-[var(--surface,#0f172a)] shadow-2xl"}
      onKeyDown={onKey}
    >
      <div className="relative p-2 border-b border-[var(--border)]">
        <Search className="w-4 h-4 absolute start-4 top-1/2 -translate-y-1/2 text-[var(--foreground-muted)] pointer-events-none" aria-hidden />
        <input
          ref={searchRef}
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={filtered.length ? optionId(active) : undefined}
          aria-label={t("searchLabel")}
          placeholder={t("searchPlaceholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full h-9 ps-8 pe-2 rounded-lg bg-[var(--surface-hover)] text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        />
      </div>
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={t("listLabel")}
        className="max-h-[min(60vh,22rem)] overflow-y-auto overscroll-contain py-1"
      >
        {filtered.map((o, i) => {
          const selected = o.tag === locale;
          return (
            <li
              key={o.tag}
              id={optionId(i)}
              data-index={i}
              data-tag={o.tag}
              role="option"
              aria-selected={selected}
              onPointerMove={() => setActive(i)}
              onClick={() => void choose(o.tag)}
              className={`mx-1 flex min-h-11 sm:min-h-9 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm ${
                i === active ? "bg-[var(--surface-hover)]" : ""} ${selected ? "font-semibold text-[var(--accent)]" : "text-[var(--foreground)]"}`}
            >
              <Check className={`w-4 h-4 shrink-0 ${selected ? "" : "invisible"}`} aria-hidden />
              <span lang={o.tag} dir="auto" className="flex-1 truncate">{o.autonym}</span>
              {o.catalog_status !== "REVIEWED" && (
                <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-[var(--foreground-muted)]">{tc("previewShort")}</span>
              )}
            </li>
          );
        })}
        {!filtered.length && (
          <li role="presentation" className="px-3 py-2 text-sm text-[var(--foreground-muted)]">{t("noMatches", { query })}</li>
        )}
      </ul>
    </div>
  );

  return (
    <div ref={rootRef} className="zv-i18nfx relative flex items-center">
      <span aria-hidden="true" className="hidden xl:inline me-1 text-[10px] font-bold uppercase tracking-wider text-[var(--foreground-muted)]">{t("headerLabel")}</span>
      <button
        ref={buttonRef}
        type="button"
        id="zv-ui-locale"
        data-value={locale}
        disabled={pending}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${t("selectLabel")}: ${currentName}`}
        title={current?.catalog_status === "MACHINE_DRAFT_UNREVIEWED" ? t("unreviewedNotice") : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); } }}
        className="h-9 inline-flex items-center gap-1.5 px-2 rounded-lg text-xs font-semibold text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <Globe className="w-4 h-4 shrink-0" aria-hidden />
        <span lang={locale} className="hidden sm:inline max-w-[8.5rem] xl:max-w-[13rem] truncate">{currentName}</span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden />
      </button>

      {open && !narrow && popover}
      {open && narrow && typeof document !== "undefined" && createPortal(
        <div className="zv-i18nfx">
          <div aria-hidden="true" className="fixed inset-0 z-[60] bg-black/40" />
          {popover}
        </div>,
        document.body,
      )}
      {notice && <span role="status" className="sr-only">{notice}</span>}
    </div>
  );
}



