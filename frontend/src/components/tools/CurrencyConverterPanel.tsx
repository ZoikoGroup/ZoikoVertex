"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeftRight, AlertTriangle, Info, Copy, Check, RotateCcw, History, ShieldCheck } from "lucide-react";
import { Drawer } from "@/components/ui/primitives";
import {
  errorKey,
  i18nFxApi,
  newIdempotencyKey,
  type ConversionHistoryItem,
  type ConversionResult,
  type CurrencyInfo,
  type RateStatus,
} from "@/lib/i18nfx/client";
import { checkAmountInput, currencyDisplayName, formatMoney, formatRate } from "@/lib/i18nfx/money";

const PURPOSES = ["indicative", "billing_estimate"] as const;
const DEFAULT_AMOUNT = "100";

interface Props {
  open: boolean;
  onClose: () => void;
  initialFrom?: string;
  initialTo?: string;
}

/**
 * Case-insensitive match on ISO code, ISO English name or the name in the UI locale
 * (CLDR); the current selections always stay listed.
 */
export function filterCurrencies(list: CurrencyInfo[], query: string, keep: string[], locale = "en-US") {
  const q = query.trim().toLocaleLowerCase(locale);
  if (!q) return list;
  return list.filter((c) =>
    keep.includes(c.code) ||
    c.code.toLowerCase().includes(q) ||
    c.name.toLocaleLowerCase(locale).includes(q) ||
    currencyDisplayName(c.code, locale, c.name).toLocaleLowerCase(locale).includes(q));
}

