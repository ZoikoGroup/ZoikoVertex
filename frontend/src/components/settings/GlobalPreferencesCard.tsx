"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Globe } from "lucide-react";
import { LOCALE_COOKIE } from "@/i18n/locales";
import { useI18nFxCapabilities } from "@/lib/i18nfx/useCapabilities";
import { errorKey, i18nFxApi, I18nFxError, ORIGINAL_CURRENCY, preferenceFields, type GlobalPreferenceFields } from "@/lib/i18nfx/client";

type Draft = GlobalPreferenceFields;
const EMPTY: Draft = { ui_locale: null, format_locale: null, target_locale: null, display_currency: null, timezone: null };

function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone");
  } catch {
    return ["UTC"];
  }
}

/** Profile → Language & region. Hidden unless preferences are enabled. */
export default function GlobalPreferencesCard() {
  const t = useTranslations("preferences");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const tt = useTranslations("translator");
  const tdc = useTranslations("displayCurrency");
  const router = useRouter();
  const caps = useI18nFxCapabilities();
  const [version, setVersion] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const zones = useMemo(() => timeZones(), []);

  const enabled = !!caps?.features.I18N_PREFERENCES;

  useEffect(() => {
    if (!enabled) return;
    i18nFxApi.getPreferences()
      .then(({ data }) => { setVersion(data.version); setDraft(preferenceFields(data.stored)); })
      .catch((e) => setMsg({ kind: "err", text: te(errorKey(e) as "generic") }));
  }, [enabled, te]);

  if (!enabled || !caps) return null;

  const uiLocales = caps.ui_locales.filter((l) => l.enabled);
  const targets = Array.from(new Set((caps.translation?.pairs ?? []).filter((p) => p.enabled).map((p) => p.target)));
  const currencies = caps.currencies?.currencies ?? [];

  const preview = (() => {
    const loc = draft.format_locale ?? "en-US";
    try {
      const date = new Intl.DateTimeFormat(loc, { dateStyle: "medium", timeStyle: "short", timeZone: draft.timezone ?? undefined }).format(new Date());
      const number = new Intl.NumberFormat(loc).format("1234567.89" as unknown as number);
      return t("preview", { date, number });
    } catch {
      return "";
    }
  })();

  async function save() {
    if (version === null) return;
    setSaving(true); setMsg(null);
    try {
      const { data } = await i18nFxApi.patchPreferences(draft, version);
      setVersion(data.version);
      setDraft(preferenceFields(data.stored));
      // The locale in effect (a disabled or cleared choice falls back to the default).
      const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(data.resolved.ui_locale)}; path=/; max-age=31536000; SameSite=Lax${secure}`;
      setMsg({ kind: "ok", text: t("saved") });
      router.refresh();
    } catch (e) {
      if (e instanceof I18nFxError && e.code === "VERSION_CONFLICT") {
        const { data } = await i18nFxApi.getPreferences();
        setVersion(data.version); setDraft(preferenceFields(data.stored));
        setMsg({ kind: "err", text: t("conflict") });
      } else {
        setMsg({ kind: "err", text: te(errorKey(e) as "generic") });
      }
    } finally {
      setSaving(false);
    }
  }

  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [k]: e.target.value || null }));
  const field = "w-full rounded-lg bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]";
  const label = "block text-xs font-semibold text-[var(--foreground-muted)] mb-1";
  const def = <option value="">{t("useDefault")}</option>;

  return (
    <div className="zv-i18nfx bg-[var(--card)] border border-[var(--border)] rounded-2xl shadow-sm">
      <div className="px-8 py-6 border-b border-[var(--border)] flex items-center gap-3">
        <Globe className="w-5 h-5 text-[var(--foreground-muted)]" aria-hidden />
        <div>
          <h2 className="text-base font-bold text-[var(--foreground)]">{t("title")}</h2>
          <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t("description")}</p>
        </div>
      </div>
      <form className="p-8 grid gap-5 sm:grid-cols-2 max-w-4xl" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label><span className={label}>{t("uiLocale")}</span>
          <select className={field} value={draft.ui_locale ?? ""} onChange={set("ui_locale")}>{def}
            {uiLocales.map((l) => <option key={l.tag} value={l.tag} lang={l.tag}>{l.autonym}</option>)}
          </select>
        </label>
        <label><span className={label}>{t("formatLocale")}</span>
          <select className={field} value={draft.format_locale ?? ""} onChange={set("format_locale")}>{def}
            {caps.format_locales.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label><span className={label}>{t("timezone")}</span>
          <select className={field} value={draft.timezone ?? ""} onChange={set("timezone")}>{def}
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        {currencies.length > 0 && (
          <label><span className={label}>{t("displayCurrency")}</span>
            <select className={field} value={draft.display_currency ?? ""} onChange={set("display_currency")}>{def}
              <option value={ORIGINAL_CURRENCY}>{tdc("original")}</option>
              {currencies.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
            </select>
          </label>
        )}
        {targets.length > 0 && (
          <label><span className={label}>{t("targetLocale")}</span>
            <select className={field} value={draft.target_locale ?? ""} onChange={set("target_locale")}>{def}
              {targets.map((l) => <option key={l} value={l}>{tt(`lang_${l}` as "lang_en")}</option>)}
            </select>
          </label>
        )}
        <p className="sm:col-span-2 text-xs text-[var(--foreground-muted)]" dir="auto">{preview}</p>
        <div className="sm:col-span-2 flex items-center gap-3">
          <button type="submit" disabled={saving || version === null}
            className="rounded-lg bg-[var(--accent)] text-[var(--accent-foreground)] px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {saving ? tc("saving") : tc("save")}
          </button>
          {msg && <span role={msg.kind === "err" ? "alert" : "status"} className={`text-xs ${msg.kind === "err" ? "text-[var(--danger,#ef4444)]" : "text-success-text"}`}>{msg.text}</span>}
        </div>
      </form>
    </div>
  );
}
