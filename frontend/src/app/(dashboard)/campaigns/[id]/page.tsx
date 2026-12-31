"use client";

import { useState, useEffect, useCallback } from "react";
import type { ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Link from "next/link";
import Image from "next/image";
import {
  Loader2, AlertCircle, MoreHorizontal, Trash2,
  ExternalLink, RefreshCw, ChevronRight, TrendingUp, Users, DollarSign, CheckCircle2, Edit3,
} from "lucide-react";
import { api } from "@/lib/api";
import ConfirmActionModal from "@/components/ConfirmActionModal";
import Money from "@/components/i18n/Money";
import DisplayCurrencyNote from "@/components/i18n/DisplayCurrencyNote";
import { displayAmount, useDisplayPrefs, useLocaleFormat } from "@/lib/i18nfx/displayPrefs";

// Currency symbol for a campaign's money figures — Meta reports budget, spend, CPC and
// CPM in the ad account's currency, saved on the campaign as budget_currency.
const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$", EUR: "€", GBP: "£", INR: "₹", AUD: "A$", CAD: "C$", SGD: "S$", MYR: "RM", AED: "د.إ", JPY: "¥",
};
const cur = (code?: string | null) => { const c = (code || "USD").toUpperCase(); return CURRENCY_SYMBOLS[c] || `${c} `; };


// ── Types ──────────────────────────────────────────────────────

interface MetaVerifyCheck {
  field: string;
  intended: string | null;
  on_meta: string | null;
  match: boolean;
}

interface MetaVerifyResult {
  meta_ids: { campaign_id: string; adset_id: string; ad_id: string; creative_id: string };
  live_on_meta: {
    campaign: { id: string; name: string; objective: string; status: string; error: string | null };
    ad_set: { daily_budget: string | null; start_time: string | null; end_time: string | null; error: string | null } | null;
    creative: { headline: string | null; body_text: string | null; landing_url: string | null; thumbnail: string | null; error: string | null } | null;
    ad: { id: string; status: string; error: string | null } | null;
  };
  checks: MetaVerifyCheck[];
  summary: { total: number; passed: number; failed: number };
  error?: string;
}

interface Campaign {
  id: string; name: string; status: string; objective: string;
  campaign_type: string; platforms: string[];
  budget_total?: number | null; budget_daily?: number | null;
  budget_currency?: string; spend_recorded?: number;
  start_at?: string | null; end_at?: string | null;
  targeting?: Record<string, unknown>; creative?: Record<string, unknown>;
  wizard_step?: number; created_at: string; created_by?: string;
  selected_meta_account_id?: string | null;
  meta_account_name?: string | null;
  meta_ad_account_name?: string | null;
  meta_campaign_id?: string | null;
  meta_adset_id?: string | null;
  meta_ad_id?: string | null;
  meta_error?: string | null;
  tracking_pixel_id?: string | null;
  conversion_event?: string | null;
}

interface Boost {
  id: string; status: string; boost_type: string; platform: string;
  impressions: number; reach: number; clicks: number; spend_recorded: number;
  budget_daily?: number; budget_total?: number; budget_currency?: string;
  ad_image_url?: string; ad_headline?: string; ad_body?: string;
  created_at: string; meta_campaign_id?: string; meta_ad_id?: string | null;
}

interface InsightConversions {
  purchases: number; leads: number; add_to_cart: number;
  checkout: number; registrations: number; video_views: number; post_engagements: number;
  cost_per_purchase: number | null; cost_per_lead: number | null; cost_per_add_to_cart: number | null;
}

interface Insights {
  totals: { impressions: number; reach: number; clicks: number; spend: number };
  kpis:   {
    ctr: number; cpm: number; cpc: number; roas: number | null; cpp: number | null;
    frequency?: number | null;
    unique_clicks?: number | null;
    cost_per_unique_click?: number | null;
    outbound_clicks?: number | null;
    website_ctr?: number | null;
    conversions?: InsightConversions | null;
    quality_ranking?: string | null;
    engagement_rate_ranking?: string | null;
    conversion_rate_ranking?: string | null;
  };
  budget: { total: number | null; currency: string; spend: number; utilization_pct: number | null };
  kpi_targets?: { reach?: number | null; engagement?: number | null; conversions?: number | null } | null;
  boosts_count: number;
}

interface BreakdownRow {
  age?: string; gender?: string;
  publisher_platform?: string; impression_device?: string; platform_position?: string;
  impressions: number; reach: number; clicks: number; spend: number;
  ctr?: number; cpc?: number; frequency?: number;
}

interface Breakdown {
  by_age_gender: BreakdownRow[];
  by_placement:  BreakdownRow[];
  by_position?:  BreakdownRow[];
}

interface TrendDay {
  date: string;
  spend: number; impressions: number; clicks: number;
  reach: number; ctr: number; cpm: number; cpc: number;
}

interface AdInsight {
  meta_ad_id: string; ad_name: string;
  impressions: number; reach: number; clicks: number; spend: number;
  cpm: number; cpc: number; ctr: number;
  frequency: number; unique_clicks: number; cost_per_unique_click: number;
  outbound_clicks?: number;
  purchases?: number; leads?: number; add_to_cart?: number; video_views?: number;
  cost_per_purchase?: number | null; cost_per_lead?: number | null;
}

// ── Helpers ────────────────────────────────────────────────────

// `date` is useLocaleFormat().date: US English as before while the feature is off.
const fmt = (d: string | null | undefined, date: (d: string, o: Intl.DateTimeFormatOptions, fixed?: string) => string) =>
  d ? date(d, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }, "en-US") : "--";

const durDays = (start?: string | null, end?: string | null) => {
  if (!start || !end) return null;
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000);
};

const isActive = (s: string) => ["ACTIVE", "SCHEDULED"].includes(s);

// Friendly, compact device labels so long names (e.g. "android_smartphone")
// don't overflow the breakdown column and overlap the bar.
const DEVICE_LABEL_KEYS: Record<string, string> = {
  iphone: "deviceIphone", ipad: "deviceIpad", ipod: "deviceIpod",
  android_smartphone: "deviceAndroid", android_tablet: "deviceAndroidTab",
  desktop: "deviceDesktop", other: "deviceOther", unknown: "unknown",
};
const fmtDevice = (d: string, tr: (key: string) => string) => {
  const k = DEVICE_LABEL_KEYS[d?.toLowerCase()];
  return k ? tr(k) : (d || "").replace(/_/g, " ");
};

// Display labels for campaign/ad status values (the raw value is kept for logic and
// shown, capitalised as before, when it has no label).
const STATUS_LABEL_KEYS: Record<string, string> = {
  ACTIVE: "statusActive", PAUSED: "statusPaused", DRAFT: "statusDraft", SCHEDULED: "statusScheduled",
  COMPLETED: "statusCompleted", CANCELLED: "statusCancelled", FAILED: "statusFailed",
};

// ── Page ───────────────────────────────────────────────────────

