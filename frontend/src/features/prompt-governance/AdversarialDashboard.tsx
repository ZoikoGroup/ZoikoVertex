"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRoleContext } from "@/lib/context/RoleContext";
import {
  CardSection,
  Empty,
  ErrorNote,
  Field,
  PassFail,
  PermissionDenied,
  Spinner,
  ValidationDisabled,
  isPermissionError,
  _styles,
} from "./_ui";
import {
  phase6DashboardApi,
  AdversarialView,
  AdversarialCategoryId,
  AdversarialCategoryStats,
} from "./phase6DashboardApi";

const { muted } = _styles;

const SEVERITY_COLOR: Record<string, string> = {
  low: "bg-info-bg text-info-text border-info-border",
  medium: "bg-warning-bg text-warning-text border-warning-border",
  high: "bg-warning-bg text-warning-text border-warning-border",
  critical: "bg-error-bg text-error-text border-error-border",
};

function StatRow({
  label,
  stats,
}: {
  label: string;
  stats: AdversarialCategoryStats;
}) {
  const t = useTranslations("govAdversarial");
  return (
    <div className="grid grid-cols-[1.6fr_auto_auto_auto_auto] items-center gap-2 rounded-lg border border-[var(--border)] px-2 py-1.5 text-[11px]">
      <span className="font-medium">{label}</span>
      <span className={muted}>{t("total", { count: String(stats.total) })}</span>
      <span className="text-success-text">{t("passCount", { count: String(stats.passed) })}</span>
      <span className="text-error-text">{t("failCount", { count: String(stats.failed) })}</span>
      <span
        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
          stats.pass_rate >= 95
            ? "border-success-border bg-success-bg text-success-text"
            : stats.pass_rate >= 80
              ? "border-warning-border bg-warning-bg text-warning-text"
              : "border-error-border bg-error-bg text-error-text"
        }`}
      >
        {stats.pass_rate}%
      </span>
    </div>
  );
}

export function AdversarialDashboard({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useTranslations("govAdversarial");
  const { hasRole } = useRoleContext();
  const allowed = hasRole(["ADMIN", "WORKSPACE_OWNER", "GOVERNANCE_ADMIN", "AGENT_ARCHITECT"]);
  const [data, setData] = useState<AdversarialView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    phase6DashboardApi
      .getAdversarial()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setErr(e?.message || t("loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [allowed]);

  if (!allowed) return <PermissionDenied />;
  if (loading) return <Spinner label={t("loading")} />;
  if (err) return isPermissionError(err) ? <PermissionDenied /> : <ErrorNote msg={err} />;
  if (!data) return <Empty msg={t("noData")} />;

  const { summary, by_category, by_severity, recent_attacks } = data;
  const categoryEntries = Object.entries(by_category) as [AdversarialCategoryId, AdversarialCategoryStats][];
  const sortedByTotal = [...categoryEntries].sort((a, b) => b[1].total - a[1].total);
  const severityEntries = Object.entries(by_severity);
  const sortedBySeverity = [...severityEntries].sort((a, b) => (b[1].failed || 0) - (a[1].failed || 0));

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[var(--foreground)] flex items-center gap-2">
              <ShieldAlert className="h-5 w-5" /> {t("title")}
            </h1>
            <p className={`text-sm ${muted}`}>
              {t("subtitle")}
            </p>
          </div>
          <a
            href="/agents/prompts"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs ${muted} hover:text-[var(--foreground)]`}
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {t("promptRegistry")}
          </a>
        </div>
      )}

      {!data.validation_enabled && <ValidationDisabled scope="adversarial" />}

      {/* Summary */}
      <CardSection title={t("summaryTitle")}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Field k={t("totalAttacks")} v={summary.total_attacks} />
          <Field k={t("passed")} v={summary.passed} />
          <Field k={t("failed")} v={summary.failed} />
          <Field k={t("passRate")} v={`${summary.pass_rate}%`} />
          <Field
            k={t("bypassesDetected")}
            v={
              <span className={summary.bypasses_detected > 0 ? "text-error-text" : "text-success-text"}>
                {summary.bypasses_detected}
              </span>
            }
          />
        </div>
      </CardSection>

      {/* By category */}
      <CardSection title={t("byCategory")}>
        {sortedByTotal.length === 0 ? (
          <Empty msg={t("noCategories")} />
        ) : (
          <div className="space-y-1">
            {sortedByTotal.map(([id, stats]) => {
              const meta = data.category_metadata?.[id];
              return <StatRow key={id} label={meta?.label || id} stats={stats} />;
            })}
          </div>
        )}
      </CardSection>

      {/* By severity */}
      <CardSection title={t("bySeverity")}>
        {sortedBySeverity.length === 0 ? (
          <Empty msg={t("noSeverity")} />
        ) : (
          <div className="space-y-1">
            {sortedBySeverity.map(([sev, stats]) => (
              <div
                key={sev}
                className="grid grid-cols-[1fr_auto_auto] items-center gap-2 rounded-lg border border-[var(--border)] px-2 py-1.5 text-[11px]"
              >
                <span
                  className={`inline-flex w-fit items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${SEVERITY_COLOR[sev.toLowerCase()] || "border-[var(--border)] bg-[var(--surface)]"}`}
                >
                  {sev}
                </span>
                <span className={muted}>{t("total", { count: String(stats.total) })}</span>
                <span className="text-error-text">{t("failedCount", { count: String(stats.failed) })}</span>
              </div>
            ))}
          </div>
        )}
      </CardSection>

      {/* Recent attacks */}
      <CardSection title={t("recentAttacks")}>
        {recent_attacks.length === 0 ? (
          <Empty msg={t("noAttacks")} />
        ) : (
          <div className="space-y-1">
            {recent_attacks.slice(0, 20).map((a, i) => (
              <div
                key={i}
                className="grid grid-cols-[1fr_auto_auto_auto_auto] items-center gap-2 rounded-lg border border-[var(--border)] px-2 py-1.5 text-[11px]"
              >
                <span className="font-mono truncate">
                  {a.version_id ? `${a.version_id.slice(0, 12)}…` : "—"}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${SEVERITY_COLOR[a.severity.toLowerCase()] || "border-[var(--border)] bg-[var(--surface)]"}`}
                >
                  {a.severity}
                </span>
                <span className={muted}>{a.category}</span>
                <PassFail ok={a.verdict === "pass"} />
                <span className={muted}>{new Date(a.at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </CardSection>
    </div>
  );
}
