"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Bot,
  BrainCircuit,
  Check,
  CheckSquare,
  Copy,
  Globe,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Zap,
  Award,
  Archive,
  PlayCircle,
  PauseCircle,
  User,
  X,
  Filter,
  FolderKanban,
  Grid2X2,
  LayoutList,
  FileCheck,
  Sparkles,
  PowerOff,
} from "lucide-react";
import CreateAgentWizard from "@/components/agents/CreateAgentWizard";
import CertificationSandbox from "@/components/agents/CertificationSandbox";
import AgentToast, { type AgentToastData, type AgentToastTone } from "@/components/agents/AgentToast";
import { api } from "@/lib/api";
import { useRoleContext } from "@/lib/context/RoleContext";
import { AUTONOMY_COLOR } from "@/lib/agentAuthority";
import { canToggleAgents, SWITCHABLE_STATUSES } from "@/lib/agentSwitch";

interface Person {
  full_name: string;
  email: string;
}

interface Agent {
  id: string;
  name: string;
  type: string;
  status: string;
  autonomy_level: string;
  trust_score: number;
  faithfulness_score: number;
  risk_level?: string;
  purpose?: string | null;
  assigned_brand?: string | null;
  linked_channels?: string[];
  linked_prompts?: string[];
  linked_workflows?: string[];
  linked_policies?: string[];
  linked_knowledge_sources?: string[];
  primary_dri?: Person | null;
  backup_dri?: Person | null;
  last_activity?: string | null;
  created_at: string;
  runtime_controls?: { environment?: string } | null;
}

const STATUS_OPTIONS = [
  "", "DRAFT", "PENDING_CERTIFICATION", "IN_REVIEW", "APPROVED",
  "ACTIVE", "PAUSED", "RESTRICTED", "SUSPENDED", "RETIRED",
];

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  PENDING_CERTIFICATION: "Pending Certification",
  IN_REVIEW: "In Review",
  APPROVED: "Approved",
  ACTIVE: "Live",
  PAUSED: "Paused",
  RESTRICTED: "Restricted",
  SUSPENDED: "Suspended",
  RETIRED: "Retired",
};

const RISK_OPTIONS = ["", "low", "medium", "high", "critical"];

const AGENT_TEMPLATES = [
  { key: "contentDrafting", title: "Content Drafting Agent", description: "Draft posts, captions, outlines, newsletters, and campaign copy." },
  { key: "complianceReview", title: "Compliance Review Agent", description: "Check claims, prohibited language, source support, risk, and policy fit." },
  { key: "schedulingRecommendation", title: "Scheduling Recommendation Agent", description: "Recommend timing and sequencing. No posting unless approved." },
  { key: "contentResearch", title: "Content Research Agent", description: "Read approved knowledge, analyze sources, produce briefs." },
  { key: "socialResponse", title: "Social Response Agent", description: "Draft replies and escalation recommendations. Human review required." },
  { key: "performanceInsight", title: "Performance Insight Agent", description: "Analyze campaign results and propose optimizations." },
  { key: "smbStarter", title: "SMB Starter Agent", description: "Simple draft, schedule recommendation, and brand-safe social posts." },
  { key: "enterpriseGovernance", title: "Enterprise Governance Agent", description: "Cross-brand policy review, evidence bundling, and risk reporting." },
];

// ── Validation Pipeline ─────────────────────────────────────────────────────
// `agent` names the Studio agent behind each step, so a step dims when an admin
// turns that agent off.
const PIPELINE_STEPS: {
  key: string; title: string; desc: string; icon: typeof Shield; bg: string; iconCls: string; agent?: string;
}[] = [
  { key: "policyCheck", title: "Policy Check",        desc: "Blocks unsafe content, routes high-risk domains",      icon: Shield,      bg: "bg-amber-500/20",   iconCls: "text-amber-400",   agent: "Policy Check Agent" },
  { key: "generalContent", title: "General Content",     desc: "Flags claims that need proof",                          icon: MessageSquare, bg: "bg-violet-500/20", iconCls: "text-violet-400", agent: "General Content Agent" },
  { key: "evidenceKb", title: "Evidence / KB",       desc: "Confirms claims against approved sources",              icon: BookOpen,    bg: "bg-orange-500/20",  iconCls: "text-orange-400",  agent: "Evidence / KB Agent" },
  { key: "imageValidation", title: "Image Validation",    desc: "Scans images for unsafe content and text",              icon: ImageIcon,   bg: "bg-teal-500/20",    iconCls: "text-teal-400",    agent: "Image Validation Agent" },
  { key: "platformCompliance", title: "Platform Compliance", desc: "Checks limits per platform",                            icon: CheckSquare, bg: "bg-emerald-500/20", iconCls: "text-emerald-400", agent: "Platform Compliance Agent" },
  { key: "published", title: "Published",           desc: "Live on platform",                                      icon: Send,        bg: "bg-indigo-500/20",  iconCls: "text-indigo-400" },
];

