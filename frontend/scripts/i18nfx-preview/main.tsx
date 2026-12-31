/// <reference types="vite/client" />
/**
 * ISOLATED LOCAL PREVIEW of the i18n/FX features. It mounts the REAL components (the same files
 * the app imports) with the app's real CSS, talking to the local preview backend through /api.
 *
 * What is real: LanguageSelector, ToolsMenu (Translator + Currency converter), TranslateButton,
 * GlobalPreferencesCard and the Translation Drafts page; the backend i18n/FX code; the local
 * translation models; Frankfurter daily reference rates.
 * What is NOT the real app: this page chrome (header bar, tabs, sample Inbox message and Publish
 * caption). The logged-in app needs Supabase, which this preview deliberately cannot reach.
 */
import "../../src/app/globals.css";
import "../../src/i18n/rtl.css";
import "../../src/i18n/scripts.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { directionOf, LOCALE_COOKIE, resolveLocale } from "@/i18n/locales";
import LanguageSelector from "@/components/tools/LanguageSelector";
import ToolsMenu from "@/components/tools/ToolsMenu";
import TranslateButton from "@/components/tools/TranslateButton";
import GlobalPreferencesCard from "@/components/settings/GlobalPreferencesCard";
import TranslationsPage from "../../src/app/(dashboard)/translations/page";
import en from "../../messages/en-US.json";

const catalogs = import.meta.glob("../../messages/*.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>;
const cookie = document.cookie.split("; ").find((c) => c.startsWith(`${LOCALE_COOKIE}=`))?.split("=")[1];
const locale = resolveLocale(cookie ? decodeURIComponent(cookie) : null);

// Same fallback as src/i18n/request.ts: missing keys come from en-US (one level of namespaces).
function messagesFor(tag: string) {
  const over = catalogs[`../../messages/${tag}.json`] ?? {};
  const out: Record<string, unknown> = { ...en };
  for (const [ns, v] of Object.entries(over)) {
    if (ns.startsWith("_")) continue;
    out[ns] = { ...((en as Record<string, unknown>)[ns] as object), ...(v as object) };
  }
  return out;
}
document.documentElement.lang = locale;
document.documentElement.dir = directionOf(locale);
const theme = new URLSearchParams(location.search).get("theme") ?? "dark";
document.documentElement.classList.add(theme);

// Test inputs written for this preview (source text to translate, not translations).
const INBOX_MESSAGE = "Hi team! Could you confirm that order 48213 ships before Friday? I will be at the Paris office until 5 pm. Thanks, Ana";
const PUBLISH_CAPTION = "Our new reporting dashboard is live today. Track every campaign in one place and export your results in seconds. #analytics";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "inbox", label: "Inbox" },
  { id: "publish", label: "Publish" },
  { id: "profile", label: "Profile" },
  { id: "translations", label: "Translation Drafts" },
] as const;

function App() {
  const [tab, setTab] = useState(location.hash.slice(1) || "overview");
  useEffect(() => {
    const on = () => setTab(location.hash.slice(1) || "overview");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const card = "rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4";
  return (
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale) as never} timeZone="UTC">
      <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
        <div role="note" className="bg-amber-500/15 border-b border-amber-600/30 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-300">
          Isolated local preview: synthetic test user, no Supabase, in-memory data, flags on for this process only.
          Languages and translations marked “Preview / Not verified” have not passed human review.
        </div>
        <header className="flex items-center gap-3 border-b border-[var(--border)] px-4 h-14">
          <span className="font-semibold">ZoikoVertex</span>
          <span className="text-xs text-[var(--foreground-muted)]">header (preview chrome)</span>
          <div className="ms-auto flex items-center gap-2" data-testid="header-actions">
            <LanguageSelector />
            <ToolsMenu />
          </div>
        </header>
        <nav className="flex gap-1 border-b border-[var(--border)] px-4" aria-label="Preview sections">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined}
              className={`px-3 py-2 text-sm ${tab === t.id ? "border-b-2 border-[var(--accent)] font-semibold" : "text-[var(--foreground-muted)]"}`}>{t.label}</a>
          ))}
        </nav>
        <main className="mx-auto max-w-4xl p-4 space-y-4">
          {tab === "overview" && (
            <section className={card}>
              <h1 className="text-lg font-semibold mb-2">What this preview shows</h1>
              <ul className="list-disc ps-5 text-sm space-y-1">
                <li>Header: the language selector and the Tools menu (Translator, Currency converter) are the components the app header renders.</li>
                <li>Inbox and Publish tabs: the Translate button exactly as placed on those pages, with sample text.</li>
                <li>Profile tab: the Language &amp; region preferences card.</li>
                <li>Translation Drafts tab: the /translations page (reached from the new sidebar link in the app).</li>
              </ul>
              <p className="mt-3 text-xs text-[var(--foreground-muted)]">Current interface language: {locale}</p>
            </section>
          )}
          {tab === "inbox" && (
            <section className={card} aria-label="Inbox message (sample)">
              <p className="text-xs text-[var(--foreground-muted)] mb-2">Inbox › message from Ana (sample text)</p>
              <div className="flex justify-end"><TranslateButton text={INBOX_MESSAGE} /></div>
              <p className="mt-2 text-sm">{INBOX_MESSAGE}</p>
            </section>
          )}
          {tab === "publish" && (
            <section className={card} aria-label="Publish caption (sample)">
              <label className="block text-xs font-semibold text-[var(--foreground-muted)] mb-1" htmlFor="caption">Caption</label>
              <textarea id="caption" readOnly value={PUBLISH_CAPTION} rows={3}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm" />
              <TranslateButton text={PUBLISH_CAPTION} />
            </section>
          )}
          {tab === "profile" && <GlobalPreferencesCard />}
          {tab === "translations" && <TranslationsPage />}
        </main>
      </div>
    </NextIntlClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
