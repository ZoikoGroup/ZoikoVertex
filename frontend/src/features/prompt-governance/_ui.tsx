"use client";

import { Loader2, XCircle, CheckCircle2, ShieldOff } from "lucide-react";
import { useTranslations } from "next-intl";

const card = "rounded-2xl border border-[var(--border)] bg-[var(--card)]";
const muted = "text-[var(--foreground-muted)]";

export function Spinner({ label }: { label?: string }) {
  const t = useTranslations("govPrompt");
  return (
    <div className={`flex items-center gap-2 p-6 text-sm ${muted}`}>
      <Loader2 className="h-4 w-4 animate-spin" /> {label || t("loading")}
    </div>
  );
}

export function ErrorNote({ msg }: { msg: string }) {
  return (
    <div className="rounded-xl border border-error-border bg-error-bg p-3 text-sm text-error-text">
      {msg}
    </div>
  );
}

export function Empty({ msg }: { msg: string }) {
  return <div className={`p-6 text-sm ${muted}`}>{msg}</div>;
}

export function PermissionDenied() {
  const t = useTranslations("govPrompt");
  return (
    <div className="rounded-xl border border-warning-border bg-warning-bg p-4 text-sm text-warning-text">
      {t("permissionDenied")}
    </div>
  );
}

export function Field({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-[var(--surface)] p-3">
      <p className={`text-[10px] uppercase tracking-wide ${muted}`}>{k}</p>
      <p className="mt-0.5 break-all text-xs font-medium text-[var(--foreground)]">
        {v ?? "—"}
      </p>
    </div>
  );
}

export function PassFail({ ok }: { ok: boolean }) {
  return ok ? (
    <CheckCircle2 className="h-4 w-4 text-success-text shrink-0" />
  ) : (
    <XCircle className="h-4 w-4 text-error-text shrink-0" />
  );
}

export function CardSection({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={card}>
      {title && (
        <p className="border-b border-[var(--border)] px-3 py-2 text-xs font-semibold">
          {title}
        </p>
      )}
      <div className="p-3">{children}</div>
    </div>
  );
}

/**
 * ValidationDisabled — banner shown when ENABLE_REAL_MODEL_VALIDATION=false.
 *
 * Prompt Governance core (approval, deployment, commissioning, receipts,
 * shadows, audit) remains fully active even when real model validation is
 * off. This banner makes that distinction explicit: real adversarial + real
 * cross-model evaluation is NOT running, but Phase 1–5 governance is.
 */
export function ValidationDisabled({ scope }: { scope: "evaluation" | "adversarial" | "drift" }) {
  const t = useTranslations("govPrompt");
  const scopeLabel =
    scope === "adversarial"
      ? t("scopeAdversarial")
      : scope === "evaluation"
        ? t("scopeEvaluation")
        : t("scopeModelValidation");
  return (
    <div className="rounded-xl border border-info-border bg-info-bg p-3 text-sm text-info-text">
      <div className="flex items-center gap-2 font-semibold">
        <ShieldOff className="h-4 w-4" /> {t("validationDisabled")}
      </div>
      <p className={`mt-1 text-xs ${muted}`}>
        {t("validationNotRunning", { scope: scopeLabel })}
      </p>
      <p className={`mt-1 text-[10px] ${muted}`}>
        {t.rich("validationEnableHint", { code: (chunks) => <code>{chunks}</code> })}
      </p>
    </div>
  );
}

export function isPermissionError(msg: string): boolean {
  const s = msg.toLowerCase();
  return (
    s.includes("403") ||
    s.includes("forbidden") ||
    s.includes("permission") ||
    s.includes("not allowed") ||
    s.includes("unauthor")
  );
}

export const _styles = { card, muted };
