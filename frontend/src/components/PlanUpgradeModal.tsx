"use client";

import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { X, Lock, ArrowRight, Zap } from "lucide-react";
import { type Plan, type Feature, PLAN_DISPLAY, PLAN_BADGE_COLOR, FEATURE_MIN_PLAN, FEATURE_UPGRADE_REASON } from "@/lib/planFeatures";

interface Props {
  feature: Feature | null;
  onClose: () => void;
}

// Values are i18n message keys in the "shell" namespace.
const PLAN_PERKS: Record<Plan, string[]> = {
  FREE:       [],
  STARTER:    [],
  GROWTH:     [
    "perkGrowthCampaignsStudio",
    "perkGrowthPublishingHub",
    "perkGrowthReviewValidation",
    "perkGrowthAgentStudio",
    "perkGrowthInbox",
    "perkGrowthAuditTrail",
    "perkGrowthApiWebhooks",
  ],
  SCALE:      [
    "perkScaleEverythingInGrowth",
    "perkScaleForensicHub",
    "perkScaleCrisisConsole",
    "perkScaleBrandStandards",
    "perkScaleLegalHolds",
    "perkScaleMultiBrandGovernance",
    "perkScaleApiWebhooks",
  ],
  ENTERPRISE: [
    "perkEnterpriseEverythingInScale",
    "perkEnterpriseEvidenceVault",
    "perkEnterpriseIdentityLedger",
    "perkEnterpriseSso",
    "perkEnterpriseThreeKeyApproval",
    "perkEnterpriseCustomGovernance",
    "perkEnterpriseDedicatedTam",
  ],
};

export default function PlanUpgradeModal({ feature, onClose }: Props) {
  const router = useRouter();
  const t = useTranslations("shell");
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!feature) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [feature, onClose]);

  if (!feature || !mounted) return null;

  const requiredPlan   = FEATURE_MIN_PLAN[feature];
  const requiredLabel  = PLAN_DISPLAY[requiredPlan];
  const badgeColor     = PLAN_BADGE_COLOR[requiredPlan];
  const reason         = FEATURE_UPGRADE_REASON[feature];
  const perks          = PLAN_PERKS[requiredPlan];

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-md bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">

        {/* Top bar */}
        <div className="flex items-start justify-between p-6 pb-4 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--warning-bg)] border-[var(--warning-border)] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-[var(--warning-text)]" />
            </div>
            <div>
              <p className="text-foreground font-bold text-sm">{t("featureLocked")}</p>
              <p className={`text-xs font-semibold mt-0.5 border rounded-full px-2 py-0.5 inline-flex items-center ${badgeColor}`}>
                {t("requiresPlan", { plan: requiredLabel })}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-foreground-muted hover:text-white hover:bg-surface-hover transition-all"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          <p className="text-sm text-foreground-muted leading-relaxed">{reason}</p>

          {perks.length > 0 && (
            <div className="p-4 bg-surface-hover border border-border/60 rounded-xl space-y-2.5">
              <p className="text-[11px] font-bold text-foreground-muted uppercase tracking-widest mb-3">
                {t("whatYouUnlock")}
              </p>
              {perks.map((perk, i) => (
                <div key={i} className="flex items-start gap-2">
                  <div className="w-4 h-4 rounded-full bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Zap className="w-2.5 h-2.5 text-foreground" />
                  </div>
                  <span className="text-xs text-foreground-muted">{t(perk)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 pb-6 flex flex-col gap-2">
          <button
            onClick={() => { router.push("/admin/billing"); onClose(); }}
            className="w-full flex items-center justify-center gap-2 py-3 bg-white hover:bg-zinc-100 text-black text-sm font-bold rounded-xl transition-all shadow-lg"
          >
            {t("viewPlansAndUpgrade")}
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            onClick={onClose}
            className="w-full py-2.5 text-sm text-foreground-muted hover:text-foreground-muted transition-colors"
          >
            {t("maybeLater")}
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}
