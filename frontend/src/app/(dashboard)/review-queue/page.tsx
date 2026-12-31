"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  RefreshCcw,
  Search,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Ban,
  Clock,
  Eye,
  Layers,
  Shield,
  X,
  User,
  AlertCircle,
  Calendar,
} from "lucide-react";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { useLocale, useTranslations } from "next-intl";

interface ReviewItem {
  id: string;
  item_type: string;
  source_module: string;
  source_entity_id: string;
  title: string;
  content_snapshot: Record<string, unknown>;
  platform?: string;
  submitted_by: string;
  submitter_name?: string;
  submitter_role?: string;
  assigned_to?: string | null;
  status: string;
  priority: string;
  risk_level: string;
  risk_category?: string;
  submitted_at: string;
}

interface ReviewStats {
  pending_review: number;
  assigned_to_me: number;
  approved: number;
  rejected: number;
  awaiting_revision: number;
  released: number;
}

interface ReviewNote {
  id: string;
  note_body: string;
  created_by: string;
  created_at: string;
}

const STATUS_CONFIG: Record<string, { label: string; labelKey: string; color: string }> = {
  PENDING_REVIEW: {
    label: "Pending",
    labelKey: "statusPending",
    color: "bg-blue-500/10 text-blue-300 border-blue-500/20",
  },
  ASSIGNED: {
    label: "Assigned",
    labelKey: "statusAssigned",
    color: "bg-indigo-500/10 text-indigo-300 border-indigo-500/20",
  },
  IN_REVIEW: {
    label: "In Review",
    labelKey: "statusInReview",
    color: "bg-amber-500/10 text-amber-300 border-amber-500/20",
  },
  AWAITING_REVISION: {
    label: "Returned",
    labelKey: "statusReturned",
    color: "bg-orange-500/10 text-orange-300 border-orange-500/20",
  },
  RESUBMITTED: {
    label: "Resubmitted",
    labelKey: "statusResubmitted",
    color: "bg-teal-500/10 text-teal-300 border-teal-500/20",
  },
  APPROVED: {
    label: "Approved",
    labelKey: "statusApproved",
    color: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
  },
  REJECTED: {
    label: "Rejected",
    labelKey: "statusRejected",
    color: "bg-red-500/10 text-red-400 border-red-500/20",
  },
  RETURNED: {
    label: "Returned",
    labelKey: "statusReturned",
    color: "bg-orange-500/10 text-orange-300 border-orange-500/20",
  },
  GOVERNANCE_BLOCKED: {
    label: "Blocked",
    labelKey: "statusBlocked",
    color: "bg-red-600/10 text-red-400 border-red-600/20",
  },
  PENDING_VALIDATION: {
    label: "Pending",
    labelKey: "statusPending",
    color: "bg-blue-500/10 text-blue-300 border-blue-500/20",
  },
  PENDING_AUTHORIZATION: {
    label: "Pending",
    labelKey: "statusPending",
    color: "bg-blue-500/10 text-blue-300 border-blue-500/20",
  },
  PENDING_GOVERNANCE: {
    label: "Pending",
    labelKey: "statusPending",
    color: "bg-blue-500/10 text-blue-300 border-blue-500/20",
  },
  ESCALATED: {
    label: "Escalated",
    labelKey: "statusEscalated",
    color: "bg-rose-500/10 text-rose-300 border-rose-500/20",
  },
  RELEASED: {
    label: "Released",
    labelKey: "statusReleased",
    color: "bg-emerald-600/10 text-emerald-300 border-emerald-600/20",
  },
};

const RISK_CONFIG: Record<string, string> = {
  LOW: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  MEDIUM: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  HIGH: "bg-orange-500/10 text-orange-400 border-orange-500/20",
  CRITICAL: "bg-red-500/10 text-red-400 border-red-500/20",
};

