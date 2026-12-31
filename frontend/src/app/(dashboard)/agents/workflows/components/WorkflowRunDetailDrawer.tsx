"use client";

import React, { useState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  XCircle,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Clock,
  GitBranch,
  Bot,
  FileText,
  BookOpen,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  Pause,
  Search,
  UserCheck,
  MessageSquare,
  Info,
  PowerOff,
} from "lucide-react";
import { isKbAgentOff, isOffResult } from "@/lib/agentSwitch";

interface RunData {
  id: string;
  workflowId?: string;
  workflowName: string;
  agentAssigned: string;
  validationAgents?: { name: string; result: string }[];
  status: string;
  timeInStep: string;
  riskScore?: number;
  prompt?: string;
  knowledgeBaseSource?: string;
  nextStep?: string;
  currentStep?: string;
  owner?: string;
  confidenceScore?: number;
  blocker?: string;
  sla?: string;
  post?: { id?: string; platform?: string; excerpt?: string };
  startedAt?: string;
  kbCollection?: string;
  reviewerName?: string;
  reviewerRole?: string;
  reviewDecision?: string;
  reviewComment?: string;
  reviewedAt?: string;
}

function safeStr(v: unknown, fallback = "—"): string {
  if (v === null || v === undefined || typeof v === "object") return fallback;
  return String(v);
}

function safeNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || typeof v !== "number") return fallback;
  return v;
}

const STATUS_ICON: Record<string, React.ReactNode> = {
  Completed: <CheckCircle2 className="w-4 h-4 text-success-text" />,
  "In Progress": <Loader2 className="w-4 h-4 text-info-text animate-spin" />,
  Processing: <Loader2 className="w-4 h-4 text-warning-text animate-spin" />,
  Pending: <Clock className="w-4 h-4 text-error-text" />,
  Scheduled: <Clock className="w-4 h-4 text-info-text" />,
  Waiting: <Clock className="w-4 h-4 text-orange-400" />,
  Blocked: <XCircle className="w-4 h-4 text-error-text" />,
  Paused: <Pause className="w-4 h-4 text-warning-text" />,
  Failed: <AlertCircle className="w-4 h-4 text-red-500" />,
};

const STATUS_COLOR: Record<string, string> = {
  Completed: "text-success-text",
  "In Progress": "text-info-text",
  Processing: "text-warning-text",
  Pending: "text-error-text",
  Scheduled: "text-info-text",
  Waiting: "text-orange-400",
  Blocked: "text-error-text",
  Paused: "text-warning-text",
  Failed: "text-red-500",
};

type DrawerT = ReturnType<typeof useTranslations>;

// Display-label keys for the (English) status values, which stay logic keys.
const STATUS_LABEL_KEYS: Record<string, string> = {
  Completed: "statusCompleted",
  "In Progress": "statusInProgress",
  Processing: "statusProcessing",
  Pending: "statusPending",
  Scheduled: "statusScheduled",
  Waiting: "statusWaiting",
  Blocked: "statusBlocked",
  Paused: "statusPaused",
  Failed: "statusFailed",
};

// Values are message keys in the "agentWorkflows" namespace.
const OUTCOME_MAP: Record<string, string> = {
  Completed: "outcomeCompleted",
  "In Progress": "outcomeRunning",
  Processing: "outcomeRunning",
  Pending: "outcomePending",
  Scheduled: "outcomeScheduled",
  Waiting: "outcomeReviewRequired",
  Blocked: "outcomeBlocked",
  Paused: "outcomePending",
  Failed: "outcomeFailed",
};

// Values are message keys in the "agentWorkflows" namespace.
const DECISION_SOURCE_MAP: Record<string, string> = {
  Completed: "decisionSourceCompleted",
  "In Progress": "decisionSourcePendingExecution",
  Processing: "decisionSourcePendingExecution",
  Pending: "decisionSourceAwaitingTrigger",
  Scheduled: "decisionSourceScheduler",
  Waiting: "decisionSourceAwaitingHumanReview",
  Blocked: "decisionSourceBlocked",
  Failed: "decisionSourceFailed",
};