export default function CampaignDetailPage() {
  const { id } = useParams() as { id: string };
  const router  = useRouter();
  const t  = useTranslations("campaignDetail");
  const lf = useLocaleFormat();
  const dp = useDisplayPrefs();
  // Amounts inside translated sentences: "≈ converted (original)" when a display currency is
  // chosen; otherwise exactly the original text (the page's previous output).
  const moneyText = (v: number | string | null | undefined, fallback: string) => {
    const a = dp.active ? displayAmount(v, campaign?.budget_currency, dp) : null;
    return a?.converted ? `≈ ${a.converted} (${a.original})` : fallback;
  };

  const [campaign,  setCampaign]  = useState<Campaign | null>(null);
  const [boosts,    setBoosts]    = useState<Boost[]>([]);
  const [insights,  setInsights]  = useState<Insights | null>(null);
  const [tab,       setTab]       = useState<"overview" | "adset" | "ads" | "audience">("overview");
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState<string | null>(null);
  const [menu,      setMenu]      = useState(false);
  const [toggling,  setToggling]  = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [verifying,     setVerifying]    = useState(false);
  const [verify,        setVerify]       = useState<MetaVerifyResult | null>(null);
  const [togglingBoost, setTogglingBoost] = useState<string | null>(null);
  const [breakdown,     setBreakdown]    = useState<Breakdown | null>(null);
  const [trendData,     setTrendData]    = useState<TrendDay[]>([]);
  const [adInsights,    setAdInsights]   = useState<AdInsight[]>([]);
  const [budgetSyncing, setBudgetSyncing] = useState(false);
  const [budgetMsg,     setBudgetMsg]    = useState<{ ok: boolean; text: string } | null>(null);
  const [budgetInput,   setBudgetInput]  = useState("");
  const [metaSyncing,   setMetaSyncing]  = useState(false);
  const [metaSyncMsg,   setMetaSyncMsg]  = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [cRes, bRes, iRes, bdRes, trendRes, adsInsRes] = await Promise.allSettled([
        api.get(`/api/v1/campaigns/${id}`),
        api.get(`/api/v1/ads/boosts?campaign_id=${id}`),
        api.get(`/api/v1/campaigns/${id}/insights`),
        api.get(`/api/v1/campaigns/${id}/insights/breakdown`),
        api.get(`/api/v1/campaigns/${id}/insights/trend`),
        api.get(`/api/v1/campaigns/${id}/insights/ads`),
      ]);
      if (cRes.status === "fulfilled" && cRes.value?.success !== false) {
        setCampaign(cRes.value.data);
      } else if (cRes.status === "fulfilled" && cRes.value?.success === false) {
        setError(cRes.value.error || t("campaignNotFound"));
      }
      let fetchedBoosts = bRes.status === "fulfilled" ? (bRes.value.data || []) : [];
      if (cRes.status === "fulfilled" && cRes.value?.success !== false && cRes.value?.data?.ads_data && Array.isArray(cRes.value.data.ads_data)) {
        cRes.value.data.ads_data.forEach((ad: any, i: number) => {
          fetchedBoosts.push({
            id: `virtual-ad-${i}`,
            status: cRes.value.data.status,
            ad_image_url: ad.ad_image_url,
            ad_headline: ad.headline,
            ad_body: ad.copy,
            boost_type: ad.ad_type || 'IMAGE_AD',
            spend_recorded: 0,
            clicks: 0,
            impressions: 0,
            budget_daily: 0,
            budget_total: 0
          });
        });
      }
      setBoosts(fetchedBoosts);
      if (iRes.status === "fulfilled") setInsights(iRes.value.data);
      if (bdRes.status === "fulfilled" && bdRes.value?.success !== false) setBreakdown(bdRes.value.data);
      if (trendRes.status === "fulfilled" && trendRes.value?.success !== false) setTrendData(trendRes.value.data?.by_day || []);
      if (adsInsRes.status === "fulfilled" && adsInsRes.value?.success !== false) setAdInsights(adsInsRes.value.data?.ads || []);
    } catch { setError(t("failedToLoadCampaign")); }
    finally { setLoading(false); }
  }, [id, t]);

  useEffect(() => { load(); }, [load]);

  // Budget field starts from the saved budget (refreshed after every load).
  useEffect(() => {
    const b = campaign?.budget_daily ?? campaign?.budget_total;
    setBudgetInput(b ? String(b) : "");
  }, [campaign?.budget_daily, campaign?.budget_total]);

  // Change the budget amount on Meta. Saved in ZoikoVertex only once Meta accepts it.
  const updateBudgetOnMeta = async () => {
    if (!campaign) return;
    const amount = parseFloat(budgetInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      setBudgetMsg({ ok: false, text: t("budgetEnterGreaterThanZero") });
      return;
    }
    const field = campaign.budget_daily ? "budget_daily" : "budget_total";
    setBudgetSyncing(true); setBudgetMsg(null);
    try {
      const r = await api.post(`/api/v1/campaigns/${id}/meta-update`, { [field]: amount });
      const body = r.success ? r : r.data;
      if (r.success) {
        setBudgetMsg({ ok: true, text: body?.noChanges ? t("budgetUnchanged") : t("budgetUpdatedOnMeta", { currency: campaign.budget_currency ?? "USD", amount: String(amount) }) });
        await load();
      } else {
        setBudgetMsg({ ok: false, text: body?.locked?.[0]?.reason || body?.failed?.[0]?.error || body?.error || r.error || t("metaRejectedBudgetChange") });
      }
    } catch {
      setBudgetMsg({ ok: false, text: t("budgetUpdateFailed") });
    } finally {
      setBudgetSyncing(false);
    }
  };

  // Pull the live name, status, budget and schedule from Meta (e.g. after an edit in Ads Manager).
  const syncFromMeta = async () => {
    setMetaSyncing(true); setMetaSyncMsg(null);
    try {
      const r = await api.post(`/api/v1/campaigns/${id}/meta-refresh`, {});
      if (!r.success) {
        setMetaSyncMsg({ ok: false, text: r.error || t("couldNotReadFromMeta") });
        return;
      }
      const changes: { field: string }[] = r.changes || [];
      setMetaSyncMsg({ ok: true, text: changes.length ? t("updatedFromMeta", { fields: changes.map(c => c.field.replace(/_/g, " ")).join(", ") }) : t("alreadyInSyncWithMeta") });
      if (changes.length) await load();
    } catch {
      setMetaSyncMsg({ ok: false, text: t("couldNotReadFromMeta") });
    } finally {
      setMetaSyncing(false);
    }
  };

  const handleToggle = async () => {
    if (!campaign || toggling) return;
    const pausing = isActive(campaign.status);
    setToggling(true);
    try {
      const r = await api.post(
        `/api/v1/campaigns/${id}/${pausing ? "pause" : "resume"}`,
        pausing ? { reason: "Paused by operator" } : { reason: "Resumed by operator" },
      );
      if (r.success) {
        // Use returned data if available, otherwise optimistic update
        if (r.data?.status) {
          setCampaign(prev => prev ? { ...prev, status: r.data.status } : prev);
        } else {
          setCampaign(prev => prev ? { ...prev, status: pausing ? "PAUSED" : "ACTIVE" } : prev);
        }
      } else {
        // Status mismatch — reload from server to sync
        load();
      }
    } catch { load(); }
    finally { setToggling(false); }
  };

  const handleDelete = async () => {
    setConfirmDelete(true);
  };

  const confirmDeleteCampaign = async () => {
    try {
      await api.delete(`/api/v1/campaigns/${id}`);
      router.push("/campaigns");
    } catch { /* silent */ }
    finally { setConfirmDelete(false); }
  };

  const handleBoostToggle = async (b: Boost) => {
    if (b.id.startsWith('virtual-ad-') || togglingBoost) return;
    const pausing = isActive(b.status);
    setTogglingBoost(b.id);
    try {
      const r = await api.post(
        `/api/v1/ads/boosts/${b.id}/${pausing ? 'pause' : 'resume'}`,
        {}
      );
      if (r.success) {
        setBoosts(prev => prev.map(x => x.id === b.id ? { ...x, status: pausing ? 'PAUSED' : 'ACTIVE' } : x));
      }
    } catch { /* silent */ }
    finally { setTogglingBoost(null); }
  };

  if (loading) return (
    <div className="flex flex-col items-center justify-center h-full py-24 gap-3">
      <Loader2 className="w-7 h-7 animate-spin text-foreground-muted" />
      <p className="text-foreground-muted text-sm">{t("loadingCampaign")}</p>
    </div>
  );

  if (error || !campaign) return (
    <div className="flex flex-col items-center justify-center h-full py-24 gap-3">
      <AlertCircle className="w-8 h-8 text-foreground-muted" />
      <p className="text-foreground-muted text-sm">{error || t("campaignNotFound")}</p>
      <button onClick={() => router.push("/campaigns")} className="text-xs text-foreground-muted hover:text-white underline">
        {t("backToCampaigns")}
      </button>
    </div>
  );

  const spend     = insights?.totals.spend     ?? campaign.spend_recorded ?? 0;
  const impr      = insights?.totals.impressions ?? 0;
  const reach     = insights?.totals.reach       ?? 0;
  const clicks    = insights?.totals.clicks      ?? 0;
  const ctr       = insights?.kpis.ctr           ?? 0;
  const cpm       = insights?.kpis.cpm           ?? 0;
  const cpc       = insights?.kpis.cpc           ?? 0;
  const roas      = insights?.kpis.roas                    ?? null;
  const cpp       = insights?.kpis.cpp                     ?? null;
  const freq      = insights?.kpis.frequency               ?? null;
  const uniqueClicks = insights?.kpis.unique_clicks        ?? null;
  const cpuc      = insights?.kpis.cost_per_unique_click   ?? null;
  const outboundClicks = insights?.kpis.outbound_clicks    ?? null;
  const websiteCtr     = insights?.kpis.website_ctr        ?? null;
  const conversions    = insights?.kpis.conversions        ?? null;
  const hasConversions = conversions != null && (
    conversions.purchases > 0 || conversions.leads > 0 ||
    conversions.add_to_cart > 0 || conversions.checkout > 0 ||
    conversions.registrations > 0 || conversions.video_views > 0 ||
    conversions.post_engagements > 0
  );
  const budget    = campaign.budget_total         ?? 0;
  const currency  = campaign.budget_currency      ?? "USD";
  const sym       = cur(currency);
  const spendPct  = budget > 0 ? Math.round((spend / budget) * 100) : 0;
  const targeting = (campaign.targeting || {}) as Record<string, unknown>;
  const creative  = (campaign.creative  || {}) as Record<string, unknown>;

  // A campaign is ended once it is COMPLETED/CANCELLED. The backend already
  // derives COMPLETED when the end date has passed (effectiveCampaignStatus),
  // so its ads can no longer be "Active" and their toggles must be locked.
  const campaignEnded = ["COMPLETED", "CANCELLED"].includes(campaign.status);

  const dur = (start?: string | null, end?: string | null) => {
    const days = durDays(start, end);
    return days == null ? null : t("durationDays", { count: days, days: String(days) });
  };
  const statusText = (s: string) => {
    const k = STATUS_LABEL_KEYS[s];
    return k ? t(k) : s.charAt(0) + s.slice(1).toLowerCase();
  };
  const tr = (key: string) => t(key);

  return (
    <div className="h-full flex flex-col bg-card overflow-hidden">

      {/* ── Header ───────────────────────────────────────────── */}
      <div className="shrink-0 px-6 py-3 border-b border-border/60 flex items-center justify-between">
        {/* Breadcrumb */}
        <div className="flex items-center gap-2 text-sm">
          <button onClick={() => router.back()} className="p-1.5 text-foreground-muted hover:text-foreground-muted hover:bg-surface-hover rounded-lg transition-colors mr-1">
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current stroke-2">
              <path d="M19 12H5M12 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
          <Link href="/campaigns" className="text-blue-400 hover:text-blue-300 flex items-center gap-1.5 font-medium">
            <div className="w-5 h-5 rounded bg-[#1877F2] flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-3 h-3 fill-white">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
              </svg>
            </div>
            {t("allAdCampaigns")}
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-foreground-muted" />
          <span className="text-foreground font-semibold truncate max-w-xs">{campaign.name}</span>
        </div>

        {/* Right: toggle + status + menu */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            {/* Toggle */}
            <button
              type="button"
              onClick={handleToggle}
              disabled={toggling || campaignEnded || ["DRAFT","COMPLETED","CANCELLED"].includes(campaign.status)}
              className={`relative shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 disabled:cursor-not-allowed ${
                isActive(campaign.status) && !campaignEnded ? "bg-[#1877F2]" : "bg-surface-hover"
              }`}
              style={{ width: 36, height: 20 }}
            >
              {toggling ? (
                <Loader2 className="w-3 h-3 text-foreground animate-spin absolute top-[3.5px] left-[10px]" />
              ) : (
                <span style={{
                  position: "absolute", top: 3, width: 14, height: 14,
                  borderRadius: "50%", background: "#ffffff",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.4)",
                  transition: "transform 200ms",
                  transform: isActive(campaign.status) && !campaignEnded ? "translateX(19px)" : "translateX(3px)",
                }} />
              )}
            </button>
            <span className={`text-sm font-semibold ${isActive(campaign.status) && !campaignEnded ? "text-foreground" : "text-foreground-muted"}`}>
              {campaign.status === "PAUSING" ? t("statusPausing") :
               statusText(campaign.status)}
            </span>
          </div>

          {campaign.status === "COMPLETED" && (
            <span className="text-xs text-success-text flex items-center gap-1">
              <span className="w-3 h-3 text-success-text">✓</span> {t("statusCompleted")}
            </span>
          )}

          {metaSyncMsg && (
            <span className={`text-xs ${metaSyncMsg.ok ? "text-success-text" : "text-error-text"}`}>{metaSyncMsg.text}</span>
          )}
          {campaign.meta_campaign_id && (
            <button type="button" onClick={syncFromMeta} disabled={metaSyncing}
              title={t("syncFromMetaTitle")}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-border text-foreground-muted hover:text-foreground rounded-lg transition-colors disabled:opacity-50">
              {metaSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {t("syncFromMeta")}
            </button>
          )}
          <button type="button" onClick={() => router.push(`/campaigns?edit=${campaign.id}`)}
            title={campaign.meta_campaign_id ? t("editCampaignMetaTitle") : t("editCampaign")}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-surface-hover border border-border text-foreground rounded-lg transition-colors">
            <Edit3 className="w-3.5 h-3.5" />
            {t("editCampaign")}
          </button>

          <button onClick={load} className="p-1.5 text-foreground-muted hover:text-foreground-muted rounded-lg hover:bg-surface-hover transition-colors">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {/* Three-dot menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenu(m => !m)}
              className="w-8 h-8 rounded-full bg-surface-hover hover:bg-surface-hover flex items-center justify-center text-foreground-muted hover:text-white transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {menu && (
              <div className="absolute right-0 top-9 z-50 w-56 bg-card border border-border rounded-xl shadow-2xl overflow-hidden">
                <button
                  onClick={() => { handleDelete(); setMenu(false); }}
                  className="w-full flex items-center gap-2.5 px-4 py-3 text-sm text-error-text hover:bg-surface transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />{t("deleteCampaign")}
                </button>
                {campaign.meta_campaign_id && (
                  <>
                    <div className="border-t border-border" />
                    <a
                      href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?selected_campaign_ids=${campaign.meta_campaign_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMenu(false)}
                      className="flex items-start gap-2.5 px-4 py-3 hover:bg-surface transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-foreground-muted mt-0.5 shrink-0" />
                      <div>
                        <p className="text-sm text-foreground-muted">{t("viewOnFacebook")}</p>
                        <p className="text-[11px] text-foreground-muted mt-0.5">{t("needAdAccountAccess")}</p>
                      </div>
                    </a>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Tabs ─────────────────────────────────────────────── */}
      <div className="shrink-0 flex border-b border-border/60 px-6">
        {(["overview", "adset", "ads", "audience"] as const).map(tabKey => (
          <button key={tabKey} onClick={() => setTab(tabKey)}
            className={`px-4 py-3 text-sm font-semibold border-b-2 transition-all capitalize ${
              tab === tabKey ? "border-zinc-300 text-foreground" : "border-transparent text-foreground-muted hover:text-foreground-muted"
            }`}>
            {tabKey === "ads" ? t("tabAds", { count: String(boosts.length) }) : tabKey === "adset" ? t("tabAdSet") : tabKey === "audience" ? t("tabAudience") : t("tabOverview")}
          </button>
        ))}
      </div>

      {/* ── Content ──────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <DisplayCurrencyNote className="mb-4" />

        {/* ════ OVERVIEW ════ */}
        {tab === "overview" && (
          <div className="space-y-8 max-w-5xl">

            {/* Meta sync error banner */}
            {campaign.meta_error && (
              <div className="flex items-start gap-3 p-4 bg-error-text/10 border border-error-border/30 rounded-xl">
                <AlertCircle className="w-4 h-4 text-error-text mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-error-text">{t("metaSyncError")}</p>
                  <p className="text-[12px] text-error-text mt-0.5">{campaign.meta_error}</p>
                </div>
              </div>
            )}

            {/* Campaign details */}
            <section>
              <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("campaignDetails")}</p>
              <div className="grid grid-cols-3 gap-x-12 gap-y-6">

                {/* AD ACCOUNT */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("adAccount")}</p>
                  <p className="text-sm text-foreground-muted font-medium">
                    {campaign.meta_account_name || "—"}
                  </p>
                  {campaign.meta_ad_account_name && (
                    <p className="text-[11px] text-foreground-muted mt-0.5 font-mono">{campaign.meta_ad_account_name}</p>
                  )}
                  <span className="inline-flex items-center gap-1 text-[11px] text-success-text mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-success-text inline-block" />{t("statusActive")}
                  </span>
                </div>

                {/* OBJECTIVE */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("objective")}</p>
                  <p className="text-sm text-foreground-muted font-medium capitalize">
                    {t("mainObjective", { objective: campaign.objective?.toLowerCase().replace(/_/g, " ") ?? "" })}
                  </p>
                  <p className="text-[11px] text-foreground-muted mt-0.5">
                    {t("campaignTypeLine", { type: campaign.campaign_type?.replace(/_/g, " ") ?? "" })}
                  </p>
                </div>

                {/* DURATION */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("duration")}</p>
                  {campaign.status === "COMPLETED" ? (
                    <p className="text-sm text-foreground-muted">{dur(campaign.start_at, campaign.end_at) ? t("campaignEndedRanFor", { duration: dur(campaign.start_at, campaign.end_at) ?? "" }) : t("campaignEnded")}</p>
                  ) : (
                    <p className="text-sm text-foreground-muted">{dur(campaign.start_at, campaign.end_at) ? t("runningFor", { duration: dur(campaign.start_at, campaign.end_at) ?? "" }) : t("noEndDateSet")}</p>
                  )}
                </div>

                {/* DATES */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("dates")}</p>
                  <p className="text-sm text-foreground-muted">
                    <span className="text-foreground-muted text-[11px]">{t("startPrefix")}</span>{fmt(campaign.start_at, lf.date)}
                  </p>
                  <p className="text-sm text-foreground-muted mt-0.5">
                    <span className="text-foreground-muted text-[11px]">{t("endPrefix")}</span>{fmt(campaign.end_at, lf.date)}
                  </p>
                </div>

                {/* BUDGET */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("budget")}</p>
                  {(campaign.budget_total || campaign.budget_daily) ? (
                    <>
                      {campaign.budget_daily && <p className="text-sm text-foreground-muted font-medium">{t.rich("amountPerDay", { amount: () => <Money value={campaign.budget_daily} currency={campaign.budget_currency} fallback={<>{currency}{campaign.budget_daily!.toLocaleString()}</>} /> })}</p>}
                      {campaign.budget_total && !campaign.budget_daily && <p className="text-sm text-foreground-muted font-medium">{t.rich("amountTotal", { amount: () => <Money value={campaign.budget_total} currency={campaign.budget_currency} fallback={<>{currency}{campaign.budget_total!.toLocaleString()}</>} /> })}</p>}
                    </>
                  ) : <p className="text-sm text-foreground-muted">{t("notSet")}</p>}
                </div>

                {/* AMOUNT SPENT */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("amountSpent")}</p>
                  <p className="text-sm text-foreground-muted font-medium"><Money value={spend} currency={campaign.budget_currency} fallback={`$${spend.toFixed(2)}`} /></p>
                  {budget > 0 && (
                    <div className="mt-1.5">
                      <div className="w-32 h-1.5 bg-surface-hover rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${spendPct >= 90 ? "bg-warning-text" : "bg-zinc-400"}`}
                          style={{ width: `${Math.min(100, spendPct)}%` }}
                        />
                      </div>
                      <p className="text-[10px] text-foreground-muted mt-0.5">{t("pctOfBudgetEstimated", { pct: String(spendPct) })}</p>
                    </div>
                  )}
                </div>

                {/* CAMPAIGN CREATED IN */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("campaignCreatedIn")}</p>
                  <p className="text-sm text-foreground-muted">ZoikoVertex</p>
                  {campaign.created_at && (
                    <p className="text-[11px] text-foreground-muted mt-0.5">
                      {t("createdOn", { date: lf.date(campaign.created_at, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }, "en-US") })}
                    </p>
                  )}
                </div>

                {/* META PIXEL */}
                <div>
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("metaPixel")}</p>
                  {campaign.tracking_pixel_id ? (
                    <>
                      <p className="text-sm text-foreground-muted font-medium font-mono">
                        {campaign.tracking_pixel_id}
                      </p>
                      {campaign.conversion_event && (
                        <p className="text-[11px] text-foreground-muted mt-0.5 capitalize">
                          {t("eventLine", { event: campaign.conversion_event.replace(/_/g, " ") })}
                        </p>
                      )}
                      <a
                        href={`https://business.facebook.com/events_manager2/list/pixel/${campaign.tracking_pixel_id}/overview`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:underline mt-1"
                      >
                        {t("viewInEventsManager")}
                        <svg viewBox="0 0 24 24" className="w-3 h-3 fill-none stroke-current stroke-2">
                          <path d="M7 17L17 7M7 7h10v10" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      </a>
                    </>
                  ) : (
                    <p className="text-sm text-foreground-muted">
                      {t("notConfigured")}
                      <span className="block text-[11px] text-foreground-muted/60 mt-0.5">
                        {t("selectPixelHint")}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* KPI Targets vs Actual */}
            {insights?.kpi_targets && (() => {
              const kt = insights.kpi_targets!;
              const targets = [
                { label: t("reachTarget"),       target: kt.reach,       actual: reach,  unit: "" },
                { label: t("engagementTarget"),   target: kt.engagement,  actual: clicks, unit: "clicks" },
                { label: t("conversionTarget"),   target: kt.conversions, actual: (conversions?.purchases ?? 0) + (conversions?.leads ?? 0), unit: "" },
              ].filter(x => x.target != null && x.target > 0);
              if (targets.length === 0) return null;
              return (
                <>
                  <div className="border-t border-border/60" />
                  <section>
                    <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("campaignTargets")}</p>
                    <div className="grid grid-cols-3 gap-6">
                      {targets.map(({ label, target, actual, unit }) => {
                        const pct = target! > 0 ? Math.min(100, Math.round((actual / target!) * 100)) : 0;
                        const color = pct >= 100 ? "bg-success-text" : pct >= 50 ? "bg-blue-500" : "bg-zinc-500";
                        return (
                          <div key={label}>
                            <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-2">{label}</p>
                            <div className="flex items-baseline gap-2 mb-2">
                              <span className="text-lg font-bold text-foreground">{unit === "clicks" ? t("valueClicks", { value: lf.number(actual) }) : lf.number(actual)}</span>
                              <span className="text-xs text-foreground-muted">{t("slashTarget", { target: lf.number(target!) })}</span>
                            </div>
                            <div className="w-full h-1.5 bg-surface-hover rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${pct}%` }} />
                            </div>
                            <p className="text-[10px] text-foreground-muted mt-1">{t("pctOfTarget", { pct: String(pct) })}</p>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </>
              );
            })()}

            <div className="border-t border-border/60" />

            {/* Performance */}
            <section>
              <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("performance")}</p>
              <div className="grid grid-cols-5 gap-6">
                {([
                  { label: t("kpiMainResult"),           value: clicks > 0 ? lf.number(clicks) : (impr > 0 ? lf.number(impr) : "0"), sub: t("linkClicks") },
                  { label: t("kpiCostPerMainResult"),  value: clicks > 0 && spend > 0 ? <Money value={spend / clicks} currency={campaign.budget_currency} fallback={`${sym}${(spend / clicks).toFixed(2)}`} /> : "--", sub: t("perLinkClick") },
                  { label: t("kpiCtr"),                   value: ctr > 0 ? `${ctr.toFixed(2)}%` : "--", sub: "" },
                  { label: t("kpiImpressions"),           value: impr > 0 ? lf.number(impr) : "--", sub: "" },
                  { label: t("kpiReach"),                 value: reach > 0 ? lf.number(reach) : "--", sub: "" },
                ] as { label: string; value: ReactNode; sub: string }[]).map(({ label, value, sub }) => (
                  <div key={label}>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{label}</p>
                    <p className="text-2xl font-bold text-foreground">{value}</p>
                    {sub && <p className="text-[11px] text-foreground-muted mt-0.5">{sub}</p>}
                  </div>
                ))}
              </div>
              {insights && (
                <div className="grid grid-cols-5 gap-6 mt-6 pt-4 border-t border-border/40">
                  {([
                    { label: t("kpiCpm"),         value: cpm > 0 ? <Money value={cpm} currency={campaign.budget_currency} fallback={`${sym}${cpm.toFixed(2)}`} /> : "--",                          sub: t("cpmSub"), empty: !(cpm > 0) },
                    { label: t("kpiCpc"),         value: cpc > 0 ? <Money value={cpc} currency={campaign.budget_currency} fallback={`${sym}${cpc.toFixed(2)}`} /> : "--",                          sub: t("cpcSub"), empty: !(cpc > 0) },
                    { label: t("kpiRoas"),        value: roas != null ? `${Number(roas).toFixed(2)}x` : t("notAvailable"),           sub: roas != null ? t("roasSub") : t("requiresPixelPurchaseData"), empty: roas == null },
                    { label: t("kpiCpp"),         value: cpp  != null ? <Money value={cpp} currency={campaign.budget_currency} fallback={`${sym}${Number(cpp).toFixed(2)}`} />  : t("notAvailable"),           sub: cpp  != null ? t("cppSub") : t("requiresPixelPurchaseData"), empty: cpp == null },
                    { label: t("kpiTotalSpend"), value: <Money value={spend} currency={campaign.budget_currency} fallback={`${sym}${spend.toFixed(2)}`} />,                                         sub: t("allTime"), empty: false },
                  ] as { label: string; value: ReactNode; sub: string; empty: boolean }[]).map(({ label, value, sub, empty }) => (
                    <div key={label}>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{label}</p>
                      <p className={`text-lg font-semibold ${empty ? "text-foreground-muted" : "text-foreground-muted"}`}>{value}</p>
                      {sub && <p className="text-[10px] text-foreground-muted/60 mt-0.5">{sub}</p>}
                    </div>
                  ))}
                </div>
              )}
              {(freq != null || uniqueClicks != null) && (
                <div className="grid grid-cols-4 gap-6 mt-4 pt-4 border-t border-border/40">
                  {([
                    { label: t("kpiFrequency"),         value: freq != null ? Number(freq).toFixed(2) : "--",           sub: t("frequencySub") },
                    { label: t("kpiUniqueClicks"),      value: uniqueClicks != null ? lf.number(uniqueClicks) : "--", sub: t("uniqueClicksSub") },
                    { label: t("kpiCostPerUniqueClick"),value: cpuc != null ? <Money value={cpuc} currency={campaign.budget_currency} fallback={`${sym}${Number(cpuc).toFixed(2)}`} /> : "--",    sub: t("costPerUniqueClickSub") },
                    { label: t("kpiTotalSpend"),        value: <Money value={spend} currency={campaign.budget_currency} fallback={`${sym}${spend.toFixed(2)}`} />,                                 sub: t("allTime") },
                  ] as { label: string; value: ReactNode; sub: string }[]).map(({ label, value, sub }) => (
                    <div key={label}>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{label}</p>
                      <p className="text-lg font-semibold text-foreground-muted">{value}</p>
                      {sub && <p className="text-[10px] text-foreground-muted mt-0.5">{sub}</p>}
                    </div>
                  ))}
                </div>
              )}
              {(outboundClicks != null || websiteCtr != null) && (
                <div className="grid grid-cols-4 gap-6 mt-4 pt-4 border-t border-border/40">
                  {[
                    { label: t("kpiOutboundClicks"),  value: outboundClicks != null ? lf.number(outboundClicks) : "--", sub: t("outboundClicksSub") },
                    { label: t("kpiLandingPageCtr"), value: websiteCtr != null ? `${Number(websiteCtr).toFixed(2)}%` : "--",         sub: t("landingPageCtrSub") },
                  ].map(({ label, value, sub }) => (
                    <div key={label}>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{label}</p>
                      <p className="text-lg font-semibold text-foreground-muted">{value}</p>
                      {sub && <p className="text-[10px] text-foreground-muted mt-0.5">{sub}</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Quality Signals */}
            {(() => {
              const signals = [
                { label: t("qualityRanking"),         value: insights?.kpis.quality_ranking },
                { label: t("engagementRateRanking"), value: insights?.kpis.engagement_rate_ranking },
                { label: t("conversionRateRanking"), value: insights?.kpis.conversion_rate_ranking },
              ].filter(s => s.value && s.value !== "UNKNOWN");
              if (!insights) return null;
              return (
                <>
                  <div className="border-t border-border/60" />
                  <section>
                    <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-3">{t("qualitySignals")}</p>
                    {signals.length === 0 ? (
                      <p className="text-xs text-foreground-muted">
                        {t("qualitySignalsNotEnoughData")}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-3">
                        {signals.map(signal => {
                          const rank = (signal.value ?? "").toUpperCase();
                          const isAbove = rank.includes("ABOVE");
                          const isBelow = rank.includes("BELOW");
                          const color = isAbove
                            ? "text-success-text border-success-text/30 bg-success-text/10"
                            : isBelow
                            ? "text-error-text border-error-text/30 bg-error-text/10"
                            : "text-warning-text border-warning-text/30 bg-warning-text/10";
                          const icon  = isAbove ? "↑" : isBelow ? "↓" : "→";
                          const friendlyValue = rank
                            .replace("ABOVE_AVERAGE", () => t("rankAboveAverage"))
                            .replace("BELOW_AVERAGE", () => t("rankBelowAverage"))
                            .replace(/^AVERAGE$/, () => t("rankAverage"));
                          return (
                            <div key={signal.label} className={`flex items-center gap-2.5 px-3 py-2.5 border rounded-xl text-xs ${color}`}>
                              <span className="text-base font-bold leading-none">{icon}</span>
                              <div>
                                <p className="text-[9px] font-bold uppercase tracking-widest opacity-70 mb-0.5">{signal.label}</p>
                                <p className="font-semibold">{friendlyValue}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              );
            })()}

            {/* Conversions from Meta Pixel */}
            {hasConversions && conversions && (
              <>
                <div className="border-t border-border/60" />
                <section>
                  <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("conversionsMetaPixel")}</p>
                  <div className="grid grid-cols-3 gap-4">
                    {[
                      { label: t("convPurchases"),          count: conversions.purchases,      cost: conversions.cost_per_purchase,    icon: "🛒" },
                      { label: t("convLeads"),              count: conversions.leads,           cost: conversions.cost_per_lead,        icon: "📋" },
                      { label: t("convAddToCart"),        count: conversions.add_to_cart,     cost: conversions.cost_per_add_to_cart, icon: "🛍️" },
                      { label: t("convCheckoutInitiated"), count: conversions.checkout,        cost: null,                             icon: "💳" },
                      { label: t("convRegistrations"),      count: conversions.registrations,   cost: null,                             icon: "📝" },
                      { label: t("convVideoViews"),        count: conversions.video_views,     cost: null,                             icon: "▶️" },
                      { label: t("convPostEngagements"),   count: conversions.post_engagements, cost: null,                            icon: "❤️" },
                    ].filter(c => c.count > 0).map(c => (
                      <div key={c.label} className="p-4 bg-surface border border-border rounded-xl flex items-start gap-3">
                        <span className="text-xl leading-none mt-0.5">{c.icon}</span>
                        <div>
                          <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-0.5">{c.label}</p>
                          <p className="text-xl font-bold text-foreground">{lf.number(c.count)}</p>
                          {c.cost != null && c.cost > 0 && (
                            <p className="text-[11px] text-foreground-muted mt-0.5">{t("amountPerResult", { amount: moneyText(c.cost, `$${c.cost.toFixed(2)}`) })}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            {/* Daily Trend Chart */}
            {trendData.length > 1 && (() => {
              const W = 600, H = 100, PAD = 8;
              const xStep = (W - PAD * 2) / (trendData.length - 1);
              const maxSpend = Math.max(...trendData.map(d => d.spend), 0.001);
              const maxImpr  = Math.max(...trendData.map(d => d.impressions), 1);

              const toPoints = (vals: number[], max: number) =>
                vals.map((v, i) => ({
                  x: PAD + i * xStep,
                  y: H - PAD - ((v / max) * (H - PAD * 2)),
                }));

              const toPath = (pts: { x: number; y: number }[]) =>
                pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

              const toArea = (pts: { x: number; y: number }[]) =>
                `${toPath(pts)} L${pts[pts.length - 1].x.toFixed(1)},${H - PAD} L${pts[0].x.toFixed(1)},${H - PAD} Z`;

              const maxClicks = Math.max(...trendData.map(d => d.clicks), 1);
              const maxReach  = Math.max(...trendData.map(d => d.reach), 1);

              const spendPts  = toPoints(trendData.map(d => d.spend),       maxSpend);
              const imprPts   = toPoints(trendData.map(d => d.impressions),  maxImpr);
              const clicksPts = toPoints(trendData.map(d => d.clicks),       maxClicks);
              const reachPts  = toPoints(trendData.map(d => d.reach),        maxReach);

              const n = trendData.length;
              const firstDate = trendData[0].date.substring(5);
              const midDate   = trendData[Math.floor(n / 2)].date.substring(5);
              const lastDate  = trendData[n - 1].date.substring(5);

              const totalSpend  = trendData.reduce((s, d) => s + d.spend, 0);
              const totalImpr   = trendData.reduce((s, d) => s + d.impressions, 0);
              const totalClicks = trendData.reduce((s, d) => s + d.clicks, 0);
              const totalReach  = trendData.reduce((s, d) => s + d.reach, 0);

              const ChartCard = ({
                title, total, color, gradId, gradColor, pts
              }: {
                title: string; total: ReactNode; color: string; gradId: string;
                gradColor: string; pts: { x: number; y: number }[];
              }) => (
                <div className="border border-border rounded-xl p-4 bg-surface">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest">{title}</p>
                    <span className="w-2 h-2 rounded-full inline-block" style={{ background: color }} />
                  </div>
                  <p className="text-lg font-bold text-foreground mb-2">{total}</p>
                  <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-20" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={gradColor} stopOpacity="0.35" />
                        <stop offset="100%" stopColor={gradColor} stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {[0.25, 0.5, 0.75].map(f => (
                      <line key={f}
                        x1={PAD} y1={PAD + (1 - f) * (H - PAD * 2)}
                        x2={W - PAD} y2={PAD + (1 - f) * (H - PAD * 2)}
                        stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
                    ))}
                    <path d={toArea(pts)} fill={`url(#${gradId})`} />
                    <path d={toPath(pts)} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
                  </svg>
                  <div className="flex justify-between text-[9px] text-foreground-muted mt-1">
                    <span>{firstDate}</span><span>{midDate}</span><span>{lastDate}</span>
                  </div>
                </div>
              );

              return (
                <>
                  <div className="border-t border-border/60" />
                  <section>
                    <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">
                      {t("performanceTrend")} <span className="font-normal normal-case text-[10px] ml-1">{t("trendRange", { n: String(n) })}</span>
                    </p>
                    <div className="grid grid-cols-2 gap-4">
                      <ChartCard
                        title={t("dailySpend")}
                        total={t.rich("amountTotal", { amount: () => <Money value={totalSpend} currency={campaign.budget_currency} fallback={`${sym}${totalSpend.toFixed(2)}`} /> })}
                        color="rgb(96,165,250)"
                        gradId="spendGrad"
                        gradColor="rgb(96,165,250)"
                        pts={spendPts}
                      />
                      <ChartCard
                        title={t("dailyImpressions")}
                        total={t("valueTotal", { value: lf.number(totalImpr) })}
                        color="rgb(52,211,153)"
                        gradId="imprGrad"
                        gradColor="rgb(52,211,153)"
                        pts={imprPts}
                      />
                      {totalClicks > 0 && (
                        <ChartCard
                          title={t("dailyClicks")}
                          total={t("valueTotal", { value: lf.number(totalClicks) })}
                          color="rgb(251,191,36)"
                          gradId="clicksGrad"
                          gradColor="rgb(251,191,36)"
                          pts={clicksPts}
                        />
                      )}
                      {totalReach > 0 && (
                        <ChartCard
                          title={t("dailyReach")}
                          total={t("valueUnique", { value: lf.number(totalReach) })}
                          color="rgb(167,139,250)"
                          gradId="reachGrad"
                          gradColor="rgb(167,139,250)"
                          pts={reachPts}
                        />
                      )}
                    </div>
                  </section>
                </>
              );
            })()}

            {/* Placements — from creative/targeting */}
            {(campaign.platforms?.length > 0 || !!(targeting?.geography)) && (
              <>
                <div className="border-t border-border/60" />
                <section>
                  <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("placements")}</p>
                  <div className="space-y-3">
                    {campaign.platforms?.length > 0 && (
                      <div className="flex items-start gap-6">
                        <p className="text-xs text-foreground-muted w-36 shrink-0 pt-0.5">{t("publisherPlatformsLabel")}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {campaign.platforms.map(p => (
                            <span key={p} className="px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground-muted">{p}</span>
                          ))}
                        </div>
                      </div>
                    )}
                    {(targeting?.geography as any[])?.length > 0 && (
                      <div className="flex items-start gap-6">
                        <p className="text-xs text-foreground-muted w-36 shrink-0 pt-0.5">{t("locationsLabel")}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {(targeting.geography as any[]).map((g: any, i: number) => {
                            const label = typeof g === "object" ? (g.display_name || g.key || JSON.stringify(g)) : String(g);
                            return (
                              <span key={i} className="px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground-muted">{label}</span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {/* Audience — from targeting */}
            {Object.keys(targeting).length > 0 && (
              <>
                <div className="border-t border-border/60" />
                <section>
                  <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("tabAudience")}</p>
                  <div className="space-y-3">
                    {(targeting.age_min != null || targeting.age_max != null) && (
                      <div className="flex items-center gap-6">
                        <p className="text-xs text-foreground-muted w-36 shrink-0">{t("ageLabel")}</p>
                        <p className="text-sm text-foreground-muted">{String(targeting.age_min ?? 18)}–{String(targeting.age_max ?? 65)}</p>
                      </div>
                    )}
                    {!!targeting.gender && String(targeting.gender) !== "ALL" && (
                      <div className="flex items-center gap-6">
                        <p className="text-xs text-foreground-muted w-36 shrink-0">{t("genderLabel")}</p>
                        <p className="text-sm text-foreground-muted capitalize">{String(targeting.gender)}</p>
                      </div>
                    )}
                    {(targeting.interests as any[])?.length > 0 && (
                      <div className="flex items-start gap-6">
                        <p className="text-xs text-foreground-muted w-36 shrink-0 pt-0.5">{t("interestsLabel")}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {(targeting.interests as any[]).map((t: any, i: number) => {
                            const label = typeof t === "object" ? (t.name || t.id || JSON.stringify(t)) : String(t);
                            return (
                              <span key={i} className="px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground-muted">{label}</span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {(targeting.keywords as string[])?.length > 0 && (
                      <div className="flex items-start gap-6">
                        <p className="text-xs text-foreground-muted w-36 shrink-0 pt-0.5">{t("keywordsLabel")}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {(targeting.keywords as string[]).map((k: string) => (
                            <span key={k} className="px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground-muted">{k}</span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {/* ── Meta Verification Panel ── */}
            {campaign.meta_campaign_id && (
              <div className="border-t border-border/60 pt-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest">{t("metaVerification")}</p>
                    <p className="text-[11px] text-foreground-muted mt-0.5">{t("metaVerificationHint")}</p>
                  </div>
                  <button
                    onClick={async () => {
                      setVerifying(true); setVerify(null);
                      const r = await api.get(`/api/v1/campaigns/${id}/meta-verify`);
                      setVerify(r.success ? r.data : { error: r.error || t("unknownError") });
                      setVerifying(false);
                    }}
                    disabled={verifying}
                    className="flex items-center gap-2 px-4 py-2 bg-surface-hover hover:bg-surface-hover border border-border text-foreground-muted text-xs font-semibold rounded-xl transition-all disabled:opacity-50">
                    {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    {verifying ? t("fetchingFromMeta") : t("verifyOnMeta")}
                  </button>
                </div>

                {verify && !verify.error && (
                  <div className="space-y-4">
                    {/* Summary bar */}
                    <div className="flex items-center gap-4 px-4 py-3 bg-surface border border-border rounded-xl">
                      <span className="text-xs font-bold text-success-text">{t("fieldsConfirmed", { passed: String(verify.summary.passed), total: String(verify.summary.total) })}</span>
                      {verify.summary.failed > 0 && <span className="text-xs font-bold text-error-text">{t("mismatchCount", { count: verify.summary.failed, n: String(verify.summary.failed) })}</span>}
                      <span className="ml-auto text-[10px] text-foreground-muted">{t("verifyMetaIds", { campaignId: String(verify.meta_ids.campaign_id ?? ""), adsetId: String(verify.meta_ids.adset_id ?? "") })}</span>
                    </div>

                    {/* Field-by-field table */}
                    <div className="border border-border rounded-xl overflow-hidden">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-card">
                            <th className="px-4 py-2.5 text-left text-[10px] font-bold text-foreground-muted uppercase tracking-widest w-40">{t("verifyColField")}</th>
                            <th className="px-4 py-2.5 text-left text-[10px] font-bold text-foreground-muted uppercase tracking-widest">{t("verifyColSentFromVertex")}</th>
                            <th className="px-4 py-2.5 text-left text-[10px] font-bold text-foreground-muted uppercase tracking-widest">{t("verifyColLiveOnMeta")}</th>
                            <th className="px-4 py-2.5 text-center text-[10px] font-bold text-foreground-muted uppercase tracking-widest w-16">{t("verifyColStatus")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {verify.checks.map((c: MetaVerifyCheck) => (
                            <tr key={c.field} className={c.match ? "" : "bg-error-text/5"}>
                              <td className="px-4 py-2.5 text-foreground-muted font-medium">{c.field}</td>
                              <td className="px-4 py-2.5 text-foreground-muted font-mono text-[11px] max-w-xs truncate">{c.intended ?? "—"}</td>
                              <td className="px-4 py-2.5 text-foreground-muted font-mono text-[11px] max-w-xs truncate">{c.on_meta ?? <span className="text-foreground-muted">{t("notFound")}</span>}</td>
                              <td className="px-4 py-2.5 text-center">
                                {c.match
                                  ? <span className="text-success-text text-sm">✓</span>
                                  : <span className="text-error-text text-sm">✗</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Creative preview */}
                    {verify.live_on_meta.creative?.thumbnail && (
                      <div className="flex items-start gap-4 p-4 bg-surface border border-border rounded-xl">
                        <Image src={verify.live_on_meta.creative.thumbnail} alt={t("adThumbnailFromMeta")} width={96} height={64} className="w-24 h-16 object-cover rounded-lg border border-border shrink-0" unoptimized />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-foreground-muted mb-1">{t("adThumbnailFromMeta")}</p>
                          <p className="text-sm text-foreground font-semibold truncate">{verify.live_on_meta.creative.headline ?? "—"}</p>
                          <p className="text-[11px] text-foreground-muted mt-0.5 line-clamp-2">{verify.live_on_meta.creative.body_text ?? "—"}</p>
                          {verify.live_on_meta.creative.landing_url && (
                            <a href={verify.live_on_meta.creative.landing_url} target="_blank" rel="noopener noreferrer"
                              className="text-[11px] text-blue-400 hover:underline mt-1 block truncate">
                              {verify.live_on_meta.creative.landing_url}
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {verify?.error && (
                  <p className="text-sm text-error-text bg-error-text/10 border border-error-border/20 rounded-xl px-4 py-3">{verify.error}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* ════ AD SET ════ */}
        {tab === "adset" && (() => {
          const metaAdsetId = campaign.meta_adset_id || null;
          const metaCampaignId = campaign.meta_campaign_id || null;
          const obj = (campaign.objective || "").toUpperCase().replace(/ /g, "_");
          const rawOptimize = (campaign as any).boost_settings?.optimize || "";
          const optimizeLabelMap: Record<string, string> = {
            LANDING_PAGE_VIEWS: t("optLandingPageViews"),
            LINK_CLICKS: t("optLinkClicks"),
            REACH: t("optReach"),
            POST_ENGAGEMENT: t("optPostEngagement"),
            THRUPLAY: t("optThruPlayVideo"),
            TWO_SECOND_VIDEO_VIEWS: t("optTwoSecondVideoViews"),
            OFFSITE_CONVERSIONS: t("optOffsiteConversions"),
            LEAD_GENERATION: t("optLeadGeneration"),
            QUALITY_LEAD: t("optQualityLead"),
            AD_RECALL_LIFT: t("optAdRecallLift"),
            CONVERSATIONS: t("optConversations"),
            IMPRESSIONS: t("optImpressions"),
          };
          const fallbackOptMap: Record<string, string> = {
            TRAFFIC: t("optLandingPageViews"), AWARENESS: t("optReach"),
            ENGAGEMENT: t("optPostEngagement"), LEAD_GENERATION: t("optLeadGeneration"),
            CONVERSIONS: t("optOffsiteConversions"),
          };
          const optimization = rawOptimize
            ? (optimizeLabelMap[rawOptimize] || rawOptimize)
            : (fallbackOptMap[obj] || t("optLandingPageViews"));
          const billingMap: Record<string, string> = {
            THRUPLAY: t("billingThruPlay"), LINK_CLICKS: t("optLinkClicks"),
          };
          const billing = billingMap[rawOptimize] || t("optImpressions");
          const geo = (targeting?.geography as any[]) || [];
          const interests = (targeting?.interests as any[]) || [];
          const budgetDaily = campaign.budget_daily;
          const budgetTotal = campaign.budget_total;
          const currency = campaign.budget_currency ?? "USD";

          return (
            <div className="space-y-8 max-w-5xl">
              {/* Ad Set Identity */}
              <section>
                <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("adSetDetails")}</p>
                <div className="grid grid-cols-3 gap-x-12 gap-y-6">
                  <div>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("adSetName")}</p>
                    <p className="text-sm text-foreground-muted font-medium">{t("adSetNameValue", { name: campaign.name })}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("optimizationGoal")}</p>
                    <p className="text-sm text-foreground-muted font-medium">{optimization}</p>
                    <p className="text-[11px] text-foreground-muted mt-0.5">{t("billingLine", { billing })}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("bidStrategy")}</p>
                    {(campaign as any).bid_strategy ? (
                      <p className="text-sm text-foreground-muted font-medium">
                        {String((campaign as any).bid_strategy).replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())}
                      </p>
                    ) : (
                      <>
                        <p className="text-sm text-foreground-muted font-medium">{t("lowestCost")}</p>
                        <p className="text-[11px] text-foreground-muted mt-0.5">{t("metaDefaultNoBidCap")}</p>
                      </>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("budget")}</p>
                    {budgetDaily
                      ? <p className="text-sm text-foreground-muted font-medium">{t.rich("amountPerDay", { amount: () => <Money value={budgetDaily} currency={campaign.budget_currency} fallback={<>{currency} {budgetDaily.toLocaleString()}</>} /> })}</p>
                      : budgetTotal
                      ? <p className="text-sm text-foreground-muted font-medium">{t.rich("amountTotal", { amount: () => <Money value={budgetTotal} currency={campaign.budget_currency} fallback={<>{currency} {budgetTotal.toLocaleString()}</>} /> })}</p>
                      : <p className="text-sm text-foreground-muted">{t("notSet")}</p>}
                    {metaAdsetId && (budgetDaily || budgetTotal) && (
                      <div className="mt-2">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1 px-2 py-1 bg-surface border border-border rounded-lg">
                            <span className="text-[11px] text-foreground-muted">{currency}</span>
                            <input type="number" min="0" step="0.01" value={budgetInput}
                              onChange={e => { setBudgetInput(e.target.value); setBudgetMsg(null); }}
                              aria-label={budgetDaily ? t("dailyBudget") : t("lifetimeBudget")}
                              className="w-24 bg-transparent text-sm text-foreground outline-none" />
                            <span className="text-[11px] text-foreground-muted">{budgetDaily ? t("perDayUnit") : t("totalUnit")}</span>
                          </div>
                          <button
                            onClick={updateBudgetOnMeta}
                            disabled={budgetSyncing || !budgetInput || parseFloat(budgetInput) === (budgetDaily ?? budgetTotal)}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-hover hover:bg-surface-hover border border-border text-foreground-muted text-xs font-semibold rounded-lg transition-all disabled:opacity-50"
                          >
                            {budgetSyncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <DollarSign className="w-3 h-3" />}
                            {t("updateBudgetOnMeta")}
                          </button>
                        </div>
                        {budgetMsg && (
                          <p className={`text-[11px] mt-1.5 flex items-center gap-1 ${budgetMsg.ok ? "text-success-text" : "text-error-text"}`}>
                            {budgetMsg.ok ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                            {budgetMsg.text}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("startDate")}</p>
                    <p className="text-sm text-foreground-muted">{fmt(campaign.start_at, lf.date)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("endDate")}</p>
                    <p className="text-sm text-foreground-muted">{fmt(campaign.end_at, lf.date)}</p>
                  </div>
                </div>

                {/* Meta IDs */}
                {(metaCampaignId || metaAdsetId) && (
                  <div className="mt-6 flex flex-wrap gap-3">
                    {metaCampaignId && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-border rounded-lg text-[11px] text-foreground-muted font-mono">
                        <span className="text-foreground-muted">{t("campaignIdLabel")}</span> {metaCampaignId}
                      </span>
                    )}
                    {metaAdsetId && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-border rounded-lg text-[11px] text-foreground-muted font-mono">
                        <span className="text-foreground-muted">{t("adSetIdLabel")}</span> {metaAdsetId}
                      </span>
                    )}
                  </div>
                )}
              </section>

              <div className="border-t border-border/60" />

              {/* Targeting */}
              <section>
                <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("targeting")}</p>
                <div className="space-y-4">
                  {/* Age & Gender */}
                  <div className="grid grid-cols-3 gap-x-12">
                    <div>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("ageRange")}</p>
                      <p className="text-sm text-foreground-muted">{String(targeting?.age_min ?? 18)}–{String(targeting?.age_max ?? 65)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("gender")}</p>
                      <p className="text-sm text-foreground-muted capitalize">
                        {!targeting?.gender || targeting.gender === "ALL" ? t("allGenders") : String(targeting.gender)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-1">{t("advantageAudience")}</p>
                      <p className="text-sm text-foreground-muted">
                        {(targeting?.age_min != null || (targeting?.geography as any[])?.length > 0 || (targeting?.interests as any[])?.length > 0)
                          ? t("manualCustomTargeting")
                          : t("notConfigured")}
                      </p>
                    </div>
                  </div>

                  {/* Geography */}
                  {geo.length > 0 && (
                    <div>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-2">{t("locations")}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {geo.map((g: any, i: number) => {
                          const label = typeof g === "object" ? (g.display_name || g.key || JSON.stringify(g)) : String(g);
                          return <span key={i} className="px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground-muted">{label}</span>;
                        })}
                      </div>
                    </div>
                  )}

                  {/* Interests */}
                  {interests.length > 0 && (
                    <div>
                      <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-widest mb-2">{t("interests")}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {interests.map((t: any, i: number) => {
                          const label = typeof t === "object" ? (t.name || t.id || JSON.stringify(t)) : String(t);
                          return <span key={i} className="px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground-muted">{label}</span>;
                        })}
                      </div>
                    </div>
                  )}

                  {geo.length === 0 && interests.length === 0 && (
                    <p className="text-sm text-foreground-muted">{t("worldwideAllAudiences")}</p>
                  )}
                </div>
              </section>

              <div className="border-t border-border/60" />

              {/* Status */}
              <section>
                <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-4">{t("verifyColStatus")}</p>
                <div className="flex items-center gap-3">
                  <span className={`w-2 h-2 rounded-full ${campaign.status === "ACTIVE" ? "bg-success-text" : "bg-zinc-500"}`} />
                  <p className="text-sm text-foreground-muted font-medium capitalize">{statusText(campaign.status).toLowerCase()}</p>
                  <span className="text-foreground-muted text-xs">{t("adSetPausedUntilActivated")}</span>
                </div>
              </section>
            </div>
          );
        })()}

        {/* ════ ADS ════ */}
        {tab === "ads" && (
          boosts.length === 0 ? (
            <div className="py-20 flex flex-col items-center text-center">
              <p className="text-foreground-muted font-semibold mb-1">{t("noAdsYet")}</p>
              <p className="text-foreground-muted text-sm">{t("noAdsYetHint")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              {(() => {
                const hasAdConvData = adInsights.some(ai => (ai.purchases || 0) + (ai.leads || 0) + (ai.add_to_cart || 0) > 0);
                const adHeaders = ["AD", "STATUS", "AD SET NAME", "MAIN RESULT", "COST PER RESULT", "AMOUNT SPENT", "IMPR", "CTR", "CPM", "CPC", "FREQ",
                  ...(hasAdConvData ? ["CONV.", "COST/CONV."] : [])];
                const adHeaderLabels: Record<string, string> = {
                  "AD": t("colAd"), "STATUS": t("colStatus"), "AD SET NAME": t("colAdSetName"), "MAIN RESULT": t("kpiMainResult"),
                  "COST PER RESULT": t("colCostPerResult"), "AMOUNT SPENT": t("colAmountSpent"), "IMPR": t("colImpr"), "CTR": t("kpiCtr"),
                  "CPM": t("kpiCpm"), "CPC": t("kpiCpc"), "FREQ": t("colFreq"), "CONV.": t("colConv"), "COST/CONV.": t("colCostPerConv"),
                };
              return (
              <table className="w-full text-sm" style={{ minWidth: hasAdConvData ? 1260 : 1100 }}>
                <thead>
                  <tr className="border-b border-border">
                    {adHeaders.map(h => (
                      <th key={h} className={`px-4 py-3 text-[10px] font-bold text-foreground-muted uppercase tracking-widest whitespace-nowrap ${h === "AD" ? "text-left min-w-[280px]" : "text-right"}`}>
                        {adHeaderLabels[h] ?? h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    // Match AdInsight to boost by meta_ad_id (accurate), falling back to positional index
                    const adMap = new Map<string, AdInsight>();
                    const realBoosts = boosts.filter(b => !b.id.startsWith("virtual-ad-"));
                    for (const ai of adInsights) {
                      const matched = realBoosts.find(b => b.meta_ad_id && b.meta_ad_id === ai.meta_ad_id);
                      if (matched) adMap.set(matched.id, ai);
                    }
                    // Positional fallback for boosts without meta_ad_id
                    if (adMap.size === 0) {
                      adInsights.forEach((ai, idx) => { if (realBoosts[idx]) adMap.set(realBoosts[idx].id, ai); });
                    }
                    return boosts.map((b, i) => {
                    const adI = adMap.get(b.id);

                    const bSpend  = adI ? Number(adI.spend)       : (b.spend_recorded || 0);
                    const bClicks = adI ? Number(adI.clicks)       : (b.clicks || 0);
                    const bImpr   = adI ? Number(adI.impressions)  : (b.impressions || 0);
                    const bCpm    = adI ? Number(adI.cpm)          : 0;
                    const bCpc    = adI ? Number(adI.cpc)          : 0;
                    const bCtr    = adI ? Number(adI.ctr)          : 0;
                    const bFreq   = adI ? Number(adI.frequency)    : 0;
                    const cpr = bClicks > 0 && bSpend > 0 ? (bSpend / bClicks).toFixed(2) : null;
                    const isAdActive = ["ACTIVE"].includes(b.status) && !campaignEnded;
                    return (
                      <tr key={b.id}
                        className={`border-b border-border/40 transition-colors ${
                          isAdActive ? "bg-warning-text/3 hover:bg-warning-text/5" : "hover:bg-surface/40"
                        } ${i < boosts.length - 1 ? "" : "border-b-0"}`}>

                        {/* AD */}
                        <td className="px-4 py-4 min-w-[280px]">
                          <div className="flex items-start gap-3">
                            {b.ad_image_url ? (
                              <Image src={b.ad_image_url} alt={t("adCreativeAlt")} width={64} height={48} className="w-16 h-12 object-cover rounded shrink-0 bg-surface-hover" unoptimized />
                            ) : (
                              <div className="w-16 h-12 bg-surface-hover rounded shrink-0 flex items-center justify-center text-foreground-muted text-xs">{t("noImg")}</div>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-foreground truncate">{b.ad_headline || t("adTypeHeadline", { type: b.boost_type.replace(/_/g, " ") })}</p>
                              {b.ad_body && <p className="text-[11px] text-foreground-muted line-clamp-2 mt-0.5">{b.ad_body}</p>}
                              <p className="text-[10px] text-foreground-muted mt-1 flex items-center gap-1">
                                <span>📷</span>
                                {b.boost_type === "POST" ? t("boostTypePost") :
                                 b.boost_type === "IMAGE_AD" ? t("boostTypeImageAd") :
                                 b.boost_type === "VIDEO_AD" ? t("boostTypeVideoAd") :
                                 b.boost_type.replace(/_/g, " ").toLowerCase()}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* STATUS */}
                        <td className="px-4 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              onClick={() => handleBoostToggle(b)}
                              disabled={campaignEnded || b.id.startsWith('virtual-ad-') || togglingBoost === b.id}
                              title={campaignEnded ? t("campaignHasEnded") : b.id.startsWith('virtual-ad-') ? t("toggleAdsAfterLive") : (isAdActive ? t("pauseAd") : t("resumeAd"))}
                              style={{
                                width: 32, height: 18, borderRadius: 999,
                                background: isAdActive ? "#1877F2" : "#3f3f46",
                                position: "relative", display: "inline-block",
                                border: "none", padding: 0,
                                cursor: (campaignEnded || b.id.startsWith('virtual-ad-')) ? 'not-allowed' : 'pointer',
                                opacity: togglingBoost === b.id ? 0.6 : 1,
                                transition: "background 200ms",
                              }}
                            >
                              <span style={{
                                position: "absolute", top: 2, width: 14, height: 14,
                                borderRadius: "50%", background: "#fff",
                                boxShadow: "0 1px 2px rgba(0,0,0,0.4)",
                                transition: "transform 150ms",
                                transform: isAdActive ? "translateX(16px)" : "translateX(2px)",
                              }} />
                            </button>
                            <span className={`text-xs font-medium ${isAdActive ? "text-foreground" : "text-foreground-muted"}`}>
                              {togglingBoost === b.id ? '…' : campaignEnded ? t("statusEnded") : statusText(b.status)}
                            </span>
                          </div>
                        </td>

                        {/* AD SET NAME */}
                        <td className="px-4 py-4 text-right">
                          <p className="text-xs text-foreground-muted">{campaign.name}</p>
                          <p className="text-[10px] text-foreground-muted mt-0.5">{t("tabAdSet")}</p>
                        </td>

                        {/* MAIN RESULT */}
                        <td className="px-4 py-4 text-right">
                          {bClicks > 0 ? (
                            <><p className="text-sm text-foreground font-medium">{lf.number(bClicks)}</p>
                            <p className="text-[10px] text-foreground-muted">{t("linkClicks")}</p></>
                          ) : bImpr > 0 ? (
                            <><p className="text-sm text-foreground font-medium">{lf.number(bImpr)}</p>
                            <p className="text-[10px] text-foreground-muted">{t("optImpressions")}</p></>
                          ) : <p className="text-foreground-muted text-xs">--</p>}
                        </td>

                        {/* COST PER RESULT */}
                        <td className="px-4 py-4 text-right">
                          {cpr ? (
                            <><p className="text-sm text-foreground"><Money value={cpr} currency={campaign.budget_currency} fallback={`$${cpr}`} /></p>
                            <p className="text-[10px] text-foreground-muted">{t("perLinkClick")}</p></>
                          ) : <p className="text-foreground-muted text-xs">--</p>}
                        </td>

                        {/* AMOUNT SPENT */}
                        <td className="px-4 py-4 text-right">
                          <p className="text-sm text-foreground"><Money value={bSpend} currency={campaign.budget_currency} fallback={`$${bSpend.toFixed(2)}`} /></p>
                          {b.budget_daily && bSpend > 0 && b.budget_total && b.budget_total > 0 && (
                            <p className="text-[10px] text-foreground-muted mt-0.5">
                              {t("pctOfBudget", { pct: String(Math.round((bSpend / b.budget_total) * 100)) })}
                            </p>
                          )}
                        </td>

                        {/* IMPR / CTR / CPM / CPC / FREQ */}
                        <td className="px-4 py-4 text-right"><p className="text-xs text-foreground-muted">{bImpr > 0 ? lf.number(bImpr) : "--"}</p></td>
                        <td className="px-4 py-4 text-right"><p className="text-xs text-foreground-muted">{bCtr > 0 ? `${Number(bCtr).toFixed(2)}%` : "--"}</p></td>
                        <td className="px-4 py-4 text-right"><p className="text-xs text-foreground-muted">{bCpm > 0 ? <Money value={bCpm} currency={campaign.budget_currency} fallback={`${sym}${Number(bCpm).toFixed(2)}`} compact /> : "--"}</p></td>
                        <td className="px-4 py-4 text-right"><p className="text-xs text-foreground-muted">{bCpc > 0 ? <Money value={bCpc} currency={campaign.budget_currency} fallback={`${sym}${Number(bCpc).toFixed(2)}`} compact /> : "--"}</p></td>
                        <td className="px-4 py-4 text-right"><p className="text-xs text-foreground-muted">{bFreq > 0 ? Number(bFreq).toFixed(2) : "--"}</p></td>

                        {/* CONV / COST PER CONV — only rendered when campaign has pixel data */}
                        {hasAdConvData && (() => {
                          const bConv = (adI?.purchases || 0) + (adI?.leads || 0) + (adI?.add_to_cart || 0);
                          const bCostConv = bConv > 0 && bSpend > 0 ? bSpend / bConv : null;
                          return (
                            <>
                              <td className="px-4 py-4 text-right">
                                {bConv > 0 ? (
                                  <><p className="text-xs text-foreground font-medium">{bConv}</p>
                                  <p className="text-[10px] text-foreground-muted">
                                    {[
                                      (adI?.purchases || 0) > 0 ? t("convBuyShort", { n: `${adI?.purchases}` }) : null,
                                      (adI?.leads || 0) > 0 ? t("convLeadShort", { n: `${adI?.leads}` }) : null,
                                      (adI?.add_to_cart || 0) > 0 ? t("convCartShort", { n: `${adI?.add_to_cart}` }) : null,
                                    ].filter(Boolean).join(" · ")}
                                  </p></>
                                ) : <p className="text-foreground-muted text-xs">--</p>}
                              </td>
                              <td className="px-4 py-4 text-right">
                                {bCostConv != null ? (
                                  <p className="text-xs text-foreground"><Money value={bCostConv} currency={campaign.budget_currency} fallback={`$${bCostConv.toFixed(2)}`} /></p>
                                ) : <p className="text-foreground-muted text-xs">--</p>}
                              </td>
                            </>
                          );
                        })()}
                      </tr>
                    );
                  });
                  })()}
                </tbody>
              </table>
              );})()}
            </div>
          )
        )}
        {/* ════ AUDIENCE ════ */}
        {tab === "audience" && (() => {
          const hasAgeData  = (breakdown?.by_age_gender.length ?? 0) > 0;
          const hasPlacData = (breakdown?.by_placement.length  ?? 0) > 0;
          const hasAny      = hasAgeData || hasPlacData;

          // Derive platform + device rollups from placement rows
          const platMap: Record<string, { impressions: number; clicks: number; spend: number }> = {};
          const devMap:  Record<string, { impressions: number; clicks: number; spend: number }> = {};
          for (const row of (breakdown?.by_placement ?? [])) {
            const plat = row.publisher_platform || t("unknown");
            const dev  = row.impression_device  || "Unknown";
            if (!platMap[plat]) platMap[plat] = { impressions: 0, clicks: 0, spend: 0 };
            platMap[plat].impressions += row.impressions;
            platMap[plat].clicks      += row.clicks;
            platMap[plat].spend       += row.spend;
            if (!devMap[dev]) devMap[dev] = { impressions: 0, clicks: 0, spend: 0 };
            devMap[dev].impressions   += row.impressions;
            devMap[dev].clicks        += row.clicks;
            devMap[dev].spend         += row.spend;
          }
          const platRows = Object.entries(platMap).map(([k, v]) => ({ label: k, ...v })).sort((a,b) => b.impressions - a.impressions);
          const devRows  = Object.entries(devMap).map(([k, v]) => ({ label: k, ...v })).sort((a,b) => b.impressions - a.impressions);

          // Totals
          const totalImpr  = (breakdown?.by_age_gender ?? []).reduce((s, r) => s + r.impressions, 0);
          const totalReach = (breakdown?.by_age_gender ?? []).reduce((s, r) => s + r.reach, 0);
          const totalClicks= (breakdown?.by_age_gender ?? []).reduce((s, r) => s + r.clicks, 0);
          const totalSpend = (breakdown?.by_age_gender ?? []).reduce((s, r) => s + r.spend, 0);
          const colLabels: Record<string, string> = {
            Segment: t("colSegment"), Impressions: t("optImpressions"), Reach: t("optReach"), Clicks: t("colClicks"),
            CTR: t("kpiCtr"), CPC: t("kpiCpc"), Spend: t("colSpend"), Placement: t("colPlacement"),
            Position: t("colPosition"), Platform: t("colPlatform"),
          };

          return (
            <div className="space-y-8 max-w-4xl">
              {!hasAny ? (
                <div className="py-16 flex flex-col items-center text-center gap-3">
                  <TrendingUp className="w-8 h-8 text-foreground-muted" />
                  <p className="text-foreground-muted font-semibold">{t("noDeliveryDataYet")}</p>
                  <p className="text-sm text-foreground-muted max-w-sm">
                    {t("noDeliveryDataHint")}
                  </p>
                </div>
              ) : (
                <>
                  {/* KPI summary row */}
                  {hasAgeData && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {([
                        { label: t("optImpressions"), value: lf.number(totalImpr) },
                        { label: t("optReach"),       value: lf.number(totalReach) },
                        { label: t("colClicks"),      value: lf.number(totalClicks) },
                        { label: t("colSpend"),       value: <Money value={totalSpend} currency={campaign.budget_currency} fallback={`${sym}${totalSpend.toFixed(2)}`} compact /> },
                      ] as { label: string; value: ReactNode }[]).map(k => (
                        <div key={k.label} className="bg-surface-raised/60 rounded-xl p-3 text-center">
                          <p className="text-[10px] font-semibold uppercase tracking-widest text-foreground-muted mb-1">{k.label}</p>
                          <p className="text-lg font-bold text-foreground">{k.value}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Age / Gender */}
                  {hasAgeData && (
                    <section>
                      <div className="flex items-center gap-2 mb-4">
                        <Users className="w-4 h-4 text-foreground-muted" />
                        <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest">{t("ageAndGender")}</p>
                      </div>
                      <div className="space-y-2.5">
                        {breakdown!.by_age_gender.map((row, i) => {
                          const maxImpr = Math.max(...breakdown!.by_age_gender.map(r => r.impressions), 1);
                          const pct     = Math.round((row.impressions / maxImpr) * 100);
                          const isMale  = row.gender?.toLowerCase() === "male";
                          const ctr     = row.impressions > 0 ? ((row.clicks / row.impressions) * 100).toFixed(2) : "0.00";
                          return (
                            <div key={i} className="flex items-center gap-3">
                              <div className="w-28 shrink-0 text-xs text-foreground-muted font-medium text-right">
                                {row.age ?? "—"} · {row.gender ? row.gender.charAt(0).toUpperCase() + row.gender.slice(1).toLowerCase() : "—"}
                              </div>
                              <div className="flex-1 h-5 bg-surface-hover rounded-full overflow-hidden">
                                <div className={`h-full rounded-full transition-all ${isMale ? "bg-blue-500/70" : "bg-pink-400/70"}`}
                                  style={{ width: `${pct}%` }} />
                              </div>
                              <div className="w-52 shrink-0 text-xs text-foreground-muted text-right">
                                {t("ageGenderRowSummary", { impr: lf.number(row.impressions), ctr, spend: moneyText(row.spend, `$${Number(row.spend).toFixed(2)}`) })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex gap-4 mt-2 ml-[7.5rem] text-[10px] text-foreground-muted">
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500/70 inline-block"/>{t("legendMale")}</span>
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-pink-400/70 inline-block"/>{t("legendFemaleOther")}</span>
                      </div>
                    </section>
                  )}

                  {/* Platform + Device side by side */}
                  {hasPlacData && (
                    <>
                      <div className="border-t border-border/60" />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">

                        {/* Platform */}
                        <section>
                          <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-3">{t("colPlatform")}</p>
                          <div className="space-y-2.5">
                            {platRows.map((row, i) => {
                              const max = Math.max(...platRows.map(r => r.impressions), 1);
                              const pct = Math.round((row.impressions / max) * 100);
                              return (
                                <div key={i} className="flex items-center gap-3">
                                  <div className="w-20 shrink-0 text-xs text-foreground-muted font-medium capitalize text-right">{row.label}</div>
                                  <div className="flex-1 h-4 bg-surface-hover rounded-full overflow-hidden">
                                    <div className="h-full rounded-full bg-[#1877F2]/60 transition-all" style={{ width: `${pct}%` }} />
                                  </div>
                                  <div className="w-20 shrink-0 text-xs text-foreground-muted text-right">{lf.number(row.impressions)}</div>
                                </div>
                              );
                            })}
                          </div>
                        </section>

                        {/* Device */}
                        <section>
                          <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-3">{t("device")}</p>
                          <div className="space-y-2.5">
                            {devRows.map((row, i) => {
                              const max = Math.max(...devRows.map(r => r.impressions), 1);
                              const pct = Math.round((row.impressions / max) * 100);
                              return (
                                <div key={i} className="flex items-center gap-3">
                                  <div className="w-24 shrink-0 text-xs text-foreground-muted font-medium text-right truncate" title={fmtDevice(row.label, tr)}>{fmtDevice(row.label, tr)}</div>
                                  <div className="flex-1 h-4 bg-surface-hover rounded-full overflow-hidden">
                                    <div className="h-full rounded-full bg-purple-500/60 transition-all" style={{ width: `${pct}%` }} />
                                  </div>
                                  <div className="w-20 shrink-0 text-xs text-foreground-muted text-right">{lf.number(row.impressions)}</div>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      </div>
                    </>
                  )}

                  {/* Age & Gender full table */}
                  {hasAgeData && (
                    <>
                      <div className="border-t border-border/60" />
                      <section>
                        <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-3">{t("ageAndGenderDetail")}</p>
                        <div className="border border-border rounded-xl overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-border bg-card">
                                {["Segment","Impressions","Reach","Clicks","CTR","Spend"].map(h => (
                                  <th key={h} className={`px-4 py-2.5 text-[10px] font-bold text-foreground-muted uppercase tracking-widest ${h === "Segment" ? "text-left" : "text-right"}`}>{colLabels[h] ?? h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {breakdown!.by_age_gender.map((row, i) => {
                                const rowCtr = row.ctr != null
                                  ? Number(row.ctr).toFixed(2)
                                  : row.impressions > 0 ? ((row.clicks / row.impressions) * 100).toFixed(2) : "0.00";
                                return (
                                  <tr key={`ag-${i}`} className="hover:bg-surface/30 transition-colors">
                                    <td className="px-4 py-2.5 text-foreground-muted capitalize">
                                      {row.age ?? "—"} · {row.gender ? row.gender.charAt(0).toUpperCase() + row.gender.slice(1).toLowerCase() : "—"}
                                    </td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.impressions)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.reach)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.clicks)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{rowCtr}%</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted"><Money value={row.spend} currency={campaign.budget_currency} fallback={`$${Number(row.spend).toFixed(2)}`} /></td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  )}

                  {/* Placement breakdown table with CTR + CPC from Meta */}
                  {hasPlacData && (
                    <>
                      <div className="border-t border-border/60" />
                      <section>
                        <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-3">{t("placementDetail")}</p>
                        <div className="border border-border rounded-xl overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-border bg-card">
                                {["Placement","Impressions","Reach","Clicks","CTR","CPC","Spend"].map(h => (
                                  <th key={h} className={`px-4 py-2.5 text-[10px] font-bold text-foreground-muted uppercase tracking-widest ${h === "Placement" ? "text-left" : "text-right"}`}>{colLabels[h] ?? h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {breakdown!.by_placement.map((row, i) => {
                                const rowCtr = row.ctr != null
                                  ? Number(row.ctr).toFixed(2)
                                  : row.impressions > 0 ? ((row.clicks / row.impressions) * 100).toFixed(2) : "0.00";
                                const rowCpc = row.cpc != null
                                  ? Number(row.cpc).toFixed(2)
                                  : row.clicks > 0 ? (row.spend / row.clicks).toFixed(2) : null;
                                const platform = row.publisher_platform ? row.publisher_platform.charAt(0).toUpperCase() + row.publisher_platform.slice(1).toLowerCase() : t("unknown");
                                const device   = row.impression_device ? ` · ${row.impression_device.replace(/_/g, " ")}` : "";
                                return (
                                  <tr key={`pl-${i}`} className="hover:bg-surface/30 transition-colors">
                                    <td className="px-4 py-2.5 text-foreground-muted">{platform}{device}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.impressions)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.reach)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.clicks)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{rowCtr}%</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{rowCpc ? <Money value={rowCpc} currency={campaign.budget_currency} fallback={`${sym}${rowCpc}`} compact /> : "--"}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted"><Money value={row.spend} currency={campaign.budget_currency} fallback={`$${Number(row.spend).toFixed(2)}`} /></td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  )}

                  {/* Ad Position Breakdown — Feed vs Story vs Reels */}
                  {(breakdown?.by_position?.length ?? 0) > 0 && (
                    <>
                      <div className="border-t border-border/60" />
                      <section>
                        <p className="text-xs font-bold text-foreground-muted uppercase tracking-widest mb-3">{t("adPositionHeading")}</p>
                        <div className="border border-border rounded-xl overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-border bg-card">
                                {["Position","Platform","Impressions","Reach","Clicks","CTR","CPC","Spend"].map(h => (
                                  <th key={h} className={`px-4 py-2.5 text-[10px] font-bold text-foreground-muted uppercase tracking-widest ${h === "Position" ? "text-left" : "text-right"}`}>{colLabels[h] ?? h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {(breakdown!.by_position ?? []).sort((a, b) => b.impressions - a.impressions).map((row: any, i: number) => {
                                const rowCtr = row.ctr != null
                                  ? Number(row.ctr).toFixed(2)
                                  : row.impressions > 0 ? ((row.clicks / row.impressions) * 100).toFixed(2) : "0.00";
                                const rowCpc = row.cpc != null
                                  ? Number(row.cpc).toFixed(2)
                                  : row.clicks > 0 ? (row.spend / row.clicks).toFixed(2) : null;
                                const posLabel = !row.platform_position ? t("positionFeed") : (row.platform_position as string)
                                  .replace(/_/g, " ")
                                  .replace(/\b\w/g, (c: string) => c.toUpperCase());
                                const platLabel = (row.publisher_platform || "")
                                  .charAt(0).toUpperCase() + (row.publisher_platform || "").slice(1).toLowerCase();
                                return (
                                  <tr key={`pos-${i}`} className="hover:bg-surface/30 transition-colors">
                                    <td className="px-4 py-2.5 text-foreground-muted font-medium">{posLabel}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{platLabel}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.impressions)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.reach)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{lf.number(row.clicks)}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{rowCtr}%</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted">{rowCpc ? <Money value={rowCpc} currency={campaign.budget_currency} fallback={`${sym}${rowCpc}`} compact /> : "--"}</td>
                                    <td className="px-4 py-2.5 text-right text-foreground-muted"><Money value={row.spend} currency={campaign.budget_currency} fallback={`$${Number(row.spend).toFixed(2)}`} /></td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  )}
                </>
              )}
            </div>
          );
        })()}
      </div>

      {menu && <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} />}
      <ConfirmActionModal
        open={confirmDelete}
        variant="danger"
        title={t("deleteCampaignConfirmTitle")}
        message={t("deleteCampaignConfirmMessage")}
        confirmLabel={t("delete")}
        onConfirm={confirmDeleteCampaign}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
