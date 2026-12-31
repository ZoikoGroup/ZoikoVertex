"use client";

import { CreditCard, LogOut, PauseCircle, Trash2, ArrowUpRight, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useLocaleFormat } from "@/lib/i18nfx/displayPrefs";
import { supabase } from "@/lib/supabase";
import { api } from "@/lib/api";
import { useState } from "react";

interface Props {
  orgName?: string;
  type: "paused" | "banned" | "deleted" | "no_credits";
  planType?: string | null;
  premiumPaidUntil?: string | null;
  cycleResetDate?: string | null;
}

export default function SuspendedOverlay({ orgName, type, planType, cycleResetDate }: Props) {
  const router = useRouter();
  const t = useTranslations("shell");
  const lf = useLocaleFormat();
  const [downgrading, setDowngrading] = useState(false);
  const [downgradeError, setDowngradeError] = useState(false);

  const isPlanExpiry = type === "paused";

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.replace("/login");
  };

  const handleDowngradeToFree = async () => {
    setDowngrading(true);
    try {
      await api.post("/api/v1/user/downgrade-to-free", {});
      window.location.reload();
    } catch {
      setDowngradeError(true);
    } finally {
      setDowngrading(false);
    }
  };

  /* ── No Credits (AI suspended, billing cycle not yet reset) ──────────────── */
  if (type === "no_credits") {
    return (
      <div className="fixed inset-0 z-[9999] bg-zinc-950 flex items-center justify-center p-6">
        <div className="w-full max-w-[420px] space-y-8">
          <div className="text-center space-y-5">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-[var(--warning-bg)] border-[var(--warning-border)]">
              <CreditCard className="w-5 h-5 text-[var(--warning-text)]" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold text-white tracking-tight">
                {t("noCreditsTitle")}
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {t.rich("noCreditsMessage", {
                  orgName: orgName ?? "",
                  org: (chunks) => (orgName ? <span className="text-white font-medium">{chunks}</span> : null),
                })}
              </p>
              {cycleResetDate && (
                <p className="text-xs text-zinc-500 mt-1">
                  {t.rich("servicesResumeOn", {
                    date: lf.date(cycleResetDate, { month: "short", day: "numeric", year: "numeric" }, "en-US"),
                    when: (chunks) => <span className="text-zinc-300">{chunks}</span>,
                  })}
                </p>
              )}
            </div>
          </div>

          <div className="border-t border-zinc-800" />

          <div className="space-y-3">
            <Link
              href="/admin/billing"
              className="w-full h-11 flex items-center justify-center gap-2 bg-white text-black hover:bg-zinc-200 rounded-lg transition-colors text-sm font-medium"
            >
              {t("topUpCredits")}
              <ArrowUpRight className="w-4 h-4" />
            </Link>
            <button
              onClick={handleLogout}
              className="w-full h-11 flex items-center justify-center gap-2 border border-zinc-800 text-zinc-500 hover:text-zinc-300 hover:border-zinc-700 rounded-lg transition-colors text-sm font-medium"
            >
              <LogOut className="w-4 h-4" />
              {t("signOut")}
            </button>
          </div>
        </div>
      </div>
    );
  }
  /* ── Plan Expired ─────────────────────────────────────────────────────────── */
  if (isPlanExpiry) {
    return (
      <div className="fixed inset-0 z-[9999] bg-card flex items-center justify-center p-6">
        <div className="w-full max-w-[420px] space-y-8">

          {/* Icon + heading */}
          <div className="text-center space-y-5">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-surface-hover border border-border">
              <CreditCard className="w-5 h-5 text-foreground-muted" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold text-foreground tracking-tight">
                {t("planExpiredTitle")}
              </h2>
              <p className="text-sm text-foreground-muted leading-relaxed">
                {t.rich("planExpiredMessage", {
                  orgName: orgName ?? "",
                  planType: planType ?? t("planTypeFallbackPaid"),
                  org: (chunks) => (orgName ? <span className="text-foreground font-medium">{chunks}</span> : null),
                  plan: (chunks) => <span className="text-foreground font-medium">{chunks}</span>,
                })}
              </p>
            </div>
          </div>

          {/* Divider */}
          <div className="border-t border-border" />

          {/* Actions */}
          <div className="space-y-3">
            <Link
              href="/admin/billing"
              className="w-full h-11 flex items-center justify-center gap-2 bg-white text-black hover:bg-zinc-200 rounded-lg transition-colors text-sm font-medium"
            >
              {t("renewPlan")}
              <ArrowUpRight className="w-4 h-4" />
            </Link>

            <button
              onClick={handleDowngradeToFree}
              disabled={downgrading}
              className="w-full h-11 flex items-center justify-center gap-2 bg-card border border-border text-foreground-muted hover:text-white hover:border-border rounded-lg transition-colors text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {downgrading && <Loader2 className="w-4 h-4 animate-spin" />}
              {downgrading ? t("switchingPlan") : t("continueWithFreePlan")}
            </button>
            {downgradeError && (
              <p className="text-xs text-[var(--error-text)] mt-2">{t("downgradeFailed")}</p>
            )}

            <button
              onClick={handleLogout}
              className="w-full h-11 flex items-center justify-center gap-2 border border-border text-foreground-muted hover:text-foreground-muted hover:border-border rounded-lg transition-colors text-sm font-medium"
            >
              <LogOut className="w-4 h-4" />
              {t("signOut")}
            </button>
          </div>

        </div>
      </div>
    );
  }

  /* ── Org Banned / Deleted ─────────────────────────────────────────────────── */
  const isDeleted = type === "deleted";
  const isBanned  = type === "banned";

  return (
    <div className="fixed inset-0 z-[9999] bg-card flex items-center justify-center p-6">
      <div className="w-full max-w-[420px] space-y-8">

        <div className="text-center space-y-5">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-surface-hover border border-border">
            {isDeleted
              ? <Trash2 className="w-5 h-5 text-foreground-muted" />
              : <PauseCircle className="w-5 h-5 text-foreground-muted" />
            }
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold text-foreground tracking-tight">
              {isDeleted ? t("orgPermanentlyBannedTitle") : t("orgBannedTitle")}
            </h2>
            <p className="text-sm text-foreground-muted leading-relaxed">
              {t.rich(isDeleted ? "orgPermanentlyBannedMessage" : "orgBannedMessage", {
                orgName: orgName ?? "",
                org: (chunks) => (orgName ? <span className="text-foreground font-medium">{chunks}</span> : null),
              })}
            </p>
            {isBanned && (
              <p className="text-sm text-foreground-muted leading-relaxed pt-1">
                {t.rich("bannedContactSupport", {
                  support: (chunks) => (
                    <Link
                      href="/support"
                      className="text-foreground-muted hover:text-white underline underline-offset-2 transition-colors"
                    >
                      {chunks}
                    </Link>
                  ),
                  docs: (chunks) => (
                    <Link
                      href="/docs"
                      className="text-foreground-muted hover:text-white underline underline-offset-2 transition-colors"
                    >
                      {chunks}
                    </Link>
                  ),
                })}
              </p>
            )}
          </div>
        </div>

        <div className="border-t border-border" />

        <div className="space-y-3">
          <button
            onClick={handleLogout}
            className="w-full h-11 flex items-center justify-center gap-2 bg-white text-black hover:bg-zinc-200 rounded-lg transition-colors text-sm font-medium"
          >
            <LogOut className="w-4 h-4" />
            {t("signOut")}
          </button>
        </div>

        <p className="text-center text-[10px] font-semibold text-foreground-muted uppercase tracking-[0.18em]">
          {t("platformProtocolFooter")}
        </p>
      </div>
    </div>
  );
}