// `label` is English and used for step matching in resolveActiveIndex; `labelKey` is for display.
const JOURNEY_STEPS = [
  { key: "submitted", label: "Post Submitted", labelKey: "journeyPostSubmitted", icon: FileText },
  { key: "created", label: "Workflow Created", labelKey: "journeyWorkflowCreated", icon: GitBranch },
  { key: "agent", label: "Agent Triggered", labelKey: "journeyAgentTriggered", icon: Bot },
  { key: "prompt", label: "Prompt Executed", labelKey: "journeyPromptExecuted", icon: MessageSquare },
  { key: "knowledge", label: "Knowledge Search", labelKey: "journeyKnowledgeSearch", icon: Search },
  { key: "policy", label: "Policy / Claim Validation", labelKey: "journeyPolicyClaimValidation", icon: Shield },
  { key: "review", label: "Review / Approval", labelKey: "journeyReviewApproval", icon: UserCheck },
  { key: "outcome", label: "Completed / Blocked / Failed", labelKey: "journeyOutcome", icon: AlertTriangle },
];

const journeyIndex = (key: string) => JOURNEY_STEPS.findIndex((s) => s.key === key);

// Work out which journey step a run is currently sitting on. Prefer the run's
// own currentStep text (mapped onto the journey), and fall back to a sensible
// per-status default so the timeline is never blank for in-flight runs.
function resolveActiveIndex(run: RunData): number {
  const cs = (run.currentStep || "").toLowerCase();
  if (cs && cs !== "awaiting step") {
    const direct = JOURNEY_STEPS.findIndex(
      (s) => cs.includes(s.key) || cs.includes(s.label.toLowerCase()),
    );
    if (direct >= 0) return direct;
    if (/(submit|intake)/.test(cs)) return journeyIndex("submitted");
    if (/(creat|build|init)/.test(cs)) return journeyIndex("created");
    if (/(agent|trigger|route|assign)/.test(cs)) return journeyIndex("agent");
    if (/(prompt|generat|execut)/.test(cs)) return journeyIndex("prompt");
    if (/(knowledge|\bkb\b|search|retriev)/.test(cs)) return journeyIndex("knowledge");
    if (/(policy|claim|valid|complian|governance)/.test(cs)) return journeyIndex("policy");
    if (/(review|approv)/.test(cs)) return journeyIndex("review");
    if (/(complet|block|fail|outcome|final)/.test(cs)) return journeyIndex("outcome");
  }
  switch (run.status) {
    case "Pending":
    case "Paused":
      return journeyIndex("created");
    case "Waiting":
      return journeyIndex("review");
    case "Scheduled":
      // Checks are done; only the publish itself is left.
      return journeyIndex("outcome");
    case "In Progress":
    case "Processing":
    default:
      return journeyIndex("agent");
  }
}

function getJourneyState(
  stepKey: string,
  run: RunData,
): "completed" | "active" | "blocked" | "failed" | "missing" {
  const status = run.status;
  if (status === "Completed") return "completed";
  if (status === "Blocked" || status === "Failed") {
    if (stepKey === "outcome") return status === "Blocked" ? "blocked" : "failed";
    return "completed";
  }
  // Every other status — In Progress, Processing, Pending, Waiting, Paused, or an
  // unmapped backend value — is treated as an in-flight run: steps up to the
  // current one are done, the current one is active, later ones are still pending.
  const activeIndex = resolveActiveIndex(run);
  const stepIndex = journeyIndex(stepKey);
  if (stepIndex < activeIndex) return "completed";
  if (stepIndex === activeIndex) return "active";
  return "missing";
}