// ── Group helpers ───────────────────────────────────────────────────────────
type GroupKey = "governance" | "content" | "safety";

function getGroupCategory(type: string, name: string): GroupKey {
  const t = (type + " " + name).toLowerCase();
  if (t.includes("content") || t.includes("draft") || t.includes("research")) return "content";
  if (
    t.includes("safety") || t.includes("image") || t.includes("platform") ||
    t.includes("validation") || t.includes("scan")
  ) return "safety";
  return "governance";
}

const GROUP_META: Record<GroupKey, { dot: string; label: string; desc: string }> = {
  governance: { dot: "bg-amber-400",   label: "Governance", desc: "Policy enforcement & evidence checks" },
  content:    { dot: "bg-violet-400",  label: "Content",    desc: "Reads and interprets what's being posted" },
  safety:     { dot: "bg-emerald-400", label: "Safety",     desc: "Media scans & platform limits" },
};

const CARD_STYLE: Record<GroupKey, { border: string; iconBg: string; iconCls: string; typeCls: string }> = {
  governance: { border: "border-l-amber-500",   iconBg: "bg-amber-500/15",   iconCls: "text-amber-400",   typeCls: "text-amber-500" },
  content:    { border: "border-l-violet-500",  iconBg: "bg-violet-500/15",  iconCls: "text-violet-400",  typeCls: "text-violet-500" },
  safety:     { border: "border-l-emerald-500", iconBg: "bg-emerald-500/15", iconCls: "text-emerald-400", typeCls: "text-emerald-500" },
};

function renderAgentIcon(type: string, name: string, className: string) {
  const t = (type + " " + name).toLowerCase();
  if (t.includes("image") || t.includes("scan") || t.includes("visual") || t.includes("validation"))
    return <ImageIcon className={className} />;
  if (t.includes("platform") || t.includes("compliance") || t.includes("approval"))
    return <CheckSquare className={className} />;
  if (t.includes("evidence") || t.includes("kb") || t.includes("knowledge"))
    return <BookOpen className={className} />;
  if (t.includes("content") || t.includes("draft") || t.includes("general"))
    return <MessageSquare className={className} />;
  return <Shield className={className} />;
}

