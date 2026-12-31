"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Activity, Loader2, RefreshCw, Clock,
  Zap, Database, Shield, Globe,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";

interface ServiceHealth {
  name: string;
  status: string;
  latency?: number;
  error?: string;
}

interface HealthData {
  status: string;
  message?: string;
  environment?: string;
  timestamp?: string;
}

interface IntegrationHealthData {
  services?: ServiceHealth[];
  timestamp?: string;
}

const STATUS_STYLES: Record<string, { label: string; labelKey: string; color: string; bg: string; dot: string }> = {
  success:  { label: "Operational", labelKey: "statusOperational", color: "text-success-text", bg: "bg-success-text/10 border-success-border/20", dot: "bg-success-text" },
  healthy:  { label: "Healthy",     labelKey: "statusHealthy", color: "text-success-text", bg: "bg-success-text/10 border-success-border/20", dot: "bg-success-text" },
  ok:       { label: "OK",          labelKey: "statusOk", color: "text-success-text", bg: "bg-success-text/10 border-success-border/20", dot: "bg-success-text" },
  degraded: { label: "Degraded",    labelKey: "statusDegraded", color: "text-warning-text",   bg: "bg-warning-text/10 border-warning-border/20",     dot: "bg-warning-text" },
  error:    { label: "Error",       labelKey: "statusError", color: "text-error-text",    bg: "bg-error-text/10 border-error-border/20",       dot: "bg-error-text" },
  unknown:  { label: "Unknown",     labelKey: "statusUnknown", color: "text-foreground-muted",    bg: "bg-zinc-400/10 border-zinc-400/20",       dot: "bg-zinc-500" },
};

function getStyle(status?: string) {
  return STATUS_STYLES[(status || "unknown").toLowerCase()] ?? STATUS_STYLES.unknown;
}

export default function SystemStatusPage() {
  const t = useTranslations("adminStatus");
  const [health, setHealth]           = useState<HealthData | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationHealthData | null>(null);
  const [loading, setLoading]         = useState(true);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [healthRes, intRes] = await Promise.allSettled([
        api.get("/api/v1/health"),
        api.get("/api/v1/integrations/health"),
      ]);
      setHealth(healthRes.status === "fulfilled" ? healthRes.value : { status: "error" });
      setIntegrations(intRes.status === "fulfilled" ? intRes.value : null);
      setLastChecked(new Date());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const overallStyle = getStyle(health?.status);

  const coreServices = [
    { name: t("svcApiServer"),    icon: Zap,      status: health?.status || "unknown", detail: health?.environment || "production" },
    { name: t("svcDatabase"),      icon: Database, status: health?.status === "success" ? "healthy" : "unknown", detail: "Supabase Postgres" },
    { name: t("svcAuthService"),  icon: Shield,   status: health?.status === "success" ? "healthy" : "unknown", detail: "Supabase Auth" },
    { name: t("svcStorage"),       icon: Globe,    status: health?.status === "success" ? "healthy" : "unknown", detail: "Supabase Storage" },
  ];

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-black text-foreground tracking-tight flex items-center gap-3">
            <Activity className="w-8 h-8 text-info-text" />
            {t("title")}
          </h1>
          <p className="text-foreground-muted mt-1 text-sm">{t("subtitle")}</p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 bg-surface-hover hover:bg-surface-hover text-foreground-muted rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          {t("refresh")}
        </button>
      </div>

      {/* Overall banner */}
      {health && (
        <div className={`flex items-center gap-3 p-4 rounded-2xl border ${overallStyle.bg}`}>
          <span className={`w-3 h-3 rounded-full shrink-0 ${overallStyle.dot} animate-pulse`} />
          <div className="flex-1">
            <p className={`font-bold ${overallStyle.color}`}>
              {health.status === "success" ? t("allOperational") : t("issuesDetected")}
            </p>
            {health.message && <p className="text-xs text-foreground-muted mt-0.5">{health.message}</p>}
          </div>
          {lastChecked && (
            <span className="flex items-center gap-1 text-xs text-foreground-muted shrink-0">
              <Clock className="w-3 h-3" />
              {lastChecked.toLocaleTimeString()}
            </span>
          )}
        </div>
      )}

      {/* Core Services */}
      <div className="bg-card border border-border rounded-3xl overflow-hidden">
        <div className="px-6 py-5 border-b border-border">
          <h2 className="font-bold text-foreground">{t("coreServices")}</h2>
        </div>
        <div className="divide-y divide-border">
          {loading ? (
            <div className="px-6 py-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-info-text" />
            </div>
          ) : coreServices.map(({ name, icon: Icon, status, detail }) => {
            const s = getStyle(status);
            return (
              <div key={name} className="px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Icon className="w-5 h-5 text-foreground-muted shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-foreground">{name}</p>
                    <p className="text-xs text-foreground-muted">{detail}</p>
                  </div>
                </div>
                <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${s.bg} ${s.color}`}>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.dot}`} />
                  {t(s.labelKey)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Integration Health */}
      {integrations && (
        <div className="bg-card border border-border rounded-3xl overflow-hidden">
          <div className="px-6 py-5 border-b border-border">
            <h2 className="font-bold text-foreground">{t("integrationHealth")}</h2>
          </div>
          <div className="divide-y divide-border">
            {(!integrations.services || integrations.services.length === 0) ? (
              <p className="px-6 py-8 text-center text-foreground-muted text-sm">{t("noIntegrationData")}</p>
            ) : integrations.services.map((svc, i) => {
              const s = getStyle(svc.status);
              return (
                <div key={svc.name || i} className="px-6 py-4 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-foreground">{svc.name}</p>
                    {svc.error && <p className="text-xs text-error-text mt-0.5">{svc.error}</p>}
                  </div>
                  <div className="flex items-center gap-3">
                    {svc.latency !== undefined && (
                      <span className="text-xs text-foreground-muted">{svc.latency}ms</span>
                    )}
                    <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${s.bg} ${s.color}`}>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.dot}`} />
                      {t(s.labelKey)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Environment */}
      {health && (
        <div className="bg-card border border-border rounded-3xl overflow-hidden">
          <div className="px-6 py-5 border-b border-border">
            <h2 className="font-bold text-foreground">{t("environmentTitle")}</h2>
          </div>
          <div className="divide-y divide-border">
            {[
              { label: t("environment"),   value: health.environment || "production" },
              { label: t("lastChecked"),  value: lastChecked?.toLocaleString() || "—" },
              { label: t("apiTimestamp"), value: health.timestamp ? new Date(health.timestamp).toLocaleString() : "—" },
            ].map(({ label, value }) => (
              <div key={label} className="px-6 py-4 flex items-center justify-between">
                <span className="text-foreground-muted text-sm">{label}</span>
                <span className="text-foreground-muted text-sm font-mono">{value}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