function getJourneyIcon(state: string, Icon: React.ElementType) {
  if (state === "completed") return <CheckCircle2 className="w-4 h-4 text-success-text" />;
  if (state === "active") return <Loader2 className="w-4 h-4 text-info-text animate-spin" />;
  if (state === "blocked" || state === "failed") return <XCircle className="w-4 h-4 text-error-text" />;
  return <Icon className="w-4 h-4 text-[var(--text-muted)]" />;
}

function getJourneyColor(state: string) {
  if (state === "completed") return "border-success-text/30 bg-success-text/5";
  if (state === "active") return "border-info-text/30 bg-info-text/10";
  if (state === "blocked" || state === "failed") return "border-error-text/30 bg-error-text/10";
  return "border-[var(--border)] bg-[var(--surface-hover)]/20";
}

function getOutcomeReason(run: RunData, t: DrawerT): string {
  const status = run.status;
  if (status === "Blocked" && run.blocker) return run.blocker;
  if (status === "Blocked") return t("reasonBlocked");
  if (status === "Failed") return t("reasonFailed");
  if (status === "Completed") return t("reasonCompleted");
  if (status === "Waiting") return t("reasonWaiting");
  if (status === "In Progress" || status === "Processing") return t("reasonInProgress");
  if (status === "Scheduled") return run.nextStep ? t("reasonScheduledWithNext", { next: run.nextStep }) : t("reasonScheduled");
  if (status === "Pending" || status === "Paused") return t("reasonPending");
  return t("reasonNotAvailable");
}

const DECISION_TRACE_ITEMS = [
  { key: "content", labelKey: "traceContentReceived" },
  { key: "agent", labelKey: "traceAgentSelected" },
  { key: "prompt", labelKey: "tracePromptExecuted" },
  { key: "knowledge", labelKey: "traceKnowledgeLookup" },
  { key: "governance", labelKey: "traceGovernanceRuleApplied" },
  { key: "outcome", labelKey: "traceOutcomeSelected" },
  { key: "evidence", labelKey: "traceEvidenceRecorded" },
];

function getTraceState(key: string, run: RunData): "done" | "missing" {
  if (run.status === "Completed") return "done";
  if (key === "content" || key === "agent" || key === "prompt") return "done";
  if (key === "knowledge" && run.knowledgeBaseSource) return "done";
  if (key === "outcome" || key === "evidence") {
    if (run.status === "Completed" || run.status === "Blocked" || run.status === "Failed") return "done";
    return "missing";
  }
  if (key === "governance") {
    if (run.status === "Blocked" || run.status === "Completed" || run.status === "Failed") return "done";
    return "missing";
  }
  return "missing";
}

function DetailRow({ label, value, icon }: { label: string; value: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 border-b border-[var(--border)] last:border-0">
      <span className="text-xs text-[var(--text-secondary)] shrink-0 flex items-center gap-1.5">
        {icon && <span className="shrink-0">{icon}</span>}
        {label}
      </span>
      <span className="text-xs text-[var(--text-primary)] text-right font-medium max-w-[60%] break-words">
        {value}
      </span>
    </div>
  );
}

const TABS = [
  { key: "overview", labelKey: "tabOverview" },
  { key: "resources", labelKey: "tabResources" },
  { key: "journey", labelKey: "tabJourney" },
  { key: "decision", labelKey: "tabDecision" },
  { key: "evidence", labelKey: "tabEvidence" },
  { key: "approvals", labelKey: "tabApprovals" },
  { key: "failure", labelKey: "tabFailure", hidden: true },
];