function formatRelative(t: ReturnType<typeof useTranslations>, d?: string) {
  if (!d) return "—";
  const diff = Date.now() - new Date(d).getTime();
  const h = Math.floor(diff / 3600000);
  const m = Math.floor(diff / 60000);
  if (h > 24) return t("daysAgo", { n: Math.floor(h / 24) });
  if (h > 0) return t("hoursAgo", { n: h });
  if (m > 0) return t("minutesAgo", { n: m });
  return t("justNow");
}

function formatDateTime(d?: string, locale: string = "en-US") {
  if (!d) return "—";
  return new Date(d).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ReviewQueuePage() {
  const t = useTranslations("reviewQueue");
  const locale = useLocale();
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<ReviewItem | null>(null);
  const [activeTab, setActiveTab] = useState("needs_review");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [notes, setNotes] = useState<ReviewNote[]>([]);
  const [showActionDrawer, setShowActionDrawer] = useState<
    "reject" | "return" | null
  >(null);
  const [drawerText, setDrawerText] = useState("");
  const [activeMediaIdx, setActiveMediaIdx] = useState(0);
  const initialSelectDone = useRef(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) setCurrentUserId(user.id);
    });
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [itemsRes, statsRes] = await Promise.all([
        api.get("/api/v1/review-queue?limit=100"),
        api.get("/api/v1/review-queue/stats"),
      ]);
      if (itemsRes.success) {
        const all = (itemsRes.items || []) as ReviewItem[];
        // Exclude agent-flagged publish/social_post items — those belong in the Approval Console
        const filtered = all.filter(
          (i) => i.source_module !== 'publish' && i.item_type !== 'social_post'
        );
        setItems(filtered);
        if (filtered.length > 0 && !initialSelectDone.current) {
          initialSelectDone.current = true;
          const pool = filtered.filter(
            (i) => i.status === "PENDING_REVIEW" && !i.assigned_to,
          );
          if (pool.length > 0) setSelectedItem(pool[0]);
        }
      }
      if (statsRes.success) setStats(statsRes.data as ReviewStats);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const fetchNotes = useCallback(async (id: string) => {
    try {
      const r = await api.get(`/api/v1/review-queue/items/${id}/notes`);
      if (r.success) setNotes((r.data || []) as ReviewNote[]);
    } catch {
      setNotes([]);
    }
  }, []);

  const handleSelect = (item: ReviewItem) => {
    setSelectedItem(item);
    setActiveMediaIdx(0);
    setMessage(null);
    setShowActionDrawer(null);
    setDrawerText("");
    fetchNotes(item.id);
  };

  const handleAction = async (
    action: string,
    extra?: Record<string, string>,
  ) => {
    if (!selectedItem) return;
    setActionLoading(action);
    setMessage(null);
    try {
      const r = await api.post(
        `/api/v1/review-queue/items/${selectedItem.id}/action`,
        { action, ...(extra || {}) },
      );
      if (r.success) {
        const labels: Record<string, string> = {
          claim: t("msgClaimed"),
          unclaim: t("msgReleased"),
          approve: r.blocked
            ? t("msgBlocked")
            : t("msgApproved"),
          reject: t("msgRejected"),
          request_revision: t("msgReturned"),
        };
        setMessage({
          type: r.blocked ? "error" : "success",
          text: labels[action] || t("msgDone"),
        });
        setShowActionDrawer(null);
        setDrawerText("");
        setSelectedItem(null);
        initialSelectDone.current = false;
        fetchData();
      } else {
        setMessage({ type: "error", text: r.error || t("msgActionFailed") });
      }
    } catch {
      setMessage({ type: "error", text: t("msgFailed") });
    } finally {
      setActionLoading(null);
    }
  };

  const TABS = [
    { key: "needs_review", label: t("tabNeedsReview") },
    { key: "resolve", label: t("tabResolve") },
    { key: "resolved", label: t("tabResolved") },
  ];

  const filtered = items
    .filter((item) => {
      if (activeTab === "needs_review")
        return (item.status === "PENDING_REVIEW" || item.status === "RESUBMITTED") && !item.assigned_to;
      if (activeTab === "resolve")
        return (
          item.assigned_to === currentUserId &&
          (item.status === "IN_REVIEW" || item.status === "ASSIGNED")
        );
      if (activeTab === "resolved")
        return [
          "APPROVED",
          "REJECTED",
          "AWAITING_REVISION",
          "RELEASED",
        ].includes(item.status);
      return true;
    })
    .filter((i) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        i.title.toLowerCase().includes(q) ||
        i.risk_category?.toLowerCase().includes(q) ||
        false
      );
    });

  const sorted = [...filtered].sort((a, b) => {
    const p = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
    return (
      (p[a.priority as keyof typeof p] ?? 9) -
      (p[b.priority as keyof typeof p] ?? 9)
    );
  });

  const counts = {
    needs_review: items.filter(
      (i) => (i.status === "PENDING_REVIEW" || i.status === "RESUBMITTED") && !i.assigned_to,
    ).length,
    resolve: items.filter(
      (i) =>
        i.assigned_to === currentUserId &&
        (i.status === "IN_REVIEW" || i.status === "ASSIGNED"),
    ).length,
    resolved: items.filter((i) =>
      ["APPROVED", "REJECTED", "AWAITING_REVISION", "RELEASED"].includes(
        i.status,
      ),
    ).length,
  };

  // Media
  const mediaUrls = selectedItem?.content_snapshot?.urls as
    | string[]
    | undefined;
  const fileType = selectedItem?.content_snapshot?.file_type as
    | string
    | undefined;
  const isImage = !!(fileType?.startsWith("image") || fileType === "image");
  const isVideo = !!(
    fileType?.startsWith("video") ||
    fileType === "video" ||
    fileType === "mixed"
  );
  const hasMedia = !!(mediaUrls?.length && (isImage || isVideo));
  const isFlagged =
    selectedItem?.status === "BLOCKED" || selectedItem?.status === "REJECTED";
  const snapCopy = selectedItem?.content_snapshot?.copy as string | undefined;
  const snapDescription = selectedItem?.content_snapshot?.description as string | undefined;
  const snapTopic = selectedItem?.content_snapshot?.topic as string | undefined;
  const platformCaptions = selectedItem?.content_snapshot?.platform_captions as Record<string, string> | undefined;
  const isPostItem = selectedItem?.source_module === 'publish' ||
    (selectedItem?.item_type?.toLowerCase().includes('post') ?? false);
  const violation = selectedItem?.content_snapshot?.violation_reason as
    | string
    | undefined;

  const isMyClaim =
    selectedItem?.assigned_to === currentUserId &&
    selectedItem?.status === "IN_REVIEW";
  const isPoolItem =
    selectedItem?.status === "PENDING_REVIEW" && !selectedItem?.assigned_to;
  const isResolved =
    selectedItem &&
    ["APPROVED", "REJECTED", "AWAITING_REVISION", "RELEASED"].includes(
      selectedItem.status,
    );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-16">
      {/* Header */}
      <div className="mb-6 sm:mb-8 flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="w-8 h-8 bg-surface border border-border rounded-lg flex items-center justify-center">
              <Layers className="w-4 h-4 text-foreground" />
            </div>
            <h1 className="text-xl font-bold text-foreground">{t("title")}</h1>
          </div>
          <p className="text-sm text-foreground-muted ml-11">
            {t("subtitle")}
          </p>
        </div>
        <button
          onClick={fetchData}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-2 bg-surface hover:bg-surface-hover border border-border rounded-lg text-foreground-muted text-xs font-medium transition-colors disabled:opacity-50"
        >
          <RefreshCcw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
          />
          {t("refresh")}
        </button>
      </div>

      {/* Toast */}
      {message && (
        <div
          className={`mb-5 p-3 rounded-lg flex items-center gap-2.5 text-xs font-medium border ${
            message.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
              : "bg-rose-500/10 border-rose-500/20 text-rose-400"
          }`}
        >
          {message.type === "success" ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          {message.text}
          <button
            onClick={() => setMessage(null)}
            className="ml-auto text-foreground-muted hover:text-foreground"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mb-6 sm:mb-8">
          {[
            {
              label: t("tabNeedsReview"),
              value: counts.needs_review,
              color: "text-blue-400",
            },
            {
              label: t("tabResolve"),
              value: counts.resolve,
              color: "text-amber-400",
            },
            {
              label: t("statApproved"),
              value: stats.approved,
              color: "text-emerald-400",
            },
            {
              label: t("statReturned"),
              value: stats.rejected + stats.awaiting_revision,
              color: "text-rose-400",
            },
          ].map((s) => (
            <div
              key={s.label}
              className="p-4 bg-card border border-border rounded-lg"
            >
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-foreground-muted font-medium mt-0.5">
                {s.label}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Main Layout */}
      <div className="flex flex-col md:flex-row gap-5 items-start">
        {/* Left: Item List */}
        <div className="w-full md:w-[260px] md:shrink-0 flex flex-col gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-foreground-muted" />
            <input
              type="text"
              placeholder={t("searchPlaceholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground placeholder-foreground-muted focus:outline-none focus:border-border transition-colors"
            />
          </div>

          <div className="flex gap-1 bg-card border border-border rounded-lg p-0.5">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex-1 px-2 py-1.5 text-[10px] font-semibold rounded transition-all ${
                  activeTab === tab.key
                    ? "bg-white text-black"
                    : "text-foreground-muted hover:text-foreground"
                }`}
              >
                {tab.label}
                {counts[tab.key as keyof typeof counts] > 0 && (
                  <span
                    className={`ml-1 px-1 rounded text-[8px] font-bold ${
                      activeTab === tab.key
                        ? "bg-black/10 text-black"
                        : "bg-surface text-foreground-muted"
                    }`}
                  >
                    {counts[tab.key as keyof typeof counts]}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="space-y-1.5 md:max-h-[600px] overflow-y-auto scrollbar-none">
            {loading ? (
              <div className="flex flex-col items-center py-12 text-foreground-muted gap-3">
                <div className="w-5 h-5 border-2 border-border border-t-zinc-400 rounded-full animate-spin" />
                <p className="text-[10px]">{t("loading")}</p>
              </div>
            ) : sorted.length === 0 ? (
              <div className="bg-card border border-border rounded-lg p-8 text-center">
                <CheckCircle2 className="w-6 h-6 text-foreground-muted mx-auto mb-2" />
                <p className="text-xs text-foreground-muted">{t("noItems")}</p>
              </div>
            ) : (
              sorted.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const status = STATUS_CONFIG[item.status] || {
                  label: item.status,
                  color: "bg-surface text-foreground-muted border-border",
                };
                return (
                  <button
                    key={item.id}
                    onClick={() => handleSelect(item)}
                    className={`w-full text-left rounded-lg p-3 transition-all border ${
                      isSelected
                        ? "bg-surface border-border"
                        : "bg-card border-border hover:border-border"
                    }`}
                  >
                    <p className="text-[11px] font-semibold text-foreground line-clamp-2 mb-1.5">
                      {item.title}
                    </p>
                    <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                      <span
                        className={`px-1.5 py-[1px] rounded border text-[8px] font-bold ${status.color}`}
                      >
                        {STATUS_CONFIG[item.status] ? t(STATUS_CONFIG[item.status].labelKey) : status.label}
                      </span>
                      <span
                        className={`px-1.5 py-[1px] rounded border text-[8px] font-bold ${RISK_CONFIG[item.risk_level] || ""}`}
                      >
                        {item.risk_level}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[9px] text-foreground-muted">
                      <span>
                        {item.submitter_name || item.submitted_by?.slice(0, 12)}
                      </span>
                      <span>{formatRelative(t, item.submitted_at)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Detail */}
        <div className="flex-1 min-w-0">
          {!selectedItem ? (
            <div className="bg-card border border-border rounded-lg p-16 text-center">
              <Eye className="w-8 h-8 text-foreground-muted mx-auto mb-3" />
              <p className="text-sm font-semibold text-foreground-muted">
                {t("selectItem")}
              </p>
              <p className="text-xs text-foreground-muted mt-1">
                {t("chooseFromQueue")}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Instagram PC Card */}
              <div className="bg-card border border-border rounded-lg overflow-hidden">
                <div
                  className={`flex flex-col sm:flex-row items-stretch ${hasMedia ? "" : "flex-col"}`}
                >
                  {/* Left info pane */}
                  <div
                    className={`flex flex-col gap-3 ${hasMedia ? "w-full sm:w-[230px] sm:shrink-0 sm:border-r border-b sm:border-b-0 border-border p-4" : "w-full p-5"}`}
                  >
                    {/* Title + badges */}
                    <div className="pb-3 border-b border-border">
                      <h3 className="text-sm font-bold text-foreground leading-snug mb-2">
                        {selectedItem.title}
                      </h3>
                      <div className="flex items-center gap-1.5 flex-wrap mb-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[8px] font-bold ${STATUS_CONFIG[selectedItem.status]?.color || "bg-surface text-foreground-muted border-border"}`}
                        >
                          {(STATUS_CONFIG[selectedItem.status] ? t(STATUS_CONFIG[selectedItem.status].labelKey) : undefined) ||
                            selectedItem.status}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[8px] font-bold ${RISK_CONFIG[selectedItem.risk_level] || ""}`}
                        >
                          {selectedItem.risk_level}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[9px] text-foreground-muted">
                        <User className="w-3 h-3 shrink-0" />
                        <span className="text-foreground font-medium truncate">
                          {selectedItem.submitter_name ||
                            selectedItem.submitted_by?.slice(0, 16)}
                        </span>
                        {selectedItem.submitter_role && (
                          <span className="px-1 py-[1px] bg-surface border border-border text-foreground-muted text-[7px] font-bold rounded capitalize">
                            {selectedItem.submitter_role.toLowerCase()}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[9px] text-foreground-muted mt-0.5">
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span>{formatDateTime(selectedItem.submitted_at, locale)}</span>
                      </div>
                      <p className="text-[9px] text-foreground-muted mt-1">
                        {selectedItem.item_type} · {selectedItem.source_module}
                      </p>
                    </div>

                    {/* Topic */}
                    {snapTopic && (
                      <div className="text-[9px] text-foreground-muted">
                        {t("topicLabel")} <span className="text-foreground font-semibold">{snapTopic}</span>
                      </div>
                    )}

                    {/* Copy / Universal caption */}
                    {snapCopy && (
                      <div className="bg-background border border-border rounded-lg p-2.5">
                        <p className="text-[9px] font-bold text-foreground-muted uppercase tracking-wider mb-1">
                          {isPostItem && platformCaptions ? t("universalCaption") : t("content")}
                        </p>
                        <p className="text-[10px] text-foreground-muted leading-relaxed">
                          {snapCopy}
                        </p>
                      </div>
                    )}

                    {/* Uploader description (media uploads) */}
                    {snapDescription && (
                      <div className="bg-background border border-border rounded-lg p-2.5">
                        <p className="text-[9px] font-bold text-foreground-muted uppercase tracking-wider mb-1">{t("descriptionLabel")}</p>
                        <p className="text-[10px] text-foreground-muted leading-relaxed whitespace-pre-wrap break-words">{snapDescription}</p>
                      </div>
                    )}

                    {/* Platform-specific captions */}
                    {isPostItem && platformCaptions && Object.keys(platformCaptions).length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[9px] font-bold text-foreground-muted uppercase tracking-wider">
                          {t("platformCaptions")}
                        </p>
                        {Object.entries(platformCaptions).slice(0, 4).map(([platform, caption]) => (
                          <div key={platform} className="bg-background border border-border rounded-lg p-2">
                            <p className="text-[8px] font-bold text-foreground-muted uppercase mb-0.5">
                              {platform}
                            </p>
                            <p className="text-[10px] text-foreground-muted leading-relaxed line-clamp-3">
                              {caption}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Violation reason */}
                    {violation && (
                      <div className="flex items-start gap-2.5 p-2.5 bg-red-500/[0.05] border border-red-500/20 rounded-lg">
                        <Shield className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[9px] font-bold text-red-300 mb-0.5 uppercase tracking-wide">
                            {t("blockReason")}
                          </p>
                          <p className="text-[10px] text-red-300/80 leading-relaxed">
                            {violation}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex flex-col gap-2 pt-1">
                      {isPoolItem && (
                        <button
                          onClick={() => handleAction("claim")}
                          disabled={actionLoading !== null}
                          className="w-full px-3 py-2 bg-background-subtle hover:bg-surface-hover text-foreground text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {actionLoading === "claim" ? (
                            <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          {t("claimReview")}
                        </button>
                      )}
                      {isMyClaim && (
                        <>
                          <button
                            onClick={() =>
                              handleAction("approve", { reason: "Approved" })
                            }
                            disabled={actionLoading !== null}
                          className="w-full px-3 py-2 bg-background-subtle hover:bg-surface-hover text-foreground text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {actionLoading === "approve" ? (
                            <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          {t("approve")}
                          </button>
                          <button
                            onClick={() => {
                              setShowActionDrawer("reject");
                              setDrawerText("");
                            }}
                            disabled={actionLoading !== null}
                            className="w-full px-3 py-2 bg-surface hover:bg-surface-hover border border-border text-red-400 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" /> {t("reject")}
                          </button>
                          <button
                            onClick={() => {
                              setShowActionDrawer("return");
                              setDrawerText("");
                            }}
                            disabled={actionLoading !== null}
                            className="w-full px-3 py-2 bg-surface hover:bg-surface-hover border border-border text-orange-400 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> {t("returnToCreator")}
                          </button>
                          <button
                            onClick={() => handleAction("unclaim")}
                            disabled={actionLoading !== null}
                            className="w-full px-2 py-1.5 text-[10px] text-foreground-muted hover:text-foreground-muted flex items-center justify-center gap-1 transition-colors"
                          >
                            <X className="w-3 h-3" /> {t("releaseToPool")}
                          </button>
                        </>
                      )}
                      {isResolved && (
                        <div
                          className={`rounded-lg p-2.5 text-center text-[10px] font-semibold border ${
                            selectedItem.status === "APPROVED"
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                              : selectedItem.status === "REJECTED"
                                ? "bg-red-500/10 text-red-400 border-red-500/20"
                                : "bg-orange-500/10 text-orange-400 border-orange-500/20"
                          }`}
                        >
                          {selectedItem.status === "APPROVED"
                            ? t("approvedResolved")
                            : selectedItem.status === "REJECTED"
                              ? t("rejectedResolved")
                              : t("returnedToCreator")}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right media pane */}
                  {hasMedia && mediaUrls && (
                    <div className="flex-1 min-w-0 bg-black flex flex-col">
                      {isImage && (
                        <div className="relative w-full flex items-center justify-center min-h-[200px] flex-1">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={mediaUrls[activeMediaIdx] ?? mediaUrls[0]}
                            alt={selectedItem.title}
                            className="w-full h-auto max-h-[560px] object-contain"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display =
                                "none";
                            }}
                          />
                          {isFlagged && (
                            <div className="absolute inset-0 bg-red-950/40 flex items-center justify-center backdrop-blur-[1px] pointer-events-none">
                              <div className="flex items-center gap-2 bg-red-500/20 border border-red-500/30 px-3 py-1.5 rounded-lg">
                                <Ban className="w-4 h-4 text-red-400" />
                                <span className="text-red-300 text-xs font-bold uppercase tracking-wide">
                                  {t("blocked")}
                                </span>
                              </div>
                            </div>
                          )}
                          {mediaUrls.length > 1 && (
                            <span className="absolute top-2 right-2 bg-black/60 text-white text-[9px] font-bold px-2 py-0.5 rounded-full">
                              {activeMediaIdx + 1} / {mediaUrls.length}
                            </span>
                          )}
                        </div>
                      )}
                      {isVideo && (
                        <div className="relative aspect-video w-full">
                          <video
                            src={mediaUrls[0]}
                            controls
                            className="w-full h-full object-contain"
                            onError={(e) => {
                              (e.target as HTMLVideoElement).style.display =
                                "none";
                            }}
                          />
                          {isFlagged && (
                            <div className="absolute inset-0 bg-red-950/40 flex items-center justify-center backdrop-blur-[1px] pointer-events-none">
                              <div className="flex items-center gap-2 bg-red-500/20 border border-red-500/30 px-3 py-1.5 rounded-lg">
                                <Ban className="w-4 h-4 text-red-400" />
                                <span className="text-red-300 text-xs font-bold uppercase tracking-wide">
                                  {t("blocked")}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {isImage && mediaUrls.length > 1 && (
                        <div className="flex gap-1.5 p-2 bg-background border-t border-border overflow-x-auto scrollbar-none">
                          {mediaUrls.map((url, idx) => (
                            <button
                              key={idx}
                              onClick={() => setActiveMediaIdx(idx)}
                              className={`relative h-12 w-12 shrink-0 rounded overflow-hidden bg-black border-2 transition-all ${
                                activeMediaIdx === idx
                                  ? "border-white"
                                  : "border-border opacity-50 hover:opacity-80"
                              }`}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={url}
                                alt={`${idx + 1}`}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).style.display =
                                    "none";
                                }}
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Action Drawer */}
              {showActionDrawer && (
                <div
                  className={`rounded-lg p-4 space-y-3 border ${
                    showActionDrawer === "reject"
                      ? "bg-red-500/[0.03] border-red-500/20"
                      : "bg-orange-500/[0.03] border-orange-500/20"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <p
                      className={`text-xs font-bold ${showActionDrawer === "reject" ? "text-red-300" : "text-orange-300"}`}
                    >
                      {showActionDrawer === "reject"
                        ? t("rejectionReason")
                        : t("returnInstructions")}
                    </p>
                    <button
                      onClick={() => setShowActionDrawer(null)}
                      className="text-foreground-muted hover:text-foreground-muted"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    placeholder={
                      showActionDrawer === "reject"
                        ? t("rejectionPlaceholder")
                        : t("returnPlaceholder")
                    }
                    value={drawerText}
                    onChange={(e) => setDrawerText(e.target.value)}
                    rows={3}
                    className={`w-full bg-background rounded-lg p-3 text-xs text-foreground placeholder-foreground-muted focus:outline-none resize-none border ${
                      showActionDrawer === "reject"
                        ? "border-red-500/20 focus:border-red-500/40"
                        : "border-orange-500/20 focus:border-orange-500/40"
                    }`}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => setShowActionDrawer(null)}
                      className="px-3 py-1.5 bg-surface border border-border hover:bg-surface-hover text-xs font-semibold rounded-lg text-foreground-muted"
                    >
                      {t("cancel")}
                    </button>
                    <button
                      onClick={() =>
                        showActionDrawer === "reject"
                          ? handleAction("reject", { reason: drawerText })
                          : handleAction("request_revision", {
                              note: drawerText,
                              reason: "Revision requested",
                            })
                      }
                      disabled={!drawerText.trim() || actionLoading !== null}
                      className="px-4 py-1.5 bg-background-subtle hover:bg-surface-hover text-foreground text-xs font-bold rounded-lg transition-colors disabled:opacity-40"
                    >
                      {showActionDrawer === "reject"
                        ? t("confirmReject")
                        : t("sendToCreator")}
                    </button>
                  </div>
                </div>
              )}

              {/* Notes */}
              {notes.length > 0 && (
                <div className="bg-card border border-border rounded-lg p-4">
                  <p className="text-[10px] font-bold text-foreground-muted uppercase tracking-wider mb-3">
                    {t("reviewNotes")}
                  </p>
                  <div className="space-y-2">
                    {notes.map((note) => (
                      <div
                        key={note.id}
                        className="border-l-2 border-border pl-3"
                      >
                        <p className="text-xs text-foreground leading-relaxed">
                          {note.note_body}
                        </p>
                        <p className="text-[9px] text-foreground-muted mt-0.5">
                          {note.created_by} · {formatRelative(t, note.created_at)}
                        </p>
                      </div>
                    ))}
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
