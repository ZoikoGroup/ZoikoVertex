"use client";

import { Shield, Construction, Clock, Building2, Users, Activity, Database } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

const mockFeatures = [
  { icon: Building2, key: "clusterScaling", label: "Cluster Scaling", desc: "Auto-provision new enterprise clusters", eta: "Q3 2026" },
  { icon: Users, key: "roleInheritance", label: "Role Inheritance", desc: "Granular permission propagation across orgs", eta: "Q3 2026" },
  { icon: Activity, key: "healthDashboards", label: "Health Dashboards", desc: "Per-cluster telemetry and uptime monitoring", eta: "Q4 2026" },
  { icon: Database, key: "backupOrchestration", label: "Backup Orchestration", desc: "Centralized backup scheduling and restore", eta: "Q4 2026" },
];

export default function GovernanceNodeUpcoming() {
  const t = useTranslations("superAdminHome");
  return (
    <div className="p-8 max-w-7xl mx-auto space-y-10">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 bg-info-bg rounded-lg">
              <Shield className="w-5 h-5 text-info-text" />
            </div>
            <span className="text-xs font-black uppercase tracking-[0.3em] text-info-text">{t("governanceNode")}</span>
          </div>
          <h1 className="text-4xl font-black text-foreground tracking-tight flex items-center">
            <Construction className="w-10 h-10 mr-4 text-warning-text" />
            {t("title")}
          </h1>
          <p className="text-foreground-muted mt-2 text-lg">
            {t("subtitle")}&nbsp;
            <Link href="/superadmin/analytics" className="text-info-text underline underline-offset-2 hover:text-info-text transition-colors">{t("platformOverview")}</Link>.
          </p>
        </div>
        <div className="px-4 py-2 bg-surface-hover border border-border rounded-lg text-xs font-mono text-foreground-muted">
          {t("comingSoon")}
        </div>
      </div>

      {/* Mock feature cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {mockFeatures.map((feat, i) => (
          <div key={i} className="bg-surface/40 border border-border rounded-3xl p-6 flex items-start gap-5 opacity-60">
            <div className="p-3 bg-info-bg rounded-2xl shrink-0">
              <feat.icon className="w-6 h-6 text-info-text" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-foreground">{t(`${feat.key}Label`)}</h3>
                <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-warning-text">
                  <Clock className="w-3 h-3" />
                  {feat.eta}
                </span>
              </div>
              <p className="text-foreground-muted text-sm mt-1">{t(`${feat.key}Desc`)}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Redirect hint */}
      <div className="bg-info-bg border border-info-border p-8 rounded-3xl text-center">
        <Shield className="w-12 h-12 text-info-text mx-auto mb-4" />
        <h3 className="text-xl font-bold text-foreground mb-2">{t("controlsActiveTitle")}</h3>
        <p className="text-foreground-muted max-w-xl mx-auto">
          {t("controlsActiveBody")}&nbsp;
          <Link href="/superadmin/analytics" className="text-info-text font-bold underline underline-offset-2 hover:text-info-text transition-colors">
            {t("platformOverview")}
          </Link>.
        </p>
      </div>
    </div>
  );
}