export default function WorkflowRunDetailDrawer({
  run,
  onClose,
}: {
  run: RunData | null;
  onClose: () => void;
}) {
  const t = useTranslations("agentWorkflows");
  const [tab, setTab] = useState("overview");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (run) {
      setTab("overview");
      // Scroll the page to the top first, then lock it there, so the drawer
      // (a `fixed` overlay that a transformed ancestor can pin to page-top)
      // is fully in view instead of off-screen above the current scroll position.
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      document.body.style.overflow = "hidden";
      setTimeout(() => scrollRef.current?.scrollTo(0, 0), 0);
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [run]);

  if (!run) return null;

  const outcome = t(OUTCOME_MAP[run.status] || "outcomePending");
  const statusLabel = STATUS_LABEL_KEYS[run.status] ? t(STATUS_LABEL_KEYS[run.status]) : run.status;
  // "Awaiting Step" is the English sentinel set by the page mapper; translate it for display only.
  const displayStep = run.currentStep === "Awaiting Step" ? t("awaitingStep") : safeStr(run.currentStep);
  const showFailure = run.status === "Blocked" || run.status === "Failed";
  const noKb = !run.knowledgeBaseSource || run.knowledgeBaseSource === "—";
  // Evidence / KB Agent turned off in Agent Studio — the KB was never consulted.
  const kbOff = noKb && isKbAgentOff(run.validationAgents);
  const offCount = (run.validationAgents || []).filter((a) => isOffResult(a.result)).length;
  const visibleTabs = TABS.filter((tb) => !tb.hidden || (tb.key === "failure" && showFailure));

  const tabContent = (() => {
    switch (tab) {
      // ── Overview ──
      case "overview":
        return (
          <div className="rounded-xl border border-[var(--border)] p-4 space-y-0.5 bg-[var(--surface-hover)]/20">
            <DetailRow label={t("drWorkflowName")} value={safeStr(run.workflowName)} icon={<GitBranch className="w-3.5 h-3.5 text-info-text" />} />
            <DetailRow label={t("drPostId")} value={safeStr(run.post?.id || run.id)} />
            <DetailRow
              label={t("drStatus")}
              value={<span className={`inline-flex items-center gap-1.5 font-semibold ${STATUS_COLOR[run.status] || "text-[var(--text-primary)]"}`}>{STATUS_ICON[run.status] || null}{statusLabel}</span>}
            />
            {run.currentStep && <DetailRow label={t("drCurrentStep")} value={displayStep} />}
            {run.nextStep && <DetailRow label={t("drNextStep")} value={safeStr(run.nextStep)} />}
            <DetailRow label={t("drRiskScore")} value={run.riskScore != null ? `${safeNum(run.riskScore)}%` : "—"} />
            {run.confidenceScore != null && <DetailRow label={t("drConfidenceScore")} value={`${safeNum(run.confidenceScore)}%`} />}
            {run.startedAt && <DetailRow label={t("drCreated")} value={new Date(run.startedAt).toLocaleString()} />}
            <DetailRow label={t("drLastUpdated")} value={run.timeInStep ? t("timeAgo", { time: run.timeInStep }) : t("notAvailable")} />
          </div>
        );

      // ── Resources ──
      case "resources":
        return (
          <div className="rounded-xl border border-[var(--border)] p-4 space-y-0.5 bg-[var(--surface-hover)]/20">
            {run.validationAgents && run.validationAgents.length > 0 ? (
              <div className="py-2 border-b border-[var(--border)]">
                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5 mb-2">
                  <Bot className="w-3.5 h-3.5 text-success-text" />
                  {t("validationAgentsHeading", { count: run.validationAgents.length })}
                  {offCount > 0 && (
                    <span className="ml-auto text-[10px] font-semibold text-warning-text">
                      {t("agentsTurnedOff", { count: offCount })}
                    </span>
                  )}
                </div>
                <ol className="space-y-1.5">
                  {run.validationAgents.map((a, i) => {
                    const verdict = (a.result || "").trim().toUpperCase();
                    const off = isOffResult(a.result);
                    const tone = off
                      ? "text-[var(--text-muted)] italic"
                      : verdict.startsWith("BLOCK")
                        ? "text-error-text"
                        : verdict.startsWith("REVIEW")
                          ? "text-warning-text"
                          : verdict.startsWith("SKIPPED")
                            ? "text-[var(--text-muted)]"
                            : "text-success-text";
                    return (
                      <li key={i} className="flex items-start justify-between gap-3 text-xs">
                        <span className={`font-medium flex items-center gap-1.5 ${off ? "text-[var(--text-muted)]" : "text-[var(--text-primary)]"}`}>
                          <span className="text-[var(--text-muted)]">{i + 1}.</span>
                          {a.name}
                          {off && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-warning-border/30 bg-warning-text/10 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-warning-text not-italic">
                              <PowerOff className="w-2.5 h-2.5" />{t("agentOffBadge")}
                            </span>
                          )}
                        </span>
                        <span className={`text-right max-w-[55%] break-words ${tone}`}>{a.result}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ) : (
              <DetailRow label={t("drAgentLinked")} value={safeStr(run.agentAssigned)} icon={<Bot className="w-3.5 h-3.5 text-success-text" />} />
            )}
            <DetailRow label={t("drPromptLinked")} value={safeStr(run.prompt)} icon={<MessageSquare className="w-3.5 h-3.5 text-sky-400" />} />
            <DetailRow
              label={t("drKnowledgeBaseSource")}
              value={
                kbOff
                  ? <span className="text-warning-text italic flex items-center gap-1"><PowerOff className="w-3 h-3" />{t("kbNotCheckedAgentOff")}</span>
                  : noKb
                    ? <span className="text-[var(--text-muted)] italic flex items-center gap-1"><AlertCircle className="w-3 h-3" />{t("noRelevantKbSource")}</span>
                    : safeStr(run.knowledgeBaseSource)
              }
              icon={<BookOpen className="w-3.5 h-3.5 text-violet-400" />}
            />
            <DetailRow
              label={t("drKbCollection")}
              value={run.kbCollection ? safeStr(run.kbCollection) : <span className="text-[var(--text-muted)] italic">{kbOff ? t("notChecked") : t("notAvailable")}</span>}
              icon={<BookOpen className="w-3.5 h-3.5 text-violet-400" />}
            />
            {run.post?.excerpt && (
              <DetailRow label={t("drContentExcerpt")} value={<span className="text-[var(--text-secondary)] block max-w-full truncate">{run.post.excerpt}</span>} icon={<FileText className="w-3.5 h-3.5 text-amber-400" />} />
            )}
          </div>
        );

      // ── Journey ──
      case "journey":
        return (
          <div className="space-y-1.5">
            {JOURNEY_STEPS.map((step) => {
              const state = getJourneyState(step.key, run);
              return (
                <div key={step.key} className={`flex items-center gap-3 p-2.5 rounded-xl border transition-all ${getJourneyColor(state)}`}>
                  {getJourneyIcon(state, step.icon)}
                  <span className={`text-xs font-medium ${state === "completed" ? "text-success-text" : state === "active" ? "text-info-text" : state === "blocked" ? "text-error-text" : state === "failed" ? "text-red-500" : "text-[var(--text-muted)]"}`}>
                    {t(step.labelKey)}
                  </span>
                  {state === "active" && <span className="ml-auto px-2 py-0.5 rounded-full text-[9px] font-bold bg-info-text/10 text-info-text border border-info-border/20 uppercase tracking-wider">{t("badgeCurrent")}</span>}
                  {state === "blocked" && <span className="ml-auto px-2 py-0.5 rounded-full text-[9px] font-bold bg-error-text/10 text-error-text border border-error-border/20 uppercase tracking-wider">{t("statusBlocked")}</span>}
                  {state === "failed" && <span className="ml-auto px-2 py-0.5 rounded-full text-[9px] font-bold bg-red-600/10 text-red-500 border-red-600/20 uppercase tracking-wider">{t("statusFailed")}</span>}
                  {state === "missing" && <span className="ml-auto text-[9px] text-[var(--text-muted)] italic">{t("notAvailable")}</span>}
                </div>
              );
            })}
          </div>
        );

      // ── Decision ──
      case "decision":
        return (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border)] p-4 space-y-0.5 bg-[var(--surface-hover)]/20">
              <DetailRow label={t("drFinalOutcome")} value={<span className={`inline-flex items-center gap-1.5 font-semibold ${STATUS_COLOR[run.status] || ""}`}>{STATUS_ICON[run.status] || null}{outcome}</span>} />
              <DetailRow label={t("drDecisionSource")} value={safeStr(DECISION_SOURCE_MAP[run.status] ? t(DECISION_SOURCE_MAP[run.status]) : t("notAvailable"))} />
              {run.startedAt && <DetailRow label={t("drDecisionTime")} value={new Date(run.startedAt).toLocaleString()} />}
            </div>
            <div className="rounded-xl border border-[var(--border)] p-4 bg-[var(--surface-hover)]/20">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-2">{t("reasonExplanationHeading")}</p>
              <div className={`flex items-start gap-2.5 ${run.status === "Blocked" || run.status === "Failed" ? "text-error-text" : run.status === "Completed" ? "text-success-text" : "text-[var(--text-secondary)]"}`}>
                {run.status === "Blocked" || run.status === "Failed" ? <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> : run.status === "Completed" ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <Info className="w-4 h-4 shrink-0 mt-0.5" />}
                <p className="text-xs leading-relaxed">{getOutcomeReason(run, t)}</p>
              </div>
              {kbOff ? (
                <p className="text-xs text-[var(--text-muted)] mt-2 pl-6.5">{t("kbAgentOffNote")}</p>
              ) : noKb && run.status !== "Completed" && (
                <p className="text-xs text-[var(--text-muted)] mt-2 pl-6.5">{t("noKbVerificationNote")}</p>
              )}
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-2">{t("decisionTraceHeading")}</p>
              <div className="space-y-1">
                {DECISION_TRACE_ITEMS.map((item) => {
                  const state = getTraceState(item.key, run);
                  return (
                    <div key={item.key} className="flex items-center gap-3 p-2 rounded-lg">
                      {state === "done" ? <CheckCircle2 className="w-3.5 h-3.5 text-success-text shrink-0" /> : <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />}
                      <span className={`text-xs ${state === "done" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}>{t(item.labelKey)}</span>
                      {state === "done" ? <span className="ml-auto text-[9px] text-success-text font-medium">{t("statusCompleted")}</span> : <span className="ml-auto text-[9px] text-[var(--text-muted)] italic">{t("notAvailable")}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );

      // ── Evidence ──
      case "evidence":
        return (
          <div className="rounded-xl border border-[var(--border)] p-4 space-y-0.5 bg-[var(--surface-hover)]/20">
            <DetailRow label={t("drPromptUsed")} value={safeStr(run.prompt)} icon={<MessageSquare className="w-3.5 h-3.5 text-sky-400" />} />
            <DetailRow label={t("drKbSourceUsed")} value={noKb ? <span className="text-[var(--text-muted)] italic">{kbOff ? t("notUsedAgentOff") : t("notUsed")}</span> : safeStr(run.knowledgeBaseSource)} />
            <DetailRow label={t("drSourceCitation")} value={<span className="text-[var(--text-muted)] italic">{t("notAvailable")}</span>} />
            <DetailRow
              label={t("drPolicyResult")}
              value={run.status === "Blocked" ? <span className="text-error-text flex items-center gap-1"><ShieldAlert className="w-3 h-3" />{t("statusBlocked")}</span> : run.status === "Completed" ? <span className="text-success-text flex items-center gap-1"><ShieldCheck className="w-3 h-3" />{t("policyPassed")}</span> : <span className="text-[var(--text-muted)] italic">{t("statusPending")}</span>}
              icon={<Shield className="w-3.5 h-3.5 text-amber-400" />}
            />
            <DetailRow label={t("drWorkflowTrace")} value={run.startedAt ? <span className="text-[var(--text-secondary)]">{t("startedAt", { date: new Date(run.startedAt).toLocaleString() })}</span> : <span className="text-[var(--text-muted)] italic">{t("notAvailable")}</span>} />
          </div>
        );

      // ── Approvals ──
      case "approvals":
        return (
          <div className="rounded-xl border border-[var(--border)] p-4 bg-[var(--surface-hover)]/20">
            {run.reviewerName || run.owner ? (
              <div className="space-y-0.5">
                <DetailRow label={t("drReviewer")} value={safeStr(run.reviewerName || run.owner)} icon={<UserCheck className="w-3.5 h-3.5 text-info-text" />} />
                <DetailRow label={t("drRole")} value={run.reviewerRole ? safeStr(run.reviewerRole) : <span className="text-[var(--text-muted)] italic">{t("notAvailable")}</span>} />
                <DetailRow label={t("drDecision")} value={run.reviewDecision || (run.status === "Completed" ? t("decisionApproved") : run.status === "Blocked" || run.status === "Failed" ? t("decisionRejected") : t("statusPending"))} />
                <DetailRow label={t("drComments")} value={run.reviewComment ? <span className="text-[var(--text-secondary)]">{run.reviewComment}</span> : <span className="text-[var(--text-muted)] italic">{t("noCommentProvided")}</span>} icon={<MessageSquare className="w-3.5 h-3.5 text-amber-400" />} />
                {(run.reviewedAt || run.startedAt) && <DetailRow label={t("drTimestamp")} value={new Date(run.reviewedAt || run.startedAt!).toLocaleString()} />}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)] italic">{t("noApprovalHistory")}</p>
            )}
          </div>
        );

      // ── Failure ──
      case "failure":
        return (
          <div className="rounded-xl border border-error-border/20 p-4 space-y-0.5 bg-error-text/5">
            <DetailRow label={t("drFailedStep")} value={displayStep} icon={<AlertCircle className="w-3.5 h-3.5 text-error-text" />} />
            <DetailRow label={t("drFailureReason")} value={run.blocker ? <span className="text-error-text">{run.blocker}</span> : <span className="text-[var(--text-muted)] italic">{t("notAvailable")}</span>} />
            <DetailRow label={t("drSystemMessage")} value={<span className="text-[var(--text-muted)] italic">{t("notAvailable")}</span>} />
            <DetailRow
              label={t("drRecommendedAction")}
              value={
                <span className="text-info-text text-[11px] font-medium">
                  {kbOff ? t("actionTurnKbAgentOn") : noKb ? t("actionAddKbSource") : run.status === "Blocked" ? t("actionRouteToReviewer") : run.prompt ? t("actionCheckAgentPrompt") : t("actionReviewLogs")}
                </span>
              }
            />
          </div>
        );

      default:
        return null;
    }
  })();

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="absolute right-0 bottom-0 w-full max-w-[600px] bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl flex flex-col" style={{ top: "var(--app-header-height, 64px)" }} onClick={(e) => e.stopPropagation()}>
        {/* ── Sticky header ── */}
        <div className="sticky top-0 z-10 bg-[var(--surface)] shrink-0">
          <div className="px-6 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-1">{t("workflowRunDetail")}</p>
              <h2 className="text-base font-semibold text-[var(--text-primary)] leading-tight truncate">{run.workflowName}</h2>
              <p className="text-[10px] text-[var(--text-muted)] mt-0.5 font-mono">{run.post?.id || run.id}</p>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 mt-0.5">
              <XCircle className="w-4 h-4" />
            </button>
          </div>

          {/* ── Tabs ── */}
          <div className="flex border-b border-[var(--border)] px-4 shrink-0">
            {visibleTabs.map((tb) => (
              <button
                key={tb.key}
                onClick={() => setTab(tb.key)}
                className={`px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider transition-colors whitespace-nowrap ${
                  tab === tb.key
                    ? "text-[var(--text-primary)] border-b-2 border-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] border-b-2 border-transparent"
                }`}
              >
                {t(tb.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {/* ── Scrollable content ── */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto min-h-0 px-6 py-5">
          {tabContent}
        </div>
      </div>
    </div>
  );
}
