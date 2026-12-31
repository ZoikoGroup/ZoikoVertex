"use client";

import { Terminal, Key, Webhook, Activity } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

export default function DeveloperConsolePage() {
  const router = useRouter();
  const t = useTranslations("integDeveloper");

  const devOptions = [
    { name: t("apiManagement"), desc: t("apiManagementDesc"), icon: Key, status: t("statusActive"), href: "/integrations/api" },
    { name: t("webhookEndpoints"), desc: t("webhookEndpointsDesc"), icon: Webhook, status: t("statusConfigure"), href: "/integrations/api?tab=webhooks" },
    { name: t("systemDiagnostics"), desc: t("systemDiagnosticsDesc"), icon: Activity, status: t("statusOnline"), href: "/integrations/health" },
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex items-center gap-4 mb-8 border-b border-[#222] pb-6">
        <div className="w-12 h-12 rounded-xl bg-info-text/10 flex items-center justify-center">
          <Terminal className="w-6 h-6 text-info-text" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="text-[#888] text-sm mt-1">{t("subtitle")}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {devOptions.map((opt) => {
          const Icon = opt.icon;
          return (
            <div
              key={opt.name}
              onClick={() => opt.href && router.push(opt.href)}
              className={`p-5 rounded-2xl bg-[#111] border border-[#222] transition-all group ${opt.href ? "hover:border-info-border/30 cursor-pointer" : "opacity-60"}`}
            >
              <div className="flex items-center justify-between mb-4">
                <div className="p-2 rounded-lg bg-[#1a1a1a] group-hover:bg-info-text/10 transition-colors">
                  <Icon className="w-5 h-5 text-[#888] group-hover:text-info-text" />
                </div>
                <span className="text-[10px] font-bold text-success-text/80 bg-success-text/5 px-2 py-0.5 rounded-full uppercase tracking-wider">{opt.status}</span>
              </div>
              <h3 className="text-foreground font-semibold text-sm mb-2">{opt.name}</h3>
              <p className="text-[#666] text-xs leading-relaxed">{opt.desc}</p>
            </div>
          );
        })}
      </div>

      <div className="mt-12 p-6 rounded-2xl bg-info-text/5 border border-info-border/10 flex flex-col items-center text-center">
        <div className="w-10 h-10 rounded-full bg-info-text/10 flex items-center justify-center mb-4">
          <Activity className="w-5 h-5 text-info-text animate-pulse" />
        </div>
        <h4 className="text-foreground font-medium mb-2">{t("liveSystemHealth")}</h4>
        <p className="text-[#888] text-sm max-w-lg mb-4">{t("liveSystemHealthBody")}</p>
        <button className="text-xs font-bold text-info-text hover:text-white transition-colors uppercase tracking-widest">{t("viewStatusPage")}</button>
      </div>
    </div>
  );
}
