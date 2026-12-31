"use client";

import { useState } from "react";
import { 
  Scale, 
  Plus, 
  Shield, 
  AlertOctagon, 
  CheckCircle, 
  FileText, 
  Zap, 
  Users,
  ChevronRight,
  Info,
  Lock,
  Globe
} from "lucide-react";
import { useTranslations } from "next-intl";

const POLICY_TIERS = [
  {
    id: "tier-1",
    name: "Standard Corporate",
    description: "Default guardrails for all agents. Enforces brand voice and basic data privacy.",
    agents: 14,
    violations: 2,
    status: "ACTIVE",
    rules: ["Brand Voice v1.2", "GDPR Basic", "No Profanity"]
  },
  {
    id: "tier-2",
    name: "High Sensitivity",
    description: "Strict enforcement for agents handling financial, health, or PII data.",
    agents: 3,
    violations: 0,
    status: "STRICT",
    rules: ["PII Redaction", "Human-in-loop required", "Audit Level 3"]
  },
  {
    id: "tier-3",
    name: "Experimental",
    description: "Minimal restrictions for sandbox testing. Cannot be promoted past L2 autonomy.",
    agents: 5,
    violations: 12,
    status: "MONITORING",
    rules: ["L2 Cap", "Sandbox only", "Weekly Review"]
  }
];

export default function PolicyPage() {
  const t = useTranslations("govPolicy");
  return (
    <div className="p-8 max-w-7xl mx-auto space-y-8 animate-in fade-in duration-700">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)] flex items-center gap-3">
            <Scale className="w-8 h-8 text-info-text" />
            {t("title")}
          </h1>
          <p className="text-[var(--foreground-muted)] mt-1">
            {t("subtitle")}
          </p>
        </div>
        <button className="flex items-center gap-2 bg-info-text hover:bg-info-text text-foreground px-5 py-2.5 rounded-xl font-semibold transition-all shadow-lg shadow-info-bg active:scale-95 group">
          <Plus className="w-5 h-5 group-hover:rotate-90 transition-transform duration-300" />
          {t("createTier")}
        </button>
      </div>

      {/* Alert Banner */}
      <div className="bg-warning-bg border border-warning-border rounded-3xl p-6 flex items-start gap-4">
        <div className="w-12 h-12 bg-warning-bg rounded-2xl flex items-center justify-center text-warning-text shrink-0">
          <AlertOctagon className="w-6 h-6" />
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-bold text-warning-text">{t("pendingReview")}</h3>
          <p className="text-xs text-warning-text/70 mt-1">{t("pendingReviewBody")}</p>
        </div>
        <button className="px-4 py-2 bg-warning-text text-foreground rounded-xl text-xs font-bold hover:bg-warning-text transition-all self-center">
          {t("reviewRisk")}
        </button>
      </div>

      {/* Policy Tiers Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {POLICY_TIERS.map((tier) => (
          <div key={tier.id} className="bg-[var(--card)] border border-[var(--card-border)] rounded-3xl p-8 flex flex-col space-y-6 group hover:border-info-border transition-all">
            <div className="flex items-start justify-between">
              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                tier.status === 'STRICT' ? 'bg-error-bg text-error-text' : 'bg-info-bg text-info-text'
              }`}>
                <Shield className="w-6 h-6" />
              </div>
              <span className={`text-[10px] font-black px-2 py-0.5 rounded border uppercase ${
                tier.status === 'STRICT' ? 'bg-error-bg text-error-text border-error-border' : 
                tier.status === 'ACTIVE' ? 'bg-success-bg text-success-text border-success-border' : 
                'bg-warning-bg text-warning-text border-warning-border'
              }`}>
                {t(`status.${tier.status}`)}
              </span>
            </div>

            <div>
              <h3 className="text-xl font-bold group-hover:text-info-text transition-colors">{t(`tiers.${tier.id}.name`)}</h3>
              <p className="text-xs text-[var(--foreground-muted)] mt-2 leading-relaxed">{t(`tiers.${tier.id}.description`)}</p>
            </div>

            <div className="flex items-center gap-6 pt-2 border-t border-[var(--card-border)] border-dashed">
              <div className="flex flex-col">
                <span className="text-sm font-black">{tier.agents}</span>
                <span className="text-[10px] font-bold text-[var(--foreground-muted)] uppercase tracking-tight">{t("agents")}</span>
              </div>
              <div className="flex flex-col text-error-text">
                <span className="text-sm font-black">{tier.violations}</span>
                <span className="text-[10px] font-bold uppercase tracking-tight">{t("violations")}</span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-[10px] font-black text-[var(--foreground-muted)] uppercase tracking-widest">{t("activeRules")}</span>
              <div className="flex flex-wrap gap-2">
                {tier.rules.map((rule, i) => (
                  <span key={i} className="px-2 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[10px] font-bold text-[var(--foreground-muted)]">
                    {t(`tiers.${tier.id}.rules.${i}`)}
                  </span>
                ))}
              </div>
            </div>

            <button className="w-full py-3 bg-[var(--surface)] hover:bg-info-text hover:text-white rounded-2xl text-xs font-bold transition-all flex items-center justify-center gap-2 group-hover:bg-info-bg group-hover:text-info-text group-hover:border group-hover:border-info-border">
              {t("configureTier")}
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      {/* Global Governance Stats */}
      <div className="bg-[var(--card)] border border-[var(--card-border)] rounded-3xl p-8 space-y-6">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)] flex items-center gap-2">
            <Zap className="w-4 h-4" />
            {t("inheritanceTree")}
          </h3>
          <div className="flex items-center gap-2 text-[10px] font-bold text-success-text">
            <CheckCircle className="w-3 h-3" />
            {t("systemCompliance")}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
          <div className="space-y-6">
            <div className="p-6 bg-info-bg border border-info-border rounded-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-info-text rounded-lg text-foreground">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">{t("immutabilityLock")}</h4>
                  <p className="text-[10px] text-[var(--foreground-muted)]">{t("immutabilityLockDesc")}</p>
                </div>
              </div>
              <div className="w-full h-2 bg-info-bg rounded-full overflow-hidden">
                <div className="h-full bg-info-text w-[100%]" />
              </div>
            </div>

            <div className="p-6 bg-success-bg border border-success-border rounded-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-success-text rounded-lg text-foreground">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">{t("regionalAdaptation")}</h4>
                  <p className="text-[10px] text-[var(--foreground-muted)]">{t("regionalAdaptationDesc")}</p>
                </div>
              </div>
              <div className="w-full h-2 bg-success-bg rounded-full overflow-hidden">
                <div className="h-full bg-success-text w-[82%]" />
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-center space-y-4 p-8 bg-[var(--surface)]/30 rounded-3xl border border-[var(--card-border)] border-dashed text-center">
            <Info className="w-8 h-8 text-[var(--foreground-muted)] mx-auto opacity-20" />
            <div>
              <h4 className="font-bold text-sm">{t("visualizer")}</h4>
              <p className="text-xs text-[var(--foreground-muted)] mt-1">{t("visualizerDesc")}</p>
            </div>
            <div className="pt-2">
              <span className="px-3 py-1 bg-[var(--surface)] text-[9px] font-black uppercase tracking-widest rounded-lg border border-[var(--border)]">
                {t("comingPhase6")}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
