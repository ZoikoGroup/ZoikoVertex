"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeftRight, Copy, Check, AlertTriangle, Bot, Eraser, History, RotateCcw } from "lucide-react";
import { Drawer } from "@/components/ui/primitives";
import {
  errorKey,
  i18nFxApi,
  I18nFxError,
  newIdempotencyKey,
  type Capabilities,
  type TranslationJob,
  type TranslationQuota,
} from "@/lib/i18nfx/client";

const SOURCE_LANGS = ["auto", "en", "hi", "ar", "fr", "es", "de", "pt", "ja", "zh"] as const;
const PURPOSES = ["personal_reading", "draft_assist"] as const;
const CLASSES = ["general", "marketing", "support", "financial", "legal", "health"] as const;
const RTL_LANGS = new Set(["ar"]);
const POLL_MS = 800;
const POLL_LIMIT = 150; // ~2 minutes
const POLL_RETRIES = 3; // transient poll failures, backoff 1 s, 2 s, 4 s
const HISTORY_MAX = 10;

interface Props {
  open: boolean;
  onClose: () => void;
  capabilities: Capabilities;
  /** Optional prefill, e.g. from Inbox or Content Studio. */
  initialText?: string;
}

/** A finished translation kept in this tab's memory only (spec §11: no durable copy of text). */
interface SessionEntry { id: string; source: string; target: string; text: string; result: string }