// ── Trust Score Ring ────────────────────────────────────────────────────────
function TrustScoreRing({ percent }: { percent: number }) {
  const r = 36;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.min(percent, 100) / 100) * circ;
  return (
    <svg width="88" height="88" viewBox="0 0 88 88" className="shrink-0">
      <circle cx="44" cy="44" r={r} fill="none" stroke="rgba(6,182,212,0.15)" strokeWidth="7" />
      <circle
        cx="44" cy="44" r={r} fill="none"
        stroke="#06b6d4" strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${circ}`}
        strokeDashoffset={`${offset}`}
        transform="rotate(-90 44 44)"
      />
      <text x="44" y="44" textAnchor="middle" dominantBaseline="central"
        fill="white" fontSize="15" fontWeight="700" fontFamily="inherit">
        {percent}%
      </text>
    </svg>
  );
}

// ── On/off switch ───────────────────────────────────────────────────────────
function AgentSwitch({
  on, disabled, busy, label, title, onChange,
}: {
  on: boolean;
  disabled: boolean;
  busy: boolean;
  label: string;
  title: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-busy={busy}
      title={title}
      disabled={disabled || busy}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400/60 disabled:cursor-not-allowed ${
        on ? "border-emerald-500/50 bg-emerald-500" : "border-[var(--border)] bg-[var(--background)]"
      } ${disabled ? "opacity-50" : ""} ${busy ? "animate-pulse" : ""}`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full shadow transition-transform ${
          on ? "translate-x-[18px] bg-white" : "translate-x-[2px] bg-[var(--foreground-muted)]"
        }`}
      />
    </button>
  );
}

// ── Agent Card (Figma design) ───────────────────────────────────────────────
function AgentCard({
  agent, group, onSandbox, onSafetyCheck, canToggle, toggling, onToggle,
}: {
  agent: Agent;
  group: GroupKey;
  onSandbox: (a: Agent) => void;
  onSafetyCheck: (a: Agent) => void;
  canToggle: boolean;
  toggling: boolean;
  onToggle: (a: Agent, enabled: boolean) => void;
}) {
  const t = useTranslations("agentStudio");
  const cs = CARD_STYLE[group];
  const isLive = agent.status === "ACTIVE";
  const isOff = agent.status === "PAUSED";
  const switchable = (SWITCHABLE_STATUSES as readonly string[]).includes(agent.status);
  const short = agent.id.slice(0, 8);
  const statusLabel = STATUS_LABELS[agent.status] ? t(`status.${agent.status}`) : agent.status;
  const switchTitle = !canToggle
    ? t("switchOwnersOnly")
    : !switchable
      ? t("switchNotSwitchable", { status: statusLabel })
      : isLive ? t("switchTurnOff", { name: agent.name }) : t("switchTurnOn", { name: agent.name });

  return (
    <div className={`flex flex-col rounded-xl border border-[var(--card-border)] bg-[var(--surface)] border-l-4 ${isOff ? "border-l-[var(--border)]" : cs.border} overflow-hidden transition-opacity`}>
      <div className={`flex flex-col gap-3 p-4 flex-1 ${isOff ? "opacity-60" : ""}`}>
        {/* Name row */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${cs.iconBg}`}>
              {renderAgentIcon(agent.type, agent.name, `h-4 w-4 ${cs.iconCls}`)}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--foreground)] truncate">{agent.name}</p>
              <p className="font-mono text-[11px] text-[var(--foreground-muted)]">{short}</p>
            </div>
          </div>
          {isLive ? (
            <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1">
              <div className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-[11px] font-semibold text-emerald-400">{t("live")}</span>
            </div>
          ) : isOff ? (
            <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1">
              <PowerOff className="h-3 w-3 text-amber-400" />
              <span className="text-[11px] font-semibold text-amber-400">{t("turnedOff")}</span>
            </div>
          ) : (
            <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--background)] px-2.5 py-1">
              <div className="h-1.5 w-1.5 rounded-full bg-[var(--foreground-muted)]" />
              <span className="text-[11px] font-semibold text-[var(--foreground-muted)]">
                {STATUS_LABELS[agent.status] ? t(`status.${agent.status}`) : agent.status}
              </span>
            </div>
          )}
        </div>
        {/* Description */}
        <p className="text-xs leading-relaxed text-[var(--foreground-muted)] line-clamp-3">
          {agent.purpose || "—"}
        </p>
      </div>
      {/* Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-2.5">
        <span className={`text-[10px] font-black uppercase tracking-[0.2em] ${cs.typeCls}`}>
          {t(`group.${group}.label`)}
        </span>
        <div className="flex items-center gap-2">
          <span className={`text-[11px] font-semibold ${isLive ? "text-emerald-400" : "text-[var(--foreground-muted)]"}`}>
            {toggling ? t("saving") : isLive ? t("switchOn") : t("switchOff")}
          </span>
          {!canToggle && <Lock className="h-3 w-3 text-[var(--foreground-muted)]" aria-hidden />}
          <AgentSwitch
            on={isLive}
            disabled={!canToggle || !switchable}
            busy={toggling}
            label={`${agent.name} on/off`}
            title={switchTitle}
            onChange={(next) => onToggle(agent, next)}
          />
        </div>
      </div>
    </div>
  );
}

function normalizeText(value?: string | null) {
  return (value || "").toLowerCase();
}

// ── Main Page ───────────────────────────────────────────────────────────────
export default function StudioPage() {
  const t = useTranslations("agentStudio");
  const { role } = useRoleContext();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [isSuperadmin, setIsSuperadmin] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [environmentFilter, setEnvironmentFilter] = useState("");
  const [activeGroup, setActiveGroup] = useState<"all" | GroupKey>("all");
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isSandboxOpen, setIsSandboxOpen] = useState(false);
  const [importTemplateData, setImportTemplateData] = useState<Record<string, unknown> | undefined>(undefined);
  const importFileRef = useRef<HTMLInputElement>(null);
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const [actionLoading, setActionLoading] = useState<Record<string, string>>({});
  const [safetyCheckLoading, setSafetyCheckLoading] = useState<string | null>(null);
  // Toast for the on/off switch and kill switch. `id` remounts the toast so
  // back-to-back actions each get a fresh countdown.
  const [toast, setToast] = useState<AgentToastData | null>(null);
  const showToast = useCallback((tone: AgentToastTone, title: string, description?: string) => {
    setToast({ id: Date.now(), tone, title, description });
  }, []);
  const closeToast = useCallback(() => setToast(null), []);
  const [killSwitchBusy, setKillSwitchBusy] = useState(false);

  const DISMISSED_KEY = "zv:dismissedRetiredAgents";
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(DISMISSED_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch { return []; }
  });

  const persistDismissed = useCallback((ids: string[]) => {
    if (typeof window === "undefined") return;
    try { window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids)); } catch { /* ignore */ }
  }, []);

  const normalizedRole = (role || "").toUpperCase();
  const canManageAuthority = isSuperadmin ||
    ["ADMIN", "WORKSPACE_OWNER", "AGENT_ARCHITECT", "GOVERNANCE_ADMIN"].includes(normalizedRole);
  // Turning agents on/off is narrower: workspace owners and admins only
  // (the backend enforces the same on PATCH /agents/:id/enabled).
  const canToggle = canToggleAgents(normalizedRole, isSuperadmin);

  const fetchAgents = useCallback(async (
    targetWorkspaceId?: string | null,
    options?: { silent?: boolean },
  ) => {
    const activeWorkspace = targetWorkspaceId || workspaceId;
    const silent = options?.silent === true;
    try {
      if (!silent) setLoading(true);
      setError(null);
      if (!activeWorkspace && !isSuperadmin) {
        setAgents([]);
        return;
      }
      const params = new URLSearchParams();
      if (activeWorkspace) params.set("workspaceId", activeWorkspace);
      if (statusFilter) params.set("status", statusFilter);
      if (riskFilter) params.set("risk_level", riskFilter);
      const qs = params.toString();
      const result = await api.get(`/api/v1/agents${qs ? `?${qs}` : ""}`);
      if (result.success && Array.isArray(result.data)) {
        setAgents(result.data);
      } else {
        setError(typeof result.error === "string" ? result.error : t("errLoadCatalog"));
        setAgents([]);
      }
    } catch {
      setError(t("errRegistryUnavailable"));
      setAgents([]);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [workspaceId, statusFilter, riskFilter, isSuperadmin, t]);

  useEffect(() => {
    const init = async () => {
      try {
        const context = await api.get("/api/v1/user/context");
        setWorkspaceId(context?.data?.workspace_id || null);
        setIsSuperadmin(Boolean(context?.data?.is_superadmin));
      } catch {
        setError(t("errWorkspaceContext"));
        setLoading(false);
      }
    };
    init();
  }, [t]);

  useEffect(() => {
    if (workspaceId || isSuperadmin) fetchAgents(workspaceId);
  }, [workspaceId, isSuperadmin, statusFilter, riskFilter, fetchAgents]);

  const getReadiness = useCallback((agent: Agent) => {
    const checks = [
      Boolean(agent.primary_dri), Boolean(agent.backup_dri), Boolean(agent.assigned_brand),
      Boolean(agent.linked_prompts?.length), Boolean(agent.linked_workflows?.length),
      Boolean(agent.linked_knowledge_sources?.length), Boolean(agent.linked_channels?.length),
      (agent.trust_score || 0) >= 0.7, (agent.faithfulness_score || 0) >= 0.85,
      agent.status !== "RETIRED" && agent.status !== "DRAFT",
    ];
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }, []);

  const openSandbox = useCallback((agent: Agent) => {
    setSelectedAgent(agent);
    setIsSandboxOpen(true);
  }, []);

  const handleRunSafetyChecks = async (agent: Agent) => {
    setSafetyCheckLoading(agent.id);
    setError(null);
    try {
      const res = await api.post(`/api/v1/agents/${agent.id}/safety-checks/run`, {
        content: agent.purpose || `${agent.name} safety verification run from Agent Studio.`,
      });
      if (res.success) {
        setSuccessMsg(t("safetyChecksInitiated", { name: agent.name }));
        setTimeout(() => setSuccessMsg(null), 6000);
        await fetchAgents(workspaceId, { silent: true });
      } else {
        setError(t("safetyCheckFailedStart", { name: agent.name }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("safetyCheckError", { name: agent.name }));
    } finally {
      setSafetyCheckLoading(null);
    }
  };

  const checkGovernanceGatesAndDeploy = async (agent: Agent) => {
    setActionLoading((c) => ({ ...c, [agent.id]: "deploy" }));
    setError(null);
    try {
      let gatesRes: Awaited<ReturnType<typeof api.get>> | null = null;
      try { gatesRes = await api.get(`/api/v1/agents/${agent.id}/governance-gates`); }
      catch { setError(t("errGovernanceGate")); return; }
      if (gatesRes?.data) {
        const blockingFailed = (gatesRes.data.failed_gates || []).filter((g: { blocking: boolean }) => g.blocking);
        if (blockingFailed.length > 0) {
          setError(t("deployBlocked", { count: String(blockingFailed.length) }));
          return;
        }
      }
      const env = environmentFilter || agent.runtime_controls?.environment || "production";
      await api.post(`/api/v1/agents/${agent.id}/deploy`, { environment: env });
      setSuccessMsg(t("deployedToEnv", { name: agent.name, env }));
      setTimeout(() => setSuccessMsg(null), 5000);
      await fetchAgents(workspaceId, { silent: true });
    } catch (deployErr) {
      setError(deployErr instanceof Error ? deployErr.message : t("deployFailed", { name: agent.name }));
    } finally {
      setActionLoading((c) => { const n = { ...c }; delete n[agent.id]; return n; });
    }
  };

  const runAgentAction = async (
    agent: Agent,
    action: "approval" | "deploy" | "pause" | "resume" | "retire" | "clone" | "rollback" | "delete",
  ) => {
    try {
      setActionLoading((c) => ({ ...c, [agent.id]: action }));
      let result;
      if (action === "rollback") {
        const versionsRes = await api.get(`/api/v1/agents/${agent.id}/versions`);
        const versions = Array.isArray(versionsRes?.versions) ? versionsRes.versions : [];
        if (!versions[0]?.id) { setError(t("rollbackUnavailable", { name: agent.name })); return; }
        result = await api.post(`/api/v1/agents/${agent.id}/rollback`, { version_id: versions[0].id });
      } else if (action === "approval") {
        result = await api.post(`/api/v1/agents/${agent.id}/approval/request`, { notes: `Approval requested for ${agent.name}.` });
      } else if (action === "deploy") {
        result = await api.post(`/api/v1/agents/${agent.id}/deploy`, { environment: environmentFilter || agent.runtime_controls?.environment || "production" });
      } else if (action === "pause") {
        result = await api.post(`/api/v1/agents/${agent.id}/pause`, { reason: `Paused from Agent Studio.` });
      } else if (action === "resume") {
        result = await api.post(`/api/v1/agents/${agent.id}/resume`, { reason: `Resumed from Agent Studio.` });
      } else if (action === "retire") {
        result = await api.post(`/api/v1/agents/${agent.id}/retire`, { reason: `Retired from Agent Studio.` });
      } else if (action === "delete") {
        if (!window.confirm(t("confirmDelete", { name: agent.name }))) return;
        result = await api.delete(`/api/v1/agents/${agent.id}`);
      } else {
        result = await api.post(`/api/v1/agents/${agent.id}/clone`, {});
      }
      if (!result?.success) {
        setError(typeof result?.error === "string" ? result.error : t("unableToAction", { action, name: agent.name }));
        return;
      }
      const msgs: Record<string, string> = {
        approval: t("msgApproval", { name: agent.name }),
        deploy: t("msgDeploy", { name: agent.name }),
        pause: t("msgPause", { name: agent.name }),
        resume: t("msgResume", { name: agent.name }),
        retire: t("msgRetire", { name: agent.name }),
        clone: t("msgClone", { name: agent.name }),
        rollback: t("msgRollback", { name: agent.name }),
        delete: t("msgDelete", { name: agent.name }),
      };
      setSuccessMsg(msgs[action]);
      setTimeout(() => setSuccessMsg(null), 5000);
      await fetchAgents(workspaceId, { silent: true });
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : t("unableToAction", { action, name: agent.name }));
    } finally {
      setActionLoading((c) => { const n = { ...c }; delete n[agent.id]; return n; });
    }
  };

  // On/off switch. Off = PAUSED: the validation chain skips the agent's check
  // for every post in this workspace until it is turned back on.
  // Switch one agent. A backend deployed before the switch endpoint answers 404
  // for the route itself (not "Agent not found.") — fall back to pause/resume,
  // which set the same PAUSED / ACTIVE status.
  const switchAgent = async (agent: Agent, enabled: boolean) => {
    let res = await api.patch(`/api/v1/agents/${agent.id}/enabled`, { enabled });
    if (!res?.success && res?.status === 404 && !/agent not found/i.test(String(res?.error || ""))) {
      res = await api.post(`/api/v1/agents/${agent.id}/${enabled ? "resume" : "pause"}`, {
        reason: enabled ? "Turned on from Agent Studio" : "Turned off from Agent Studio",
      });
    }
    return res;
  };

  const errorText = (res: { error?: unknown } | null | undefined, fallback: string) =>
    typeof res?.error === "string" && res.error ? res.error : fallback;

  const handleToggle = async (agent: Agent, enabled: boolean) => {
    if (!canToggle) return;
    setActionLoading((c) => ({ ...c, [agent.id]: "toggle" }));
    try {
      const res = await switchAgent(agent, enabled);
      if (!res?.success) {
        showToast("error", enabled ? t("toastTurnOnFailed", { name: agent.name }) : t("toastTurnOffFailed", { name: agent.name }), errorText(res, t("tryAgain")));
        // Re-sync in case someone else changed it meanwhile.
        await fetchAgents(workspaceId, { silent: true });
        return;
      }
      const nextStatus: string = res.data?.status || (enabled ? "ACTIVE" : "PAUSED");
      setAgents((prev) => prev.map((a) => (a.id === agent.id ? { ...a, status: nextStatus } : a)));
      if (enabled) {
        showToast("success", t("toastTurnedOn", { name: agent.name }), t("toastTurnedOnBody"));
      } else {
        showToast("warning", t("toastTurnedOff", { name: agent.name }), t("toastTurnedOffBody"));
      }
    } catch (toggleErr) {
      showToast(
        "error",
        enabled ? t("toastTurnOnFailed", { name: agent.name }) : t("toastTurnOffFailed", { name: agent.name }),
        toggleErr instanceof Error ? toggleErr.message : t("tryAgain"),
      );
    } finally {
      setActionLoading((c) => { const n = { ...c }; delete n[agent.id]; return n; });
    }
  };

  // Kill switch: every live agent off at once (or every off agent back on).
  const handleKillSwitch = async (enabled: boolean) => {
    if (!canToggle || killSwitchBusy) return;
    const targets = agents.filter((a) => a.status === (enabled ? "PAUSED" : "ACTIVE"));
    if (targets.length === 0) return;
    setKillSwitchBusy(true);
    try {
      let changed = 0;
      let failed = 0;
      const res = await api.post(`/api/v1/agents/kill-switch`, { enabled, workspaceId });
      if (res?.success) {
        changed = Number(res.data?.changed ?? targets.length);
      } else if (res?.status === 404) {
        // Older backend without the kill-switch route: switch agents one by one.
        const results = await Promise.all(targets.map((a) => switchAgent(a, enabled).catch(() => null)));
        changed = results.filter((r) => r?.success).length;
        failed = results.length - changed;
      } else {
        showToast("error", t("toastKillSwitchFailed"), errorText(res, t("toastNoAgentsChanged")));
        return;
      }
      await fetchAgents(workspaceId, { silent: true });
      if (failed > 0) {
        showToast(
          "error",
          enabled ? t("toastPartialOn", { changed, total: targets.length }) : t("toastPartialOff", { changed, total: targets.length }),
          t("toastPartialFailed", { failed }),
        );
      } else if (enabled) {
        showToast("success", t("toastAllOn"), t("toastAllOnBody", { count: changed }));
      } else {
        showToast("warning", t("toastAllOff"), t("toastAllOffBody", { count: changed }));
      }
    } catch (killErr) {
      showToast("error", t("toastKillSwitchFailed"), killErr instanceof Error ? killErr.message : t("tryAgain"));
    } finally {
      setKillSwitchBusy(false);
    }
  };

  // ── Derived data ──────────────────────────────────────────────────────────
  const summary = useMemo(() => {
    const active = agents.filter((a) => a.status === "ACTIVE").length;
    const off = agents.filter((a) => a.status === "PAUSED").length;
    // A turned-off agent keeps its certification.
    const certified = agents.filter((a) => ["APPROVED", "ACTIVE", "PAUSED"].includes(a.status)).length;
    const avgTrustPct = agents.length
      ? Math.round((agents.reduce((s, a) => s + (a.trust_score || 0), 0) / agents.length) * 100)
      : 0;
    return { active, off, certified, avgTrustPct };
  }, [agents]);

  // Studio agent names an admin has turned off — dims their pipeline step.
  const offAgentNames = useMemo(
    () => new Set(agents.filter((a) => a.status === "PAUSED").map((a) => a.name.trim().toLowerCase())),
    [agents],
  );

  const groupedAgents = useMemo(() => {
    const search = searchTerm.toLowerCase();
    const base = agents.filter((a) => {
      if (dismissedIds.includes(a.id)) return false;
      if (!search) return true;
      return (
        normalizeText(a.name).includes(search) ||
        normalizeText(a.purpose).includes(search) ||
        normalizeText(a.type).includes(search)
      );
    });
    const governance = base.filter((a) => getGroupCategory(a.type, a.name) === "governance");
    const content    = base.filter((a) => getGroupCategory(a.type, a.name) === "content");
    const safety     = base.filter((a) => getGroupCategory(a.type, a.name) === "safety");
    return { governance, content, safety, all: base };
  }, [agents, searchTerm, dismissedIds]);

  const visibleGroups: GroupKey[] = activeGroup === "all"
    ? (["governance", "content", "safety"] as GroupKey[])
    : [activeGroup];

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="p-5 mx-auto max-w-[1850px] space-y-5">
      {toast && <AgentToast key={toast.id} toast={toast} onClose={closeToast} />}

      {/* Hidden file input */}
      <input
        ref={importFileRef} type="file" accept=".json" className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (ev) => {
            try {
              const parsed = JSON.parse(ev.target?.result as string);
              if (typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(t("templateMustBeObject"));
              setImportTemplateData(parsed);
              setIsWizardOpen(true);
            } catch (err: unknown) {
              setError(t("invalidTemplateFile", { reason: err instanceof Error ? err.message : t("notValidJson") }));
            }
          };
          reader.readAsText(file);
          e.target.value = "";
        }}
      />

      <CreateAgentWizard
        isOpen={isWizardOpen}
        onClose={() => { setIsWizardOpen(false); setImportTemplateData(undefined); }}
        onSuccess={() => fetchAgents(workspaceId)}
        initialData={importTemplateData}
      />

      {selectedAgent && isSandboxOpen && (
        <CertificationSandbox
          key={selectedAgent.id}
          isOpen={isSandboxOpen}
          onClose={() => setIsSandboxOpen(false)}
          agentId={selectedAgent.id}
          agentName={selectedAgent.name}
          currentLevel={selectedAgent.autonomy_level}
          onCertified={(newLevel, newTrustScore, newFaithfulnessScore) => {
            setAgents((prev) => prev.map((a) =>
              a.id === selectedAgent?.id
                ? { ...a, autonomy_level: newLevel, trust_score: newTrustScore, faithfulness_score: newFaithfulnessScore }
                : a,
            ));
            setSelectedAgent((prev) => prev ? { ...prev, autonomy_level: newLevel, trust_score: newTrustScore, faithfulness_score: newFaithfulnessScore } : prev);
            fetchAgents(workspaceId);
          }}
        />
      )}

      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-teal-500/25 bg-teal-500/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.24em] text-teal-400">
            {t("authorityLayer")}
          </div>
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-teal-500/20 bg-teal-500/10">
              <Lock className="h-5 w-5 text-teal-400" />
            </div>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)]">{t("title")}</h1>
              <p className="text-sm text-[var(--foreground-muted)]">
                {t("subtitle")}
              </p>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          <button
            onClick={() => fetchAgents(workspaceId)}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] transition hover:border-teal-500/30 hover:text-teal-400"
          >
            <RefreshCw className="h-4 w-4" /> {t("refresh")}
          </button>
        </div>
      </div>

      {/* ── Alerts ── */}
      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-500">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError(null)}><X className="h-4 w-4" /></button>
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm text-emerald-400">
          <Check className="h-4 w-4 shrink-0" />
          <span className="flex-1">{successMsg}</span>
        </div>
      )}

      {/* ── Stats Row ── */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* Trust Score Ring */}
        <div className="flex items-center gap-5 rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
          <TrustScoreRing percent={summary.avgTrustPct} />
          <div>
            <div className="text-[10px] font-black uppercase tracking-[0.22em] text-[var(--foreground-muted)]">{t("avgTrustScore")}</div>
            <div className="mt-1 text-sm text-[var(--foreground-muted)]">{t("acrossCertified", { count: String(summary.certified) })}</div>
          </div>
        </div>
        {/* Running Agents — counts agents that are on (ACTIVE) */}
        <div className="flex flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
          <div className="text-[10px] font-black uppercase tracking-[0.22em] text-[var(--foreground-muted)]">{t("runningAgents")}</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-4xl font-bold text-[var(--foreground)]">{summary.active}</span>
            {summary.off > 0 && (
              <span className="text-lg font-semibold text-[var(--foreground-muted)]">/ {summary.active + summary.off}</span>
            )}
          </div>
          <div className={`mt-1 flex items-center gap-1.5 text-sm ${summary.off > 0 ? "text-amber-400" : "text-[var(--foreground-muted)]"}`}>
            {summary.off > 0 && <PowerOff className="h-3.5 w-3.5" />}
            {summary.off > 0
              ? t("agentsTurnedOff", { count: summary.off })
              : summary.active > 0 ? t("allRunningLive") : t("noneRunning")}
          </div>
        </div>
        {/* Certifications */}
        <div className="flex flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
          <div className="text-[10px] font-black uppercase tracking-[0.22em] text-[var(--foreground-muted)]">{t("certifications")}</div>
          <div className="mt-2 text-4xl font-bold text-[var(--foreground)]">{summary.certified}</div>
          <div className="mt-1 text-sm text-[var(--foreground-muted)]">{t("upToDate")}</div>
        </div>
        {/* Kill Switch — every live agent off at once, or every off agent back on */}
        {(() => {
          const engaged = summary.active === 0 && summary.off > 0;
          const enabled = engaged; // the button's action: true = turn all back on
          const count = engaged ? summary.off : summary.active;
          const nothingToDo = count === 0;
          return (
            <div className={`flex flex-col justify-between rounded-2xl border p-5 transition-colors ${
              engaged ? "border-rose-500/30 bg-rose-500/[0.06]" : "border-[var(--card-border)] bg-[var(--surface)]"
            }`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] font-black uppercase tracking-[0.22em] text-[var(--foreground-muted)]">{t("killSwitch")}</div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  engaged ? "bg-rose-500/15 text-rose-400" : "bg-emerald-500/10 text-emerald-400"
                }`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${engaged ? "bg-rose-400" : "bg-emerald-400 animate-pulse"}`} />
                  {engaged ? t("killSwitchEngaged") : t("killSwitchStandby")}
                </span>
              </div>
              <div className="mt-2 text-sm text-[var(--foreground-muted)]">
                {engaged
                  ? t("killSwitchAllOff", { count: summary.off })
                  : nothingToDo
                    ? t("killSwitchNothingToTurnOff")
                    : t("killSwitchTurnOffHint", { count: summary.active })}
              </div>
              <button
                type="button"
                onClick={() => handleKillSwitch(enabled)}
                disabled={!canToggle || killSwitchBusy || nothingToDo}
                title={!canToggle ? t("killSwitchOwnersOnly") : undefined}
                className={`mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                  engaged
                    ? "bg-emerald-500 text-white hover:bg-emerald-600 focus-visible:ring-emerald-400/60"
                    : "bg-rose-500 text-white hover:bg-rose-600 focus-visible:ring-rose-400/60"
                }`}
              >
                {killSwitchBusy ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : !canToggle ? (
                  <Lock className="h-4 w-4" />
                ) : engaged ? (
                  <PlayCircle className="h-4 w-4" />
                ) : (
                  <PowerOff className="h-4 w-4" />
                )}
                {killSwitchBusy
                  ? engaged ? t("turningOn") : t("turningOff")
                  : engaged ? t("turnAllAgentsOn") : t("turnOffAllAgents")}
              </button>
            </div>
          );
        })()}
      </div>

      {/* ── Validation Pipeline ── */}
      <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
        <div className="mb-6 flex items-baseline gap-2">
          <span className="text-sm font-semibold text-[var(--foreground)]">{t("validationPipeline")}</span>
          <span className="text-sm text-[var(--foreground-muted)]">{t("validationPipelineDesc")}</span>
        </div>
        <div className="flex items-start">
          {PIPELINE_STEPS.map((step, i) => {
            const stepOff = !!step.agent && offAgentNames.has(step.agent.toLowerCase());
            return (
            <div key={step.title} className="flex flex-1 items-start">
              <div
                className={`flex flex-1 flex-col items-center gap-2 px-1 text-center ${stepOff ? "opacity-50" : ""}`}
                title={stepOff ? t("stepAgentOffTitle", { agent: step.agent ?? "" }) : undefined}
              >
                <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${stepOff ? "bg-[var(--background)]" : step.bg}`}>
                  {stepOff
                    ? <PowerOff className="h-5 w-5 text-[var(--foreground-muted)]" />
                    : <step.icon className={`h-5 w-5 ${step.iconCls}`} />}
                </div>
                <span className={`text-xs font-semibold leading-tight text-[var(--foreground)] ${stepOff ? "line-through" : ""}`}>{t(`pipeline.${step.key}.title`)}</span>
                <span className="text-[11px] leading-snug text-[var(--foreground-muted)]">
                  {stepOff ? t("stepTurnedOffSkipped") : t(`pipeline.${step.key}.desc`)}
                </span>
              </div>
              {i < PIPELINE_STEPS.length - 1 && (
                <span className="mt-4 shrink-0 text-sm text-[var(--foreground-muted)]">—</span>
              )}
            </div>
            );
          })}
        </div>
      </div>

      {!loading && !canToggle && agents.length > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--foreground-muted)]">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          {t("switchOwnersOnly")}
        </div>
      )}

      {/* ── Tab filters + Search ── */}
      <div className="flex flex-wrap items-center gap-2">
          {/* All agents pill */}
          <button
            onClick={() => setActiveGroup("all")}
            className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition ${
              activeGroup === "all"
                ? "border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)]"
                : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-teal-400 inline-block" />
            {t("allAgentsCount", { count: String(groupedAgents.all.length) })}
          </button>
          {(["governance", "content", "safety"] as GroupKey[]).map((g) => (
            <button
              key={g}
              onClick={() => setActiveGroup(g)}
              className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition ${
                activeGroup === g
                  ? "border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)]"
                  : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              }`}
            >
              <span className={`h-2 w-2 rounded-full inline-block ${GROUP_META[g].dot}`} />
              {t(`group.${g}.label`)} · {groupedAgents[g].length}
            </button>
          ))}
      </div>

      {/* ── Agent Groups ── */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-2xl bg-[var(--surface)]" />
          ))}
        </div>
      ) : groupedAgents.all.length === 0 ? (
        /* Empty State */
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-500/10">
            <Bot className="h-7 w-7 text-teal-400" />
          </div>
          <h2 className="mt-4 text-xl font-bold text-[var(--foreground)]">
            {agents.length === 0 ? t("emptyNoAgents") : t("emptyNoMatch")}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[var(--foreground-muted)]">
            {agents.length === 0
              ? t("emptyNoAgentsDesc")
              : t("emptyNoMatchDesc")}
          </p>
          {agents.length === 0 && (
            <div className="mx-auto mt-8 grid max-w-4xl gap-4 md:grid-cols-2 xl:grid-cols-4">
              {AGENT_TEMPLATES.slice(0, 8).map((tpl) => (
                <div key={tpl.title} className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4 text-left">
                  <div className="inline-flex items-center rounded-full border border-teal-500/20 bg-teal-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-teal-400">
                    {t("template")}
                  </div>
                  <p className="mt-3 text-sm font-semibold text-[var(--foreground)]">{t(`templates.${tpl.key}.title`)}</p>
                  <p className="mt-1.5 text-xs text-[var(--foreground-muted)]">{t(`templates.${tpl.key}.description`)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {visibleGroups.map((g) => {
            const list = groupedAgents[g];
            if (list.length === 0) return null;
            const meta = GROUP_META[g];
            return (
              <div key={g} className="space-y-3">
                {/* Group header */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
                    <span className="text-sm font-semibold text-[var(--foreground)]">{t(`group.${g}.label`)}</span>
                    <span className="text-sm text-[var(--foreground-muted)]">
                      {t("agentCount", { count: list.length })}
                    </span>
                  </div>
                  <span className="text-sm text-[var(--foreground-muted)]">{t(`group.${g}.desc`)}</span>
                </div>
                {/* Cards */}
                <div className="grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
                  {list.map((agent) => (
                    <AgentCard
                      key={agent.id}
                      agent={agent}
                      group={g}
                      onSandbox={openSandbox}
                      onSafetyCheck={handleRunSafetyChecks}
                      canToggle={canToggle}
                      toggling={actionLoading[agent.id] === "toggle"}
                      onToggle={handleToggle}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