export default function CurrencyConverterPanel({ open, onClose, initialFrom = "USD", initialTo = "EUR" }: Props) {
  const t = useTranslations("currency");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const tw = useTranslations("warnings");
  const locale = useLocale();

  const [currencies, setCurrencies] = useState<CurrencyInfo[]>([]);
  const [status, setStatus] = useState<RateStatus | null>(null);
  const [amount, setAmount] = useState(DEFAULT_AMOUNT);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [query, setQuery] = useState("");
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>("indicative");
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [history, setHistory] = useState<ConversionHistoryItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(() => {
    // History is a convenience: if it cannot be read it is simply not shown.
    i18nFxApi.conversionHistory(10).then((r) => setHistory(r.data)).catch(() => setHistory(null));
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    Promise.all([i18nFxApi.currencies(), i18nFxApi.rateStatus()])
      .then(([c, s]) => { if (alive) { setCurrencies(c.data.currencies); setStatus(s.data); } })
      .catch((e) => { if (alive) setError(errorKey(e)); });
    loadHistory();
    return () => { alive = false; };
  }, [open, loadHistory]);

  const check = useMemo(() => checkAmountInput(amount), [amount]);
  const byCode = useMemo(() => new Map(currencies.map((c) => [c.code, c])), [currencies]);
  const visible = useMemo(() => filterCurrencies(currencies, query, [from, to], locale), [currencies, query, from, to, locale]);
  // Announced count: real matches only, not the selections kept in the list.
  const matches = useMemo(() => filterCurrencies(currencies, query, [], locale).length, [currencies, query, locale]);
  const canSubmit = !busy && check.ok && byCode.has(from) && byCode.has(to);
  const officialCount = status?.official_rates?.status === "LOADED" ? status.official_rates.entries.length : 0;

  async function submit() {
    if (!canSubmit || !check.ok) return;
    setBusy(true); setError(null); setResult(null); setCopied(false);
    try {
      const r = await i18nFxApi.convert({ amount: check.value, from, to, purpose }, newIdempotencyKey());
      setResult(r.data);
      loadHistory();
    } catch (e) {
      setError(errorKey(e));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setAmount(DEFAULT_AMOUNT); setFrom(initialFrom); setTo(initialTo); setQuery("");
    setPurpose("indicative"); setResult(null); setError(null); setCopied(false);
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(formatMoney(result.result, result.to, result.result_exponent, locale));
      setCopied(true);
    } catch { /* clipboard blocked */ }
  }

  const label = "block text-xs font-semibold text-[var(--foreground-muted)] mb-1";
  const field =
    "w-full rounded-lg bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]";
  const currencyOptions = visible.map((c) => (
    <option key={c.code} value={c.code}>{c.code} — {currencyDisplayName(c.code, locale, c.name)}</option>
  ));
  const official = result?.officialRate;

  return (
    <Drawer open={open} onClose={onClose} title={t("title")} description={t("description")} size="md">
      <form className="zv-i18nfx flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }} aria-busy={busy}>
        <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--foreground-muted)]">
          <Info className="w-3.5 h-3.5 shrink-0" aria-hidden />
          <span>
            <strong className="font-semibold">{t("notLive")}</strong>
            {status?.available && status.effective_date && <> · {t("asOf", { date: status.effective_date })}</>}
            {status && !status.available && <> · {t("noRates")}</>}
            {officialCount > 0 && <> · {t("officialConfigured", { count: officialCount })}</>}
          </span>
        </div>

        <label>
          <span className={label}>{t("amountLabel")}</span>
          <input
            className={field}
            inputMode="decimal"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={!check.ok && amount !== ""}
            aria-describedby={!check.ok && check.reason !== "EMPTY" ? "fx-amount-help" : undefined}
          />
          {!check.ok && check.reason !== "EMPTY" && (
            <span id="fx-amount-help" className="block mt-1 text-xs text-[var(--danger,#ef4444)]">{t("invalidAmount")}</span>
          )}
        </label>

        <label>
          <span className={label}>{t("searchLabel")}</span>
          <input
            type="search"
            className={field}
            value={query}
            placeholder={t("searchPlaceholder")}
            onChange={(e) => setQuery(e.target.value)}
            aria-describedby="fx-search-count"
          />
          <span id="fx-search-count" className="block mt-1 text-xs text-[var(--foreground-muted)]" aria-live="polite">
            {query.trim() ? t("searchCount", { count: matches }) : ""}
          </span>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-end gap-2">
          <label>
            <span className={label}>{t("fromLabel")}</span>
            <select className={field} value={from} onChange={(e) => setFrom(e.target.value)}>{currencyOptions}</select>
          </label>
          <button
            type="button"
            aria-label={t("swap")}
            onClick={() => { setFrom(to); setTo(from); setResult(null); }}
            className="justify-self-center mb-1 p-2 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          >
            <ArrowLeftRight className="w-4 h-4" aria-hidden />
          </button>
          <label>
            <span className={label}>{t("toLabel")}</span>
            <select className={field} value={to} onChange={(e) => setTo(e.target.value)}>{currencyOptions}</select>
          </label>
        </div>

        <label>
          <span className={label}>{t("purposeLabel")}</span>
          <select className={field} value={purpose} onChange={(e) => setPurpose(e.target.value as typeof purpose)}>
            {PURPOSES.map((p) => <option key={p} value={p}>{t(`purpose_${p}`)}</option>)}
          </select>
        </label>

        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={!canSubmit} className="flex-1 min-w-32 rounded-lg bg-[var(--accent)] text-[var(--accent-foreground)] px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {busy ? t("converting") : t("convert")}
          </button>
          <button type="button" onClick={reset} disabled={busy} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-4 py-2 text-sm disabled:opacity-50">
            <RotateCcw className="w-4 h-4" aria-hidden /> {t("reset")}
          </button>
        </div>

        {error && (
          <div role="alert" className="flex gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" aria-hidden />
            <span>{te(error as "generic")}</span>
          </div>
        )}

        {result && (
          <section aria-live="polite" aria-label={t("resultLabel")} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--foreground-muted)]">{t("resultLabel")}</span>
              <button type="button" onClick={() => void copy()} className="flex items-center gap-1 text-xs text-[var(--accent)]">
                {copied ? <Check className="w-3.5 h-3.5" aria-hidden /> : <Copy className="w-3.5 h-3.5" aria-hidden />}
                {copied ? tc("copied") : tc("copy")}
              </button>
            </div>
            <p className="text-2xl font-bold text-[var(--foreground)] break-all" dir="ltr">
              {formatMoney(result.result, result.to, result.result_exponent, locale)}
            </p>
            <p className="text-xs text-[var(--foreground-muted)]">
              {t("rateLine", { from: result.from, to: result.to, rate: formatRate(result.rate, locale) })} · {t(`method_${result.method}`)}
            </p>
            {official ? (
              <p className="flex items-start gap-1 text-xs text-[var(--foreground)]">
                <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />
                <span>{t("officialSource", { id: official.id, source: official.source, reference: official.reference, from: official.effective_from, to: official.expires_at })}</span>
              </p>
            ) : (
              <>
                {result.asOf && (
                  <p className="text-xs text-[var(--foreground-muted)]">
                    {t("asOf", { date: result.asOf })} · {t(`freshness_${result.freshness}`)}
                  </p>
                )}
                {result.provider && (
                  <p className="text-xs text-[var(--foreground-muted)]">{t("source", { provider: result.provider, dataset: result.dataset ?? "" })}</p>
                )}
              </>
            )}
            {result.warnings.length > 0 && (
              <ul className="mt-1 list-disc ps-5 text-xs text-[var(--foreground-muted)]">
                {result.warnings.map((w) => (
                  <li key={w}>{tw.has(w as "RATE_DELAYED") ? tw(w as "RATE_DELAYED") : tw("other", { code: w })}</li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-400">{t("indicativeOnly")}</p>
          </section>
        )}

        {history && history.length > 0 && (
          <details className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
            <summary className="cursor-pointer flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground-muted)]">
              <History className="w-3.5 h-3.5" aria-hidden /> {t("historyTitle", { count: history.length })}
            </summary>
            <ul className="mt-2 flex flex-col gap-1.5">
              {history.map((h) => (
                <li key={h.conversion_id} className="flex flex-wrap items-baseline justify-between gap-x-2 border-t border-[var(--border)] pt-1.5">
                  <span dir="ltr">
                    {h.amount} {h.from} → {formatMoney(h.result, h.to, h.result_exponent, locale)}
                  </span>
                  <span className="text-xs text-[var(--foreground-muted)]">
                    {t(`method_${h.method}`)} · {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(h.created_at))}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </form>
    </Drawer>
  );
}
