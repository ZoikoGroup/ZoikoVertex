"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Languages, RefreshCw, Send, Pencil, AlertTriangle, Bot } from "lucide-react";
import { useI18nFxCapabilities } from "@/lib/i18nfx/useCapabilities";
import { errorKey, i18nFxApi, type TranslationVariant } from "@/lib/i18nfx/client";

const RTL_BASE = new Set(["ar", "ur", "he", "fa"]);
const isRtlLocale = (tag: string) => RTL_BASE.has(tag.split("-")[0].toLowerCase());
const STATUS_STYLE: Record<TranslationVariant["status"], string> = {
  MACHINE_DRAFT: "bg-[var(--surface)] text-[var(--foreground-muted)]",
  HUMAN_EDITED: "bg-[var(--surface)] text-[var(--foreground)]",
  REVIEW_PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  APPROVED: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  REJECTED: "bg-red-500/10 text-red-600 dark:text-red-400",
  STALE: "bg-[var(--surface)] text-[var(--foreground-muted)]",
};

/** Translation draft review screen: list, edit (new revision), send to the Review Queue. */
export default function TranslationDraftsPage() {
  const t = useTranslations("drafts");
  const te = useTranslations("errors");
  const caps = useI18nFxCapabilities();
  const [rows, setRows] = useState<TranslationVariant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setRows((await i18nFxApi.syncVariantReviews()).data); } catch (e) { setError(te(errorKey(e) as "generic")); }
  }, [te]);

  useEffect(() => { if (caps?.features.TRANSLATION) void load(); }, [caps, load]);

  if (!caps) return null;
  if (!caps.features.TRANSLATION) {
    return <div className="p-8 text-sm text-[var(--foreground-muted)]">{t("unavailable")}</div>;
  }

  async function act(id: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(id); setError(null); setNotice(null);
    try { await fn(); if (ok) setNotice(ok); setEditing(null); await load(); }
    catch (e) { setError(te(errorKey(e) as "generic")); }
    finally { setBusy(null); }
  }

  return (
    <div className="zv-i18nfx p-6 sm:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--foreground)] flex items-center gap-2">
            <Languages className="w-6 h-6" aria-hidden /> {t("title")}
          </h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-1">{t("description")}</p>
        </div>
        <button type="button" onClick={() => void load()} className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground-muted)] hover:text-[var(--foreground)]">
          <RefreshCw className="w-3.5 h-3.5" aria-hidden /> {t("refresh")}
        </button>
      </div>

      {error && (
        <div role="alert" className="flex gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-500" aria-hidden /> {error}
        </div>
      )}
      {notice && <p role="status" className="text-sm text-success-text">{notice}</p>}

      {rows && rows.length === 0 && <p className="text-sm text-[var(--foreground-muted)]">{t("empty")}</p>}

      <ul className="space-y-4">
        {rows?.map((v) => {
          const canEdit = v.status !== "REVIEW_PENDING" && v.status !== "APPROVED";
          const canSubmit = v.status === "MACHINE_DRAFT" || v.status === "HUMAN_EDITED" || v.status === "REJECTED";
          const isEditing = editing?.id === v.variant_id;
          return (
            <li key={v.variant_id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-[var(--foreground)]" dir="ltr">{v.source_locale} → {v.target_locale}</span>
                <span className={`px-2 py-0.5 rounded-full font-semibold ${STATUS_STYLE[v.status]}`}>{t(`status_${v.status}`)}</span>
                <span className="text-[var(--foreground-muted)]">{t("colRevision")} {v.revision}</span>
                {v.created_by_agent && <span className="font-semibold text-[var(--foreground)]">{t("createdByAgent")}</span>}
                {v.machine_generated && (
                  <span className="flex items-center gap-1 text-[var(--foreground-muted)]"><Bot className="w-3 h-3" aria-hidden />{t("machineGenerated")}{v.model_id ? ` · ${v.model_id}` : ""}</span>
                )}
              </div>
              {v.qualified_reviewer_required && <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">{t("qualifiedReviewer")}</p>}
              {isEditing ? (
                <textarea
                  aria-label={t("edit")}
                  className="w-full min-h-28 rounded-lg bg-[var(--surface)] border border-[var(--border)] p-3 text-sm text-[var(--foreground)]"
                  dir={isRtlLocale(v.target_locale) ? "rtl" : "ltr"} lang={v.target_locale}
                  value={editing.text} onChange={(e) => setEditing({ id: v.variant_id, text: e.target.value })}
                />
              ) : (
                <p className="whitespace-pre-wrap text-sm text-[var(--foreground)]" dir={isRtlLocale(v.target_locale) ? "rtl" : "ltr"} lang={v.target_locale}>{v.text}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {isEditing ? (
                  <button type="button" disabled={busy === v.variant_id || !editing.text.trim()}
                    onClick={() => void act(v.variant_id, () => i18nFxApi.editVariant(v.variant_id, editing.text, v.revision))}
                    className="rounded-lg bg-[var(--accent)] text-[var(--accent-foreground)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50">{t("saveEdit")}</button>
                ) : canEdit && (
                  <button type="button" onClick={() => setEditing({ id: v.variant_id, text: v.text })}
                    className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"><Pencil className="w-3 h-3" aria-hidden />{t("edit")}</button>
                )}
                {canSubmit && !isEditing && (
                  <button type="button" disabled={busy === v.variant_id}
                    onClick={() => void act(v.variant_id, () => i18nFxApi.submitVariant(v.variant_id, v.revision), t("submitted"))}
                    className="flex items-center gap-1 rounded-lg bg-[var(--accent)] text-[var(--accent-foreground)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"><Send className="w-3 h-3" aria-hidden />{t("submit")}</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
