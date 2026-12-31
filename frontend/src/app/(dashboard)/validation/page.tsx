"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  RefreshCcw, AlertCircle, Clock, CheckCircle2, Ban,
  Search, Play, Eye, RotateCcw, ShieldAlert,
  Layers, X, MessageSquare, Send, Zap, Image,
  FileText, AlertTriangle, Shield, ArrowRight,
  User, Calendar
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { api } from "@/lib/api";

// ——— Types —————————————————————————————————————————————————————————————————————

interface ValidationItem {
  id: string;
  tenant_id: string;
  source_module: string;
  source_entity_id: string;
  item_type: string;
  title: string;
  campaign?: string;
  platform?: string;
  content_snapshot: Record<string, unknown>;
  validation_status: string;
  highest_severity: string;
  failed_rule_count: number;
  warning_count: number;
  blocked_rule_count: number;
  manual_check_count: number;
  source_grounding_status: string;
  assigned_validator?: string;
  risk_level: string;
  validation_score?: number;
  due_at?: string;
  submitted_by?: string;
  submitter_name?: string;
  submitter_role?: string;
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

interface ValidationStats {
  pending_validation?: number;
  pending?: number;
  passed: number;
  warnings: number;
  failed: number;
  blocked: number;
  needs_revision?: number;
  escalation_required: number;
}

interface RuleResult {
  id: string;
  rule_name: string;
  rule_category: string;
  result: string;
  severity: string;
  explanation: string;
  override_eligible: boolean;
  manual_check_required: boolean;
}

interface ValidatorNote {
  id: string;
  note_body: string;
  created_by: string;
  created_at: string;
}

interface TimelineEntry {
  id: string;
  action: string;
  performed_by: string;
  performed_at: string;
}

// ——— Config Maps ———————————————————————————————————————————————————————————————

const STATUS_CONFIG: Record<string, { label: string; labelKey?: string; color: string; icon: React.ReactNode }> = {
  PENDING_VALIDATION:    { label: "Pending",          labelKey: "statusPending", color: "bg-blue-500/15 text-blue-300 border-blue-500/25",       icon: <Clock className="w-3 h-3" /> },
  IN_VALIDATION:         { label: "Validating",        labelKey: "statusValidating", color: "bg-info-text/15 text-info-text border-info-border/25", icon: <RefreshCcw className="w-3 h-3 animate-spin" /> },
  PASSED:                { label: "Passed",            labelKey: "statusPassed", color: "bg-success-text/15 text-success-text border-success-border/25", icon: <CheckCircle2 className="w-3 h-3" /> },
  WARNING:               { label: "Warning",           labelKey: "statusWarning", color: "bg-warning-text/15 text-warning-text border-warning-border/25",    icon: <AlertTriangle className="w-3 h-3" /> },
  FAILED:                { label: "Failed",            labelKey: "statusFailed", color: "bg-error-text/15 text-error-text border-error-border/25",       icon: <AlertCircle className="w-3 h-3" /> },
  BLOCKED:               { label: "Blocked",           labelKey: "statusBlocked", color: "bg-red-600/15 text-red-400 border-red-600/25",          icon: <Ban className="w-3 h-3" /> },
  NEEDS_REVISION:        { label: "Returned",          labelKey: "statusReturned", color: "bg-orange-500/15 text-orange-300 border-orange-500/25", icon: <RotateCcw className="w-3 h-3" /> },
  MANUAL_CHECK_REQUIRED: { label: "In Review Queue",   labelKey: "statusInReviewQueue", color: "bg-warning-text/15 text-warning-text border-warning-border/25",    icon: <Layers className="w-3 h-3" /> },
  ESCALATION_REQUIRED:   { label: "Escalated",         labelKey: "statusEscalated", color: "bg-red-500/15 text-red-400 border-red-500/25",          icon: <AlertCircle className="w-3 h-3" /> },
  COMPLETED:             { label: "Completed",         labelKey: "statusCompleted", color: "bg-success-text/15 text-success-text border-success-border/25", icon: <CheckCircle2 className="w-3 h-3" /> },
  PASSED_WITH_OVERRIDE:  { label: "Passed (Override)", labelKey: "statusPassedOverride", color: "bg-teal-500/15 text-teal-300 border-teal-500/25",       icon: <Shield className="w-3 h-3" /> },
};

const RISK_CONFIG: Record<string, { badge: string }> = {
  LOW:      { badge: "bg-success-text/10 text-success-text border-success-border/20" },
  MEDIUM:   { badge: "bg-warning-text/10 text-warning-text border-warning-border/20" },
  HIGH:     { badge: "bg-orange-500/10 text-orange-400 border-orange-500/20" },
  CRITICAL: { badge: "bg-red-500/10 text-red-400 border-red-500/20" },
};

const VALIDATION_TABS = [
  { key: "queue",    label: "Pending",  labelKey: "tabPending", desc: "Awaiting automated scan" },
  { key: "passed",   label: "Passed",   labelKey: "tabPassed", desc: "Auto-approved & safe" },
  { key: "rejected", label: "Flagged",  labelKey: "tabFlagged", desc: "Blocked / In review queue" },
];

const ITEM_TYPE_ICONS: Record<string, React.ReactNode> = {
  "Social Post":     <MessageSquare className="w-3.5 h-3.5" />,
  "Campaign Asset":  <Layers className="w-3.5 h-3.5" />,
  "Inbox Reply":     <Send className="w-3.5 h-3.5" />,
  "Agent Action":    <Zap className="w-3.5 h-3.5" />,
  "Workflow Output": <Play className="w-3.5 h-3.5" />,
  // eslint-disable-next-line jsx-a11y/alt-text
  "campaign_asset":  <Image className="w-3.5 h-3.5" />,
};

function formatDate(dateStr?: string, locale: string = "en-US"): string {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
}

function formatShortDate(dateStr?: string, locale: string = "en-US"): string {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

// Returns a message key + value for the "validation" namespace; "—" when no date.
function formatRelativeTime(dateStr?: string): { key: string; n?: string } | "—" {
  if (!dateStr) return "—";
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return { key: "daysAgo", n: String(days) };
  if (hours > 0) return { key: "hoursAgo", n: String(hours) };
  if (mins > 0) return { key: "minutesAgo", n: String(mins) };
  return { key: "justNow" };
}

// ——— Main Component ————————————————————————————————————————————————————————————

export default function ValidationDeskPage() {
  const t = useTranslations("validation");
  const locale = useLocale();
  const [items, setItems] = useState<ValidationItem[]>([]);
  const [stats, setStats] = useState<ValidationStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<ValidationItem | null>(null);
  const [activeTab, setActiveTab] = useState("queue");
  const [searchQuery, setSearchQuery] = useState("");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [activeMediaIdx, setActiveMediaIdx] = useState(0);

  // Details data
  const [ruleResults, setRuleResults] = useState<RuleResult[]>([]);
  const [notes, setNotes] = useState<ValidatorNote[]>([]);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [showReturnDrawer, setShowReturnDrawer] = useState(false);
  const [feedbackText, setFeedbackText] = useState("");

  const initialSelectDone = useRef(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [itemsRes, statsRes] = await Promise.all([
        api.get("/api/v1/validation/items"),
        api.get("/api/v1/validation/stats"),
      ]);
      if (itemsRes.success) {
        const validationItems = (itemsRes.data || []) as ValidationItem[];
        setItems(validationItems);
        if (validationItems.length > 0 && !initialSelectDone.current) {
          initialSelectDone.current = true;
          setSelectedItem(validationItems[0]);
        }
      }
      if (statsRes.success) setStats(statsRes.data as ValidationStats);
    } catch {
      setError(t("loadError"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const fetchItemDetails = useCallback(async (itemId: string) => {
    try {
      const [runsRes, notesRes, timelineRes] = await Promise.all([
        api.get(`/api/v1/validation/items/${itemId}/runs`),
        api.get(`/api/v1/validation/items/${itemId}/notes`),
        api.get(`/api/v1/validation/items/${itemId}/audit-log`),
      ]);
      if (runsRes.success && runsRes.data?.length > 0) {
        const rulesRes = await api.get(`/api/v1/validation/items/${itemId}/rule-history`);
        if (rulesRes.success) setRuleResults((rulesRes.data || []) as RuleResult[]);
      } else {
        setRuleResults([]);
      }
      if (notesRes.success) setNotes((notesRes.data || []) as ValidatorNote[]);
      if (timelineRes.success) setTimeline((timelineRes.data || []) as TimelineEntry[]);
    } catch {
      // silent
    }
  }, []);

  const handleSelectItem = (item: ValidationItem) => {
    setSelectedItem(item);
    setMessage(null);
    setShowReturnDrawer(false);
    setFeedbackText("");
    setActiveMediaIdx(0);
    fetchItemDetails(item.id);
  };

  const handleRunChecks = async () => {
    if (!selectedItem) return;
    setActionLoading("run_validation");
    setMessage(null);
    try {
      const result = await api.post(`/api/v1/validation/items/${selectedItem.id}/run`, {});
      if (result.success) {
        setMessage({ type: "success", text: t("checksCompleted") });
        fetchData();
        fetchItemDetails(selectedItem.id);
      }
    } catch {
      setMessage({ type: "error", text: t("checksFailed") });
    } finally {
      setActionLoading(null);
    }
  };

  const handleReturnToCreator = async () => {
    if (!selectedItem || !feedbackText.trim()) return;
    setActionLoading("return_to_creator");
    setMessage(null);
    try {
      const result = await api.post(`/api/v1/validation/items/${selectedItem.id}/return-to-creator`, { note: feedbackText });
      if (result.success) {
        setMessage({ type: "success", text: t("returnedToCreator") });
        setFeedbackText("");
        setShowReturnDrawer(false);
        fetchData();
        fetchItemDetails(selectedItem.id);
      }
    } catch {
      setMessage({ type: "error", text: t("returnFailed") });
    } finally {
      setActionLoading(null);
    }
  };

  const filteredItems = items.filter(item => {
    if (activeTab === "queue")    return item.validation_status === "PENDING_VALIDATION" || item.validation_status === "IN_VALIDATION";
    if (activeTab === "passed")   return item.validation_status === "PASSED" || item.validation_status === "COMPLETED" || item.validation_status === "PASSED_WITH_OVERRIDE";
    if (activeTab === "rejected") return item.validation_status === "FAILED" || item.validation_status === "BLOCKED" || item.validation_status === "NEEDS_REVISION" || item.validation_status === "MANUAL_CHECK_REQUIRED";
    return true;
  }).filter(item => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return item.title.toLowerCase().includes(q) || (item.campaign || "").toLowerCase().includes(q) || (item.platform || "").toLowerCase().includes(q);
  });

  const sortedItems = [...filteredItems].sort((a, b) => {
    const riskOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    const aRisk = riskOrder[a.risk_level as keyof typeof riskOrder] ?? 99;
    const bRisk = riskOrder[b.risk_level as keyof typeof riskOrder] ?? 99;
    if (aRisk !== bRisk) return aRisk - bRisk;
    return new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime();
  });

  const tabCounts = {
    queue:    items.filter(i => i.validation_status === "PENDING_VALIDATION" || i.validation_status === "IN_VALIDATION").length,
    passed:   items.filter(i => i.validation_status === "PASSED" || i.validation_status === "COMPLETED" || i.validation_status === "PASSED_WITH_OVERRIDE").length,
    rejected: items.filter(i => i.validation_status === "FAILED" || i.validation_status === "BLOCKED" || i.validation_status === "NEEDS_REVISION").length,
  };

  const isRejected = !!(selectedItem && (
    selectedItem.validation_status === "FAILED" ||
    selectedItem.validation_status === "BLOCKED" ||
    selectedItem.validation_status === "NEEDS_REVISION"
  ));

  const isPassed = !!(selectedItem && (
    selectedItem.validation_status === "PASSED" ||
    selectedItem.validation_status === "COMPLETED" ||
    selectedItem.validation_status === "PASSED_WITH_OVERRIDE"
  ));

  const failedRules = ruleResults.filter(r => r.result === "FAILED" || r.result === "BLOCKED");
  const passedRules = ruleResults.filter(r => r.result === "PASSED" || r.result === "WARNING");

  // —— media derived from selected item ——
  const mediaUrls    = selectedItem?.content_snapshot?.urls as string[] | undefined;
  const mediaFt      = selectedItem?.content_snapshot?.file_type as string | undefined;
  const isImageMedia = !!(mediaFt?.startsWith("image") || mediaFt === "image");
  const isVideoMedia = !!(mediaFt?.startsWith("video") || mediaFt === "video" || mediaFt === "mixed");
  const hasMedia     = !!(mediaUrls?.length && (isImageMedia || isVideoMedia));
  const mediaCopy    = selectedItem?.content_snapshot?.copy as string | undefined;
  const mediaViolation = selectedItem?.content_snapshot?.violation_reason as string | undefined;
  const mediaScanNotes = Array.isArray(selectedItem?.content_snapshot?.scan_notes)
    ? selectedItem!.content_snapshot.scan_notes as string[]
    : [];

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 pb-16">

      {/* —— Header ———————————————————————————————————————————————————————————— */}
      <div className="mb-6 flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-7 h-7 bg-info-text/15 rounded-lg flex items-center justify-center">
              <Shield className="w-4 h-4 text-info-text" />
            </div>
            <h1 className="text-lg font-bold text-foreground">{t("title")}</h1>
          </div>
          <p className="text-[11px] text-foreground-muted ml-9">
            {t("subtitle")}
          </p>
        </div>
        <button
          onClick={fetchData}
          disabled={loading}
          className="p-2 bg-surface border border-border rounded-lg text-foreground-muted hover:text-foreground hover:border-border transition-all disabled:opacity-50"
        >
          <RefreshCcw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-info-text" : ""}`} />
        </button>
      </div>

      {/* —— Toast ————————————————————————————————————————————————————————————— */}
      {message && (
        <div className={`mb-4 p-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold transition-all ${
          message.type === "success"
            ? "bg-success-text/10 border border-success-border/20 text-success-text"
            : "bg-error-text/10 border border-error-border/20 text-error-text"
        }`}>
          {message.type === "success" ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          {message.text}
          <button onClick={() => setMessage(null)} className="ml-auto text-foreground-muted hover:text-foreground">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* —— Stats Row ————————————————————————————————————————————————————————— */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
          {[
            { label: "Pending Scan",  text: t("statPendingScan"), value: stats.pending ?? stats.pending_validation ?? 0, icon: <Clock className="w-4 h-4" />,        color: "text-blue-400",    bg: "bg-blue-500/10" },
            { label: "Auto-Passed",   text: t("statAutoPassed"), value: stats.passed,                                   icon: <CheckCircle2 className="w-4 h-4" />,  color: "text-success-text", bg: "bg-success-text/10" },
            { label: "Blocked",       text: t("statBlocked"), value: stats.blocked,                                   icon: <Ban className="w-4 h-4" />,           color: "text-red-400",     bg: "bg-red-500/10" },
            { label: "Returned",      text: t("statReturned"), value: (stats.failed || 0) + (stats.needs_revision ?? 0), icon: <RotateCcw className="w-4 h-4" />, color: "text-orange-400",  bg: "bg-orange-500/10" },
          ].map(stat => (
            <div key={stat.label} className="bg-surface border border-border rounded-lg p-3.5 flex items-center gap-3">
              <div className={`w-9 h-9 ${stat.bg} ${stat.color} rounded-lg flex items-center justify-center shrink-0`}>{stat.icon}</div>
              <div>
                <p className="text-lg font-bold text-foreground leading-none">{stat.value}</p>
                <p className="text-[9px] text-foreground-muted font-semibold uppercase tracking-wider mt-0.5">{stat.text}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* —— AI Governance Pipeline ——————————————————————————————————————————————— */}
      <div className="mb-5 p-3.5 bg-surface border border-border rounded-xl">

        {/* Header */}
        <div className="flex items-center gap-2 mb-4">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-info-text opacity-50" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-info-text" />
          </span>
          <span className="text-[10px] font-bold uppercase tracking-widest text-foreground">{t("pipelineTitle")}</span>
          <span className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded bg-info-text/10 border border-info-border/30 text-info-text">{t("live")}</span>
        </div>

        {/* ── Mobile / Tablet: vertical stacked layout (< lg) ── */}
        <div className="lg:hidden flex flex-col items-center gap-0">

          {/* Upload */}
          <div className="flex items-center gap-2 px-3 py-2 bg-[#0a0a0a] border border-border border-l-2 border-l-white/15 rounded-xl w-full">
            <div className="w-6 h-6 bg-surface border border-border rounded-lg flex items-center justify-center shrink-0">
              <FileText className="w-3 h-3 text-foreground-muted" />
            </div>
            <div>
              <p className="text-[11px] font-bold text-foreground-muted">{t("stageUpload")}</p>
              <p className="text-[9px] text-foreground-muted/60 hidden sm:block">{t("stageUploadDesc")}</p>
            </div>
          </div>

          {/* Trunk connector: Upload → AI Scan */}
          <div className="w-px h-4 bg-gradient-to-b from-border to-info-text/30" />

          {/* AI Scan — decision node */}
          <div className="flex items-center gap-2 px-3 py-2.5 bg-info-text/10 border border-info-border/40 border-l-2 border-l-info-border rounded-xl w-full">
            <div className="w-6 h-6 bg-info-text/15 border border-info-border/40 rounded-lg flex items-center justify-center shrink-0">
              <Zap className="w-3 h-3 text-info-text" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-[11px] font-bold text-info-text">{t("stageAiScan")}</p>
                <span className="text-[7px] font-bold uppercase tracking-widest px-1 py-0.5 bg-info-text/15 border border-info-border/30 rounded text-info-text">{t("badgeAutomated")}</span>
              </div>
              <p className="text-[9px] text-info-text/60 hidden sm:block">{t("stageAiScanDesc")}</p>
            </div>
          </div>

          {/* Fork: horizontal gradient bar splits into two outcome columns */}
          <div className="relative w-full pt-4">
            {/* Horizontal bar connecting the two branches */}
            <div className="absolute top-0 left-[20%] right-[20%] h-px bg-gradient-to-r from-success-text/40 via-border to-red-500/40" />
            <div className="flex gap-2.5">

              {/* IF SAFE column */}
              <div className="flex-1 flex flex-col items-center gap-0">
                <div className="w-px h-3 bg-success-text/40" />
                <span className="text-[8px] font-bold uppercase tracking-wider text-success-text bg-success-text/10 border border-success-border/25 rounded px-2 py-0.5 mb-2.5">{t("ifSafe")}</span>
                <div className="w-px h-2 bg-success-text/30" />
                <div className="flex items-center gap-2 px-2.5 py-2 bg-success-text/10 border border-success-border/30 border-l-2 border-l-success-border rounded-xl w-full">
                  <div className="w-5 h-5 bg-success-text/15 rounded-lg flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-3 h-3 text-success-text" />
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-success-text">{t("stageVault")}</p>
                    <p className="text-[8px] text-success-text/60 hidden sm:block">{t("stageVaultDesc")}</p>
                  </div>
                </div>
              </div>

              {/* IF VIOLATIONS column */}
              <div className="flex-1 flex flex-col items-center gap-0">
                <div className="w-px h-3 bg-red-500/40" />
                <span className="text-[8px] font-bold uppercase tracking-wider text-red-400 bg-red-500/10 border border-red-500/25 rounded px-2 py-0.5 mb-2.5 text-center">{t("ifViolations")}</span>
                <div className="w-px h-2 bg-red-500/30" />
                <div className="flex items-center gap-2 px-2.5 py-2 bg-red-500/10 border border-red-500/40 border-l-2 border-l-red-500 rounded-xl w-full">
                  <div className="w-5 h-5 bg-red-500/20 rounded-lg flex items-center justify-center shrink-0">
                    <Ban className="w-3 h-3 text-red-400" />
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-red-400">{t("stageBlocked")}</p>
                    <p className="text-[8px] text-red-400/60 hidden sm:block">{t("stageBlockedDesc")}</p>
                  </div>
                </div>
                <div className="w-px h-3 bg-gradient-to-b from-red-500/40 to-warning-text/40" />
                {/* Review Queue — human node: dashed amber border */}
                <div className="flex items-center gap-2 px-2.5 py-2 bg-warning-text/10 border border-dashed border-warning-border/50 rounded-xl w-full">
                  <div className="w-5 h-5 bg-warning-text/15 rounded-lg flex items-center justify-center shrink-0">
                    <User className="w-3 h-3 text-warning-text" />
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-warning-text">{t("stageReviewQueue")}</p>
                    <span className="text-[7px] font-bold uppercase tracking-widest px-1 py-0.5 bg-warning-text/10 border border-warning-border/30 rounded text-warning-text">{t("badgeHuman")}</span>
                  </div>
                </div>
              </div>

            </div>
          </div>

        </div>

        {/* ── Desktop: horizontal branching pipeline (lg+) ── */}
        {/* Flex: trunk with right border as fork line, then two outcome rows */}
        <div className="hidden lg:flex items-stretch gap-0">

          {/* Trunk: Upload + AI Scan — right border acts as the fork line */}
          <div className="flex flex-col justify-center gap-0 pr-3 mr-3 border-r border-border shrink-0">
            <div className="flex items-center gap-2 px-3 py-2 bg-[#0a0a0a] border border-border border-l-2 border-l-white/15 rounded-xl">
              <div className="w-5 h-5 bg-surface border border-border rounded-md flex items-center justify-center shrink-0">
                <FileText className="w-2.5 h-2.5 text-foreground-muted" />
              </div>
              <p className="text-[10px] font-bold text-foreground-muted whitespace-nowrap">{t("stageUpload")}</p>
            </div>
            <div className="w-px h-3 bg-gradient-to-b from-border to-info-text/30 mx-auto" />
            <div className="flex items-center gap-2 px-3 py-2 bg-info-text/10 border border-info-border/40 border-l-2 border-l-info-border rounded-xl">
              <div className="w-5 h-5 bg-info-text/15 border border-info-border/40 rounded-md flex items-center justify-center shrink-0">
                <Zap className="w-2.5 h-2.5 text-info-text" />
              </div>
              <div className="flex items-center gap-1.5">
                <p className="text-[10px] font-bold text-info-text whitespace-nowrap">{t("stageAiScan")}</p>
                <span className="text-[7px] font-bold uppercase tracking-widest px-1 py-0.5 bg-info-text/15 border border-info-border/30 rounded text-info-text">{t("badgeAuto")}</span>
              </div>
            </div>
          </div>

          {/* Outcomes: two rows — branch labels inline, no separate fork column */}
          <div className="flex flex-col justify-between flex-1 gap-3 py-1">

            {/* Row 1: Safe path → Vault */}
            <div className="flex items-center gap-2">
              <div className="h-px w-4 bg-success-text/40 shrink-0" />
              <span className="text-[8px] font-bold uppercase tracking-wider text-success-text whitespace-nowrap shrink-0">{t("ifSafe")}</span>
              <div className="h-px w-3 bg-success-text/40 shrink-0" />
              <div className="flex items-center gap-2 px-3 py-2 bg-success-text/10 border border-success-border/30 border-l-2 border-l-success-border rounded-xl shrink-0">
                <div className="w-5 h-5 bg-success-text/15 rounded-md flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-2.5 h-2.5 text-success-text" />
                </div>
                <p className="text-[10px] font-bold text-success-text whitespace-nowrap">{t("stageVault")}</p>
              </div>
            </div>

            {/* Row 2: Violation path → Blocked → Review Queue */}
            <div className="flex items-center gap-2">
              <div className="h-px w-4 bg-red-500/40 shrink-0" />
              <span className="text-[8px] font-bold uppercase tracking-wider text-red-400 whitespace-nowrap shrink-0">{t("ifViolations")}</span>
              <div className="h-px w-3 bg-red-500/40 shrink-0" />
              <div className="flex items-center gap-2 px-3 py-2 bg-red-500/10 border border-red-500/40 border-l-2 border-l-red-500 rounded-xl shrink-0">
                <div className="w-5 h-5 bg-red-500/20 rounded-md flex items-center justify-center shrink-0">
                  <Ban className="w-2.5 h-2.5 text-red-400" />
                </div>
                <p className="text-[10px] font-bold text-red-400 whitespace-nowrap">{t("stageBlocked")}</p>
              </div>
              <div className="h-px w-5 bg-gradient-to-r from-red-500/40 to-warning-text/40 shrink-0" />
              <div className="flex items-center gap-2 px-3 py-2 bg-warning-text/10 border border-dashed border-warning-border/50 rounded-xl shrink-0">
                <div className="w-5 h-5 bg-warning-text/15 rounded-md flex items-center justify-center shrink-0">
                  <User className="w-2.5 h-2.5 text-warning-text" />
                </div>
                <div className="flex items-center gap-1.5">
                  <p className="text-[10px] font-bold text-warning-text whitespace-nowrap">{t("stageReviewQueue")}</p>
                  <span className="text-[7px] font-bold uppercase tracking-widest px-1 py-0.5 bg-warning-text/10 border border-warning-border/30 rounded text-warning-text">{t("badgeHuman")}</span>
                </div>
              </div>
            </div>

          </div>

        </div>

      </div>

      {/* —— Main 2-Panel Layout ———————————————————————————————————————————————— */}
      <div className="flex flex-col md:flex-row gap-4 md:items-start">

        {/* â•â•â• Left Panel: Item List â•â•â• */}
        <div className="w-full md:w-[290px] md:shrink-0 flex flex-col gap-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-foreground-muted" />
            <input
              type="text"
              placeholder={t("searchPlaceholder")}
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 bg-surface border border-border rounded-lg text-xs text-foreground placeholder-zinc-600 focus:outline-none focus:border-info-border/40 transition-colors"
            />
          </div>

          <div className="flex gap-1">
            {VALIDATION_TABS.map(tab => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex-1 px-2 py-1.5 text-[10px] font-bold rounded-lg transition-all relative ${
                  activeTab === tab.key
                    ? "bg-info-text/15 text-info-text border border-info-border/25"
                    : "text-foreground-muted hover:text-foreground-muted border border-transparent"
                }`}
              >
                {t(tab.labelKey)}
                {tabCounts[tab.key as keyof typeof tabCounts] > 0 && (
                  <span className={`ml-1 px-1 rounded text-[8px] font-bold ${
                    activeTab === tab.key ? "bg-info-text/30 text-info-text" : "bg-white/5 text-foreground-muted"
                  }`}>
                    {tabCounts[tab.key as keyof typeof tabCounts]}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="space-y-2 max-h-[60vh] sm:max-h-[70vh] md:max-h-[600px] overflow-y-auto pr-1 scrollbar-none">
            {loading ? (
              <div className="flex flex-col items-center py-12 text-foreground-muted gap-3">
                <div className="w-6 h-6 border-2 border-info-border/50 border-t-indigo-500 rounded-full animate-spin" />
                <p className="text-[10px]">{t("loading")}</p>
              </div>
            ) : sortedItems.length === 0 ? (
              <div className="bg-surface border border-border rounded-lg p-8 text-center">
                <Shield className="w-5 h-5 text-foreground-muted mx-auto mb-3" />
                <p className="text-[11px] text-foreground-muted font-medium">{t("emptyQueue")}</p>
              </div>
            ) : (
              sortedItems.map(item => {
                const isSelected = selectedItem?.id === item.id;
                const status = STATUS_CONFIG[item.validation_status] || { label: item.validation_status, color: "bg-white/5 text-foreground-muted border-white/10", icon: null };
                const isItemRejected = item.validation_status === "FAILED" || item.validation_status === "BLOCKED" || item.validation_status === "NEEDS_REVISION";
                const isItemPassed   = item.validation_status === "PASSED"  || item.validation_status === "COMPLETED" || item.validation_status === "PASSED_WITH_OVERRIDE";
                return (
                  <button
                    key={item.id}
                    onClick={() => handleSelectItem(item)}
                    className={`w-full text-left rounded-lg p-3.5 sm:p-3 transition-all border ${
                      isSelected
                        ? "bg-info-text/[0.04] border-info-border/30"
                        : "bg-surface border-border hover:border-border"
                    } ${item.risk_level === "CRITICAL" ? "border-l-[3px] border-l-rose-500/80" : item.risk_level === "HIGH" ? "border-l-[3px] border-l-orange-500/70" : item.risk_level === "MEDIUM" ? "border-l-[3px] border-l-amber-500/60" : "border-l-[3px] border-l-emerald-500/40"}`}
                  >
                    <div className="flex items-start gap-2 mb-2">
                      <span className="text-foreground-muted mt-0.5 shrink-0">{ITEM_TYPE_ICONS[item.item_type] || <Layers className="w-3 h-3" />}</span>
                      <p className="text-[11px] font-semibold text-foreground leading-tight line-clamp-2 flex-1">{item.title}</p>
                    </div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <span className={`inline-flex items-center gap-1 px-1.5 py-[0.5px] rounded-md border text-[8px] font-bold ${status.color}`}>
                        {status.icon}{status.labelKey ? t(status.labelKey) : status.label}
                      </span>
                      <span className={`px-1.5 py-[0.5px] rounded border text-[8px] font-bold ${RISK_CONFIG[item.risk_level]?.badge || "bg-white/5 text-foreground-muted border-white/10"}`}>
                        {item.risk_level}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[9px] text-foreground-muted">
                      <span>{item.submitter_name || item.submitted_by?.slice(0, 10) || t("unknown")}</span>
                      <span>{(() => { const rel = formatRelativeTime(item.submitted_at); return rel === "—" ? rel : t(rel.key, { n: rel.n ?? "" }); })()}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* â•â•â• Right Panel: Item Detail â•â•â• */}
        <div className="flex-1 min-w-0">
          {!selectedItem ? (
            <div className="bg-surface border border-border rounded-lg p-16 text-center">
              <Eye className="w-7 h-7 text-zinc-800 mx-auto mb-4" />
              <p className="text-[13px] font-semibold text-foreground-muted">{t("selectItemTitle")}</p>
              <p className="text-[11px] text-foreground-muted mt-1">{t("selectItemHint")}</p>
            </div>
          ) : (
            <div className="space-y-3">

              {/* —— Instagram PC card: left info | right media —————————————————— */}
              <div className="bg-surface border border-border rounded-lg overflow-hidden">
                <div className={`flex flex-col sm:flex-row items-stretch ${hasMedia ? "" : "flex-col"}`}>

                  {/* Left: info pane */}
                  <div className={`p-4 flex flex-col gap-3 ${hasMedia ? "w-full sm:w-[230px] sm:shrink-0 sm:border-r border-b sm:border-b-0 border-border" : "w-full"}`}>

                    {/* Title + badges */}
                    <div>
                      <h3 className="text-sm font-semibold leading-snug text-foreground mb-2">{selectedItem.title}</h3>
                      <div className="flex items-center gap-1.5 flex-wrap mb-2">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[8px] font-bold ${STATUS_CONFIG[selectedItem.validation_status]?.color || "bg-white/5 text-foreground-muted border-white/10"}`}>
                          {STATUS_CONFIG[selectedItem.validation_status]?.icon}
                          {(STATUS_CONFIG[selectedItem.validation_status]?.labelKey ? t(STATUS_CONFIG[selectedItem.validation_status].labelKey!) : STATUS_CONFIG[selectedItem.validation_status]?.label) || selectedItem.validation_status}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded border text-[8px] font-bold ${RISK_CONFIG[selectedItem.risk_level]?.badge || ""}`}>
                          {selectedItem.risk_level}
                        </span>
                      </div>
                      <div className="space-y-0.5 text-[9px] text-foreground-muted">
                        <div className="flex items-center gap-1.5">
                          <User className="w-3 h-3 shrink-0" />
                          <span className="text-foreground font-medium">{selectedItem.submitter_name || selectedItem.submitted_by?.slice(0, 10) || t("unknown")}</span>
                          {selectedItem.submitter_role && (
                            <span className="px-1 py-[1px] bg-info-text/10 border border-info-border/20 text-info-text text-[7px] font-bold rounded capitalize">
                              {selectedItem.submitter_role.toLowerCase()}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span>{formatDate(selectedItem.submitted_at, locale)}</span>
                          <span className="text-foreground-muted">{new Date(selectedItem.submitted_at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}</span>
                        </div>
                        {selectedItem.item_type && (
                          <p className="capitalize">{selectedItem.item_type.replace(/_/g, " ")} · {selectedItem.source_module}</p>
                        )}
                      </div>
                    </div>

                    {/* Copy text */}
                    {mediaCopy && (
                      <div className="bg-white/[0.03] border border-white/5 rounded-lg p-2.5">
                        <p className="text-[10px] text-foreground-muted leading-relaxed">{mediaCopy}</p>
                      </div>
                    )}

                    {/* Violation reason */}
                    {mediaViolation && (
                      <div className="flex items-start gap-2 p-2.5 bg-red-500/[0.06] border border-red-500/20 rounded-lg">
                        <Ban className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[8px] font-bold text-red-300 mb-0.5 uppercase tracking-wide">{t("blockReason")}</p>
                          <p className="text-[10px] text-red-200 leading-relaxed">{mediaViolation}</p>
                        </div>
                      </div>
                    )}


                    {/* No media + no copy placeholder */}
                    {!hasMedia && !mediaCopy && !mediaViolation && (
                      <div className="flex items-center gap-2 text-foreground-muted py-2">
                        <FileText className="w-4 h-4" />
                        <p className="text-xs">{mediaFt || t("unknownType")}</p>
                      </div>
                    )}

                    {/* Run Checks button (pending only) */}
                    {(selectedItem.validation_status === "PENDING_VALIDATION" || selectedItem.validation_status === "IN_VALIDATION") && (
                      <button
                        onClick={handleRunChecks}
                        disabled={actionLoading !== null}
                        className="mt-auto w-full px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        {actionLoading === "run_validation"
                          ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                          : <Play className="w-3.5 h-3.5" />}
                        {t("runChecks")}
                      </button>
                    )}
                  </div>

                  {/* Right: media pane */}
                  {hasMedia && mediaUrls && (
                    <div className="flex-1 min-w-0 bg-black flex flex-col">

                      {/* Image */}
                      {isImageMedia && (
                        <div className="relative w-full flex items-center justify-center min-h-[200px] bg-black">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={mediaUrls[activeMediaIdx] ?? mediaUrls[0]}
                            alt={selectedItem.title}
                            className="w-full h-auto max-h-[520px] object-contain"
                            onError={e => { (e.target as HTMLImageElement).style.display = "none"; }}
                          />
                          {isRejected && (
                            <div className="absolute inset-0 bg-red-950/50 flex items-center justify-center backdrop-blur-[1px]">
                              <div className="flex items-center gap-2 bg-red-500/20 border border-red-500/40 px-3 py-1.5 rounded-lg">
                                <Ban className="w-4 h-4 text-red-400" />
                                <span className="text-red-300 text-xs font-bold uppercase tracking-wide">{t("overlayBlocked")}</span>
                              </div>
                            </div>
                          )}
                          {mediaUrls.length > 1 && (
                            <span className="absolute top-2 right-2 bg-black/60 text-foreground text-[9px] font-bold px-2 py-0.5 rounded-full">
                              {activeMediaIdx + 1} / {mediaUrls.length}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Video */}
                      {isVideoMedia && (
                        <div className="relative aspect-video w-full overflow-hidden bg-black">
                          <video
                            src={mediaUrls[0]}
                            controls
                            className="w-full h-full object-contain"
                            onError={e => { (e.target as HTMLVideoElement).style.display = "none"; }}
                          />
                          {isRejected && (
                            <div className="absolute inset-0 bg-red-950/50 flex items-center justify-center backdrop-blur-[1px] pointer-events-none">
                              <div className="flex items-center gap-2 bg-red-500/20 border border-red-500/40 px-3 py-1.5 rounded-lg">
                                <Ban className="w-4 h-4 text-red-400" />
                                <span className="text-red-300 text-xs font-bold uppercase tracking-wide">{t("overlayBlocked")}</span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Thumbnail strip (multiple images) */}
                      {isImageMedia && mediaUrls.length > 1 && (
                        <div className="flex gap-1 p-1.5 bg-card border-t border-border overflow-x-auto scrollbar-none">
                          {mediaUrls.map((url, idx) => (
                            <button
                              key={idx}
                              onClick={() => setActiveMediaIdx(idx)}
                              className={`relative h-12 w-12 shrink-0 rounded overflow-hidden border-2 transition-all ${
                                activeMediaIdx === idx
                                  ? "border-info-border"
                                  : "border-border opacity-60 hover:opacity-100"
                              }`}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={url}
                                alt={`${idx + 1}`}
                                className="w-full h-full object-cover"
                                onError={e => { (e.target as HTMLImageElement).style.display = "none"; }}
                              />
                            </button>
                          ))}
                        </div>
                      )}

                    </div>
                  )}
                </div>
              </div>

              {/* —— Passed: Auto-Approved Notice ——————————————————————————————— */}
              {isPassed && (
                <div className="bg-success-text/5 border border-success-border/15 rounded-lg p-4 flex items-start gap-3">
                  <div className="w-8 h-8 bg-success-text/15 rounded-lg flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4 text-success-text" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-success-text mb-0.5">{t("autoApprovedTitle")}</p>
                    <p className="text-[10px] text-success-text/60 leading-relaxed">
                      {t("autoApprovedBody")}
                    </p>
                  </div>
                </div>
              )}

              {/* —— Rejected: Block Notice —————————————————————————————————————— */}
              {isRejected && (
                <div className="bg-red-500/5 border border-red-500/15 rounded-lg p-4 flex items-start gap-3">
                  <div className="w-8 h-8 bg-red-500/15 rounded-lg flex items-center justify-center shrink-0">
                    <Ban className="w-4 h-4 text-red-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-red-300 mb-0.5">
                      {selectedItem.validation_status === "BLOCKED"        ? t("blockedTitle") :
                       selectedItem.validation_status === "NEEDS_REVISION" ? t("needsRevisionTitle") :
                       t("failedScanTitle")}
                    </p>
                    <p className="text-[10px] text-red-400/60 leading-relaxed">
                      {selectedItem.validation_status === "BLOCKED"
                        ? t("blockedBody")
                        : t("returnedBody")}
                    </p>
                  </div>
                </div>
              )}

              {/* —— NEEDS_REVISION: Feedback notes ————————————————————————————— */}
              {selectedItem.validation_status === "NEEDS_REVISION" && notes.length > 0 && (
                <div className="bg-orange-500/5 border border-orange-500/15 rounded-lg p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <RotateCcw className="w-3.5 h-3.5 text-orange-400" />
                    <span className="text-[11px] font-bold text-orange-300">{t("feedbackSent")}</span>
                    <span className="ml-auto text-[9px] text-orange-400/50 bg-orange-500/10 px-1.5 py-0.5 rounded border border-orange-500/20">
                      {t("noteCount", { count: notes.length })}
                    </span>
                  </div>
                  <div className="space-y-2 max-h-36 overflow-y-auto scrollbar-none">
                    {notes.map(note => (
                      <div key={note.id} className="border-l-2 border-orange-500/30 pl-3 space-y-0.5">
                        <p className="text-xs text-foreground leading-relaxed">{note.note_body}</p>
                        <p className="text-[9px] text-foreground-muted">
                          {note.created_by === "system" ? t("systemAuthor") : t("validatorId", { id: String(note.created_by?.slice(0, 8)) })}
                          {" • "}{formatShortDate(note.created_at, locale)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* —— Automated Scan Results —————————————————————————————————————— */}
              {ruleResults.length > 0 && (
                <div className="bg-surface border border-border rounded-lg p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <ShieldAlert className="w-3.5 h-3.5 text-info-text" />
                    <h4 className="text-[11px] font-bold text-foreground">{t("scanResults")}</h4>
                    <div className="ml-auto flex gap-1.5">
                      {failedRules.length > 0 && (
                        <span className="text-[9px] px-1.5 py-0.5 bg-red-500/10 border border-red-500/20 text-red-400 rounded font-bold">
                          {t("failedCount", { count: String(failedRules.length) })}
                        </span>
                      )}
                      {passedRules.length > 0 && (
                        <span className="text-[9px] px-1.5 py-0.5 bg-success-text/10 border border-success-border/20 text-success-text rounded font-bold">
                          {t("passedCount", { count: String(passedRules.length) })}
                        </span>
                      )}
                    </div>
                  </div>
                  {failedRules.length > 0 && (
                    <div className="mb-3 space-y-2">
                      <p className="text-[9px] font-bold text-foreground-muted uppercase tracking-wider">{t("violationsDetected")}</p>
                      {failedRules.map(rr => (
                        <div key={rr.id} className="p-3 rounded-lg bg-red-500/[0.04] border border-red-500/15">
                          <div className="flex justify-between items-center mb-1">
                            <span className="text-[11px] font-semibold text-foreground">{rr.rule_name}</span>
                            <span className={`text-[8px] px-2 py-0.5 rounded font-bold border ${
                              rr.result === "BLOCKED"
                                ? "bg-red-600/15 border-red-600/25 text-red-400"
                                : "bg-error-text/15 border-error-border/25 text-error-text"
                            }`}>{rr.result}</span>
                          </div>
                          {rr.explanation && <p className="text-[10px] text-foreground-muted leading-relaxed">{rr.explanation}</p>}
                          <p className="text-[9px] text-foreground-muted mt-1">{rr.rule_category.replace(/_/g, " ")}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {passedRules.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[9px] font-bold text-foreground-muted uppercase tracking-wider">{t("checksPassed")}</p>
                      {passedRules.map(rr => (
                        <div key={rr.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-success-text/[0.03] border border-success-border/10">
                          <CheckCircle2 className="w-3 h-3 text-success-text/60 shrink-0" />
                          <span className="text-[10px] text-foreground-muted">{rr.rule_name}</span>
                          {rr.result === "WARNING" && <AlertTriangle className="w-3 h-3 text-warning-text/60 ml-auto" />}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* —— Audit Timeline —————————————————————————————————————————————— */}
              {timeline.length > 0 && (
                <div className="bg-surface border border-border rounded-lg p-4">
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-wider mb-3">{t("auditHistory")}</p>
                  <div className="space-y-2">
                    {timeline.slice(0, 5).map((entry, i) => (
                      <div key={entry.id || i} className="flex items-start gap-2 text-[10px]">
                        <div className="w-1.5 h-1.5 rounded-full bg-info-text/40 mt-1.5 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-foreground-muted leading-snug">{entry.action?.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase())}</p>
                          <p className="text-[9px] text-foreground-muted">
                            {formatShortDate(entry.performed_at, locale)} — {entry.performed_by === "system" ? t("systemAutomated") : entry.performed_by?.slice(0, 10)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* —— MANUAL_CHECK_REQUIRED â†’ Review Queue notice ————————————————— */}
              {(selectedItem.validation_status === "MANUAL_CHECK_REQUIRED" || selectedItem.validation_status === "FAILED") && (
                <div className="bg-warning-text/5 border border-warning-border/15 rounded-lg p-4 flex items-start gap-3">
                  <div className="w-8 h-8 bg-warning-text/15 rounded-lg flex items-center justify-center shrink-0">
                    <Layers className="w-4 h-4 text-warning-text" />
                  </div>
                  <div className="flex-1">
                    <p className="text-xs font-bold text-warning-text mb-0.5">{t("sentToReviewQueue")}</p>
                    <p className="text-[10px] text-warning-text/70 leading-relaxed">
                      {t("sentToReviewQueueBody")}
                    </p>
                    <a href="/review-queue"
                      className="inline-flex items-center gap-1.5 mt-2 px-3 py-1.5 bg-warning-text/15 hover:bg-warning-text/25 border border-warning-border/25 rounded-lg text-warning-text text-[10px] font-bold transition-colors">
                      <ArrowRight className="w-3 h-3" /> {t("goToReviewQueue")}
                    </a>
                  </div>
                </div>
              )}

            </div>
          )}
        </div>
      </div>
    </div>
  );
}