export function codePointLength(s: string) {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Network drops, 5xx and errors the server marks retryable. Never auth or validation errors. */
export function isTransientError(e: unknown) {
  if (!(e instanceof I18nFxError) || e.code === "AUTH_EXPIRED") return false;
  return e.status === 0 || e.status >= 500 || e.body.retryable === true;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const onAbort = () => { clearTimeout(id); resolve(); };
    const id = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

export default function TranslatorPanel({ open, onClose, capabilities, initialText = "" }: Props) {
  const t = useTranslations("translator");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const tw = useTranslations("warnings");
  const td = useTranslations("drafts");

  const maxChars = capabilities.translation?.limits.max_code_points ?? 10000;
  // Only offer targets the server says have a usable pair.
  const pairs = capabilities.translation?.pairs ?? [];
  const targets = Array.from(new Set(pairs.filter((p) => p.enabled).map((p) => p.target)));
  const pairEnabled = (s: string, tg: string) => pairs.some((p) => p.enabled && p.source === s && p.target === tg);

  const [text, setText] = useState(initialText);
  const [source, setSource] = useState<string>("auto");
  const [target, setTarget] = useState<string>(targets[0] ?? "");
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>("personal_reading");
  const [cls, setCls] = useState<(typeof CLASSES)[number]>("general");
  const [job, setJob] = useState<TranslationJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<"idle" | "saving" | "saved">("idle");
  const [quota, setQuota] = useState<TranslationQuota | null>(null);
  const [history, setHistory] = useState<SessionEntry[]>([]);
  const abort = useRef<AbortController | null>(null);
  const jobId = useRef<string | null>(null);

  const langName = (code: string | null | undefined) =>
    code && t.has(`lang_${code}` as "lang_en") ? t(`lang_${code}` as "lang_en") : (code ?? "");

  const refreshQuota = useCallback(() => {
    // Quota is informational: if it cannot be read, it is simply not shown.
    i18nFxApi.translationQuota().then((r) => setQuota(r.data)).catch(() => setQuota(null));
  }, []);

  useEffect(() => { if (open && initialText) setText(initialText); }, [open, initialText]);
  useEffect(() => { if (open) refreshQuota(); }, [open, refreshQuota]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { if (!target && targets[0]) setTarget(targets[0]); }, [target, targets]);

  const count = codePointLength(text);
  const tooLong = count > maxChars;
  const canSubmit = !busy && text.trim().length > 0 && !tooLong && !!target;

  // The language the last result was translated from (chosen, or detected).
  const detected = job?.detection?.language ?? null;
  const knownSource = source !== "auto" ? source : detected;
  const canSwap = !busy && !!knownSource && knownSource !== target && pairEnabled(target, knownSource);

  async function pollWithRetry(id: string, signal: AbortSignal): Promise<TranslationJob> {
    for (let attempt = 0; ; attempt++) {
      try {
        const j = (await i18nFxApi.getTranslation(id, signal)).data;
        setRetrying(false);
        return j;
      } catch (e) {
        if (!isTransientError(e) || attempt >= POLL_RETRIES || signal.aborted) throw e;
        setRetrying(true);
        await sleep(1000 * 2 ** attempt, signal);
      }
    }
  }

  async function submit() {
    if (!canSubmit) return;
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true); setError(null); setJob(null); setCopied(false); setDraft("idle"); setRetrying(false);
    try {
      const created = await i18nFxApi.createTranslation(
        { source_text: text, source_locale: source, target_locale: target, purpose, content_class: cls },
        newIdempotencyKey(),
      );
      let j = created.data;
      jobId.current = j.job_id;
      for (let i = 0; j.status === "PROCESSING" && i < POLL_LIMIT; i++) {
        await sleep(POLL_MS, ac.signal);
        if (ac.signal.aborted) return;
        j = await pollWithRetry(j.job_id, ac.signal);
      }
      // POST never carries the text: a repeat request within the result TTL returns the earlier
      // job already COMPLETED (200), so the result has to be read with GET like a polled job.
      if (j.status === "COMPLETED" && j.result == null && !ac.signal.aborted) j = await pollWithRetry(j.job_id, ac.signal);
      if (ac.signal.aborted) return;
      setJob(j);
      if (j.status === "COMPLETED" && j.result != null) {
        const entry: SessionEntry = { id: j.job_id, source: j.detection?.language ?? j.source_locale, target: j.target_locale, text, result: j.result };
        setHistory((h) => [entry, ...h.filter((x) => x.id !== entry.id)].slice(0, HISTORY_MAX));
      } else if (j.status === "PROCESSING") {
        setError("provider_unavailable");
      } else {
        setError(j.error?.code ? errorKey(new I18nFxError(0, { code: j.error.code, message_key: "", message: j.error.message })) : "generic");
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(errorKey(e));
    } finally {
      if (abort.current === ac) { setBusy(false); setRetrying(false); }
      refreshQuota();
    }
  }

  async function stop() {
    abort.current?.abort();
    setBusy(false); setRetrying(false);
    const id = jobId.current;
    jobId.current = null;
    if (id) await i18nFxApi.cancelTranslation(id).catch(() => {});
  }

  function clear() {
    setText(""); setJob(null); setError(null); setCopied(false); setDraft("idle");
  }

  function swap() {
    if (!canSwap || !knownSource) return;
    // Translate back: the previous output becomes the new input.
    if (job?.status === "COMPLETED" && job.result) setText(job.result);
    setSource(target);
    setTarget(knownSource);
    setJob(null); setError(null); setCopied(false); setDraft("idle");
  }

  function restore(e: SessionEntry) {
    setText(e.text);
    setSource(e.source);
    if (targets.includes(e.target)) setTarget(e.target);
    setJob(null); setError(null); setDraft("idle");
  }

  async function copy() {
    if (!job?.result) return;
    try { await navigator.clipboard.writeText(job.result); setCopied(true); } catch { /* clipboard blocked */ }
  }

  async function saveDraft() {
    if (!job || job.status !== "COMPLETED" || draft !== "idle") return;
    setDraft("saving"); setError(null);
    try { await i18nFxApi.createVariant(job.job_id, newIdempotencyKey()); setDraft("saved"); }
    catch (e) { setDraft("idle"); setError(errorKey(e)); }
  }

  const label = "block text-xs font-semibold text-[var(--foreground-muted)] mb-1";
  const select =
    "w-full rounded-lg bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]";
  const smallBtn =
    "inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]";
  const resultDir = job && RTL_LANGS.has(job.target_locale) ? "rtl" : "ltr";
  const used = quota ? quota.committed + quota.reserved : 0;
  const quotaLow = !!quota && quota.limit > 0 && used / quota.limit >= 0.9;

  return (
    <Drawer open={open} onClose={onClose} title={t("title")} description={t("description")} size="lg">
      <form
        className="zv-i18nfx flex flex-col gap-4"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
        aria-busy={busy}
      >
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-end gap-2">
          <label>
            <span className={label}>{t("sourceLabel")}</span>
            <select className={select} value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCE_LANGS.map((l) => <option key={l} value={l}>{t(`lang_${l}`)}</option>)}
            </select>
          </label>
          <button
            type="button"
            onClick={swap}
            disabled={!canSwap}
            aria-label={t("swap")}
            title={canSwap ? t("swap") : t("swapUnavailable")}
            className="justify-self-center mb-1 p-2 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          >
            <ArrowLeftRight className="w-4 h-4" aria-hidden />
          </button>
          <label>
            <span className={label}>{t("targetLabel")}</span>
            <select className={select} value={target} onChange={(e) => setTarget(e.target.value)} disabled={!targets.length}>
              {targets.map((l) => <option key={l} value={l}>{t(`lang_${l}` as "lang_en")}</option>)}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label>
            <span className={label}>{t("purposeLabel")}</span>
            <select className={select} value={purpose} onChange={(e) => setPurpose(e.target.value as typeof purpose)}>
              {PURPOSES.map((p) => <option key={p} value={p}>{t(`purpose_${p}`)}</option>)}
            </select>
          </label>
          <label>
            <span className={label}>{t("contentClassLabel")}</span>
            <select className={select} value={cls} onChange={(e) => setCls(e.target.value as typeof cls)}>
              {CLASSES.map((c) => <option key={c} value={c}>{t(`class_${c}`)}</option>)}
            </select>
          </label>
        </div>

        <label>
          <span className={label}>{t("inputLabel")}</span>
          <textarea
            className={`${select} min-h-36 resize-y`}
            value={text}
            dir="auto"
            placeholder={t("inputPlaceholder")}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={tooLong}
            aria-describedby="translator-count"
          />
          <span id="translator-count" className={`block mt-1 text-xs ${tooLong ? "text-[var(--danger,#ef4444)]" : "text-[var(--foreground-muted)]"}`}>
            {t("charCount", { count, max: maxChars })}
          </span>
        </label>

        {quota && (
          <p className={`text-xs ${quotaLow ? "text-amber-700 dark:text-amber-400 font-semibold" : "text-[var(--foreground-muted)]"}`}>
            {t("quota", { used, limit: quota.limit })}
          </p>
        )}

        {!targets.length && (
          <p className="text-sm text-[var(--foreground-muted)]">{te("unsupported_language_pair")}</p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={!canSubmit}
            className="flex-1 min-w-32 rounded-lg bg-[var(--accent)] text-[var(--accent-foreground)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
          >
            {busy ? t("translating") : t("translate")}
          </button>
          {busy ? (
            <button type="button" onClick={() => void stop()} className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm">
              {t("cancel")}
            </button>
          ) : (
            <button type="button" onClick={clear} disabled={!text && !job && !error} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-4 py-2 text-sm disabled:opacity-50">
              <Eraser className="w-4 h-4" aria-hidden /> {t("clear")}
            </button>
          )}
        </div>

        {retrying && <p role="status" className="text-xs text-[var(--foreground-muted)]">{t("retrying")}</p>}

        {error && (
          <div role="alert" className="flex gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" aria-hidden />
            <span>{te(error as "generic")}</span>
          </div>
        )}

        {job?.status === "COMPLETED" && job.result != null && (
          <section aria-live="polite" aria-label={t("resultLabel")} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground-muted)]">
                <Bot className="w-3.5 h-3.5" aria-hidden /> {t("resultLabel")}
                {!job.pair_validated && (
                  <span className="ms-1 rounded border border-amber-600/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-400">
                    {tc("previewNotVerified")}
                  </span>
                )}
              </span>
              <button type="button" onClick={() => void copy()} className="flex items-center gap-1 text-xs text-[var(--accent)]">
                {copied ? <Check className="w-3.5 h-3.5" aria-hidden /> : <Copy className="w-3.5 h-3.5" aria-hidden />}
                {copied ? tc("copied") : tc("copy")}
              </button>
            </div>
            {source === "auto" && detected && (
              <p className="mb-2 text-xs text-[var(--foreground-muted)]">
                {t("detected", { language: langName(detected) })}{" "}
                <button type="button" className="underline text-[var(--accent)]" onClick={() => setSource(detected)}>
                  {t("useDetected")}
                </button>
              </p>
            )}
            <p dir={resultDir} lang={job.target_locale} className="whitespace-pre-wrap text-sm text-[var(--foreground)]">
              {job.result}
            </p>
            <p className="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-400">{t("machineLabel")}</p>
            {job.model_id && <p className="text-xs text-[var(--foreground-muted)]">{t("modelUsed", { model: job.model_id })}</p>}
            {job.warnings.length > 0 && (
              <ul className="mt-2 list-disc ps-5 text-xs text-[var(--foreground-muted)]">
                {job.warnings.map((w) => (
                  <li key={w}>{tw.has(w as "RATE_DELAYED") ? tw(w as "RATE_DELAYED") : tw("other", { code: w })}</li>
                ))}
              </ul>
            )}
            {draft === "saved" ? (
              <p role="status" className="mt-2 text-xs font-semibold text-[var(--foreground)]">{td("savedAsDraft")}</p>
            ) : (
              <>
                <p className="mt-2 text-xs text-[var(--foreground-muted)]">{t("notStored")}</p>
                <button type="button" disabled={draft === "saving"} onClick={() => void saveDraft()} className={`mt-2 ${smallBtn}`}>
                  {td("saveAsDraft")}
                </button>
              </>
            )}
          </section>
        )}

        {history.length > 0 && (
          <details className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
            <summary className="cursor-pointer flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground-muted)]">
              <History className="w-3.5 h-3.5" aria-hidden /> {t("historyTitle", { count: history.length })}
            </summary>
            <p className="mt-2 text-xs text-[var(--foreground-muted)]">{t("historyNote")}</p>
            <ul className="mt-2 flex flex-col gap-2">
              {history.map((h) => (
                <li key={h.id} className="flex items-start justify-between gap-2 border-t border-[var(--border)] pt-2">
                  <span className="min-w-0">
                    <span className="block text-xs text-[var(--foreground-muted)]">{langName(h.source)} → {langName(h.target)}</span>
                    <span className="block truncate" dir="auto" title={h.text}>{h.text}</span>
                    <span className="block truncate text-[var(--foreground-muted)]" dir={RTL_LANGS.has(h.target) ? "rtl" : "ltr"} lang={h.target} title={h.result}>{h.result}</span>
                  </span>
                  <button type="button" onClick={() => restore(h)} className={smallBtn} aria-label={t("historyRestoreLabel", { text: h.text.slice(0, 40) })}>
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden /> {t("historyRestore")}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setHistory([])} className={`mt-2 ${smallBtn}`}>{t("historyClear")}</button>
          </details>
        )}
      </form>
    </Drawer>
  );
}
