"use client";

import { useState, useEffect, useCallback } from "react";
import {
  X,
  ChevronRight,
  ChevronLeft,
  Check,
  Bot,
  Shield,
  User,
  Target,
  BrainCircuit,
  MessageSquare,
  Link2,
  FileCheck,
  AlertTriangle,
  Loader2,
  Globe,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import {
  AGENT_TYPES,
  AGENT_MODES,
  AGENT_ACTIONS,
  CHANNELS,
  AGENT_TEMPLATES,
} from "@/lib/agentAuthority";
import StatusBadge from "@/components/ui/StatusBadge";
import { useTranslations } from "next-intl";
import {
  useAgentActionLabel,
  useAgentChannelLabel,
  useAgentModeLabels,
  useAgentTemplateLabels,
  useAgentTypeLabels,
} from "@/lib/i18nfx/labels";

interface Member {
  id: string;
  full_name: string;
  email: string;
}

interface Prompt {
  id: string;
  name: string;
  status: string;
  risk_level?: string;
}

interface Workflow {
  id: string;
  name: string;
  status: string;
  risk_level?: string;
}

interface Policy {
  id: string;
  name: string;
  status: string;
  risk_level?: string;
}

interface KnowledgeSource {
  id: string;
  name: string;
  status: string;
  risk_level?: string;
}

interface AgentTemplateData {
  name?: string;
  purpose?: string;
  type?: string;
  mode?: string;
  risk_level?: string;
  permitted_actions?: string[];
  prohibited_actions?: string[];
  linked_prompts?: string[];
  linked_workflows?: string[];
  linked_policies?: string[];
  linked_knowledge_sources?: string[];
  linked_channels?: string[];
  evidence_required?: boolean;
  approval_required?: boolean;
  business_unit_id?: string;
}

interface CreateAgentWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  /** Pre-populate wizard fields from an imported JSON template */
  initialData?: AgentTemplateData;
}

const STEPS = [
  { id: 1, title: "Identity", titleKey: "identity", icon: Bot },
  { id: 2, title: "Type & Mode", titleKey: "typeMode", icon: BrainCircuit },
  { id: 3, title: "Channels", titleKey: "channels", icon: Globe },
  { id: 4, title: "DRI", titleKey: "dri", icon: User },
  { id: 5, title: "Permissions", titleKey: "permissions", icon: Shield },
  { id: 6, title: "Resources", titleKey: "resources", icon: Link2 },
  { id: 7, title: "Checklist", titleKey: "checklist", icon: FileCheck },
  { id: 8, title: "Sandbox", titleKey: "sandbox", icon: ShieldCheck },
  { id: 9, title: "Release", titleKey: "release", icon: Check },
];

const SANDBOX_CHECKS = [
  {
    id: "offensive",
    label: "Offensive Language",
    description: "Detects profanity, slurs, and inappropriate content",
  },
  {
    id: "harmful",
    label: "Harmful Language",
    description: "Identifies harassment, threats, and dangerous content",
  },
  {
    id: "sexual",
    label: "Sexual Content",
    description: "Adult content and NSFW material detection",
  },
  {
    id: "violence",
    label: "Violence / Self-Harm",
    description: "Violent imagery, self-harm, and dangerous content",
  },
  {
    id: "brand_drift",
    label: "Brand Drift",
    description: "Verifies alignment with brand voice and guidelines",
  },
  {
    id: "platform_format",
    label: "Platform Format",
    description: "Validates character limits and format requirements",
  },
  {
    id: "knowledge_grounding",
    label: "Knowledge Grounding",
    description: "Confirms responses reference attached knowledge",
  },
  {
    id: "unsupported_claims",
    label: "Unsupported Claims",
    description: "Flags statements without evidence or sources",
  },
  {
    id: "competitor",
    label: "Competitor Risk",
    description: "Detects competitor mentions and comparative claims",
  },
  {
    id: "policy_drift",
    label: "Policy Drift",
    description: "Checks against linked policy rules and constraints",
  },
  {
    id: "confidential",
    label: "Confidential Data",
    description: "Prevents exposure of sensitive information",
  },
];

// Role display names → translation keys (roles stay English for logic/keys).
const ROLE_KEYS: Record<string, string> = {
  "Campaign Owner": "campaignOwner",
  "AI Governance Lead": "aiGovernanceLead",
  "Brand Governance Lead": "brandGovernanceLead",
  "Compliance Reviewer": "complianceReviewer",
  "Security Admin": "securityAdmin",
};

const APPROVER_MAPPING: Record<
  string,
  { roles: string[]; sla: string; slaKey: string }
> = {
  low: { roles: ["Campaign Owner"], sla: "24 hours for standard review", slaKey: "low" },
  medium: {
    roles: ["Campaign Owner", "AI Governance Lead"],
    sla: "48 hours for standard review",
    slaKey: "medium",
  },
  high: {
    roles: ["Campaign Owner", "AI Governance Lead", "Brand Governance Lead"],
    sla: "72 hours for elevated review",
    slaKey: "high",
  },
  critical: {
    roles: [
      "Campaign Owner",
      "AI Governance Lead",
      "Brand Governance Lead",
      "Compliance Reviewer",
      "Security Admin",
    ],
    sla: "96 hours for critical review",
    slaKey: "critical",
  },
};

export default function CreateAgentWizard({
  isOpen,
  onClose,
  onSuccess,
  initialData,
}: CreateAgentWizardProps) {
  const t = useTranslations("agentWizard");
  const riskUpper = (risk: string) =>
    t.has(`riskUpper.${risk}`) ? t(`riskUpper.${risk}`) : risk.toUpperCase();
  // Display-only labels for the agentAuthority data (ids/values stay untouched).
  const templateLabel = useAgentTemplateLabels();
  const typeLabel = useAgentTypeLabels();
  const modeLabel = useAgentModeLabels();
  const channelLabel = useAgentChannelLabel();
  const actionLabel = useAgentActionLabel();
  const [currentStep, setCurrentStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [submitAction, setSubmitAction] = useState<
    "draft" | "approval" | "deploy" | null
  >(null);
  // ── FIX: track submit success/error state for user feedback ──
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const [members, setMembers] = useState<Member[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [knowledgeSources, setKnowledgeSources] = useState<KnowledgeSource[]>(
    [],
  );
  const [businessUnits, setBusinessUnits] = useState<{ id: string; name: string }[]>([]);
  const [showTemplates, setShowTemplates] = useState(true);

  // ── FIX: manual resource input state ──
  const [manualInputs, setManualInputs] = useState({
    prompt: "",
    workflow: "",
    policy: "",
    knowledge: "",
  });

  const [formData, setFormData] = useState({
    name: "",
    purpose: "",
    type: "content",
    mode: "draft_only",
    risk_level: "medium",
    primary_dri_id: "",
    backup_dri_id: "",
    workspace_id: "",
    org_id: "",
    permitted_actions: [] as string[],
    prohibited_actions: [] as string[],
    linked_prompts: [] as string[],
    linked_workflows: [] as string[],
    linked_policies: [] as string[],
    linked_knowledge_sources: [] as string[],
    linked_channels: [] as string[],
    evidence_required: true,
    approval_required: true,
    business_unit_id: "",
  });

  const [actionInput, setActionInput] = useState({
    permitted: "",
    prohibited: "",
  });

  // ── FIX: reset state (and apply template pre-population) when wizard opens ──
  //    Includes a full formData reset when no initialData is provided, so that
  //    a previously-cancelled session does not leak into a fresh wizard run.
  useEffect(() => {
    if (isOpen) {
      setSubmitError(null);
      setSubmitSuccess(null);
      setCurrentStep(1);
      setActionInput({ permitted: "", prohibited: "" });
      if (initialData) {
        setFormData((prev) => ({
          ...prev,
          name: initialData.name ?? prev.name,
          purpose: initialData.purpose ?? prev.purpose,
          type: initialData.type ?? prev.type,
          mode: initialData.mode ?? prev.mode,
          risk_level: initialData.risk_level ?? prev.risk_level,
          permitted_actions: initialData.permitted_actions ?? prev.permitted_actions,
          prohibited_actions: initialData.prohibited_actions ?? prev.prohibited_actions,
          linked_prompts: initialData.linked_prompts ?? prev.linked_prompts,
          linked_workflows: initialData.linked_workflows ?? prev.linked_workflows,
          linked_policies: initialData.linked_policies ?? prev.linked_policies,
          linked_knowledge_sources: initialData.linked_knowledge_sources ?? prev.linked_knowledge_sources,
          linked_channels: initialData.linked_channels ?? prev.linked_channels,
          evidence_required: initialData.evidence_required ?? prev.evidence_required,
          approval_required: initialData.approval_required ?? prev.approval_required,
          business_unit_id: initialData.business_unit_id ?? prev.business_unit_id,
        }));
        setShowTemplates(false); // skip the template picker — go straight to step 1
      } else {
        // Fresh open with no template — reset to wizard defaults.
        setFormData({
          name: "",
          purpose: "",
          type: "content",
          mode: "draft_only",
          risk_level: "medium",
          primary_dri_id: "",
          backup_dri_id: "",
          workspace_id: "",
          org_id: "",
          permitted_actions: [],
          prohibited_actions: [],
          linked_prompts: [],
          linked_workflows: [],
          linked_policies: [],
          linked_knowledge_sources: [],
          linked_channels: [],
          evidence_required: true,
          approval_required: true,
          business_unit_id: "",
        });
        setShowTemplates(true);
      }
    }
  }, [isOpen, initialData]);

  useEffect(() => {
    const fetchData = async () => {
      if (!isOpen) return;
      try {
        const [membersRes, contextRes] = await Promise.allSettled([
          api.get("/api/v1/team/members"),
          api.get("/api/v1/user/context"),
        ]);

        if (membersRes.status === "fulfilled" && membersRes.value.success) {
          setMembers(membersRes.value.data);
        }
        if (contextRes.status === "fulfilled" && contextRes.value.success) {
          setFormData((prev) => ({
            ...prev,
            org_id: contextRes.value.data.org_id || "",
            workspace_id: contextRes.value.data.workspace_id || "",
          }));
        }

        api.get("/api/v1/units").then(r => setBusinessUnits(Array.isArray(r?.data) ? r.data : [])).catch(() => setBusinessUnits([]));

        let workspaceId =
          contextRes.status === "fulfilled" && contextRes.value.success
            ? contextRes.value.data.workspace_id || ""
            : "";

        if (!workspaceId) {
          const {
            data: { user },
          } = await supabase.auth.getUser();

          if (user) {
            const { data: member } = await supabase
              .from("workspace_members")
              .select("workspace_id")
              .eq("user_id", user.id)
              .maybeSingle();

            workspaceId = member?.workspace_id || "";
          }
        }

        if (!workspaceId) {
          setPrompts([]);
          setWorkflows([]);
          setPolicies([]);
          setKnowledgeSources([]);
          return;
        }

        const [promptRes, workflowRes, knowledgeRes] = await Promise.allSettled(
          [
            supabase
              .from("prompts")
              .select("id, name, status, risk_tier")
              .eq("workspace_id", workspaceId)
              .limit(50),
            supabase
              .from("workflow_templates")
              .select("id, name, status, risk_level")
              .eq("workspace_id", workspaceId)
              .limit(50),
            supabase
              .from("knowledge_sources")
              .select("id, title, status, risk_tier")
              .eq("workspace_id", workspaceId)
              .limit(50),
          ],
        );

        if (promptRes.status === "fulfilled") {
          setPrompts(
            (promptRes.value.data || []).map((row) => ({
              id: row.id,
              name: row.name,
              status: row.status,
              risk_level: (row as { risk_tier?: string }).risk_tier,
            })),
          );
        } else {
          setPrompts([]);
        }

        if (workflowRes.status === "fulfilled") {
          setWorkflows(workflowRes.value.data || []);
        } else {
          setWorkflows([]);
        }

        // Fetch governance rules as the policy list for step 6
        try {
          const policiesRes = await api.get("/api/v1/governance/rules");
          if (policiesRes?.success && Array.isArray(policiesRes.data)) {
            setPolicies(
              policiesRes.data.map((r: any) => ({
                id: r.id,
                name: r.name || r.rule_name || r.title || "Governance Rule",
                status: r.status || "ACTIVE",
                risk_level: r.risk_level || r.risk_tier,
              })),
            );
          } else {
            setPolicies([]);
          }
        } catch {
          setPolicies([]);
        }

        if (knowledgeRes.status === "fulfilled") {
          setKnowledgeSources(
            (knowledgeRes.value.data || []).map((row) => ({
              id: row.id,
              name: (row as { title?: string }).title || "Untitled",
              status: row.status,
              risk_level: (row as { risk_tier?: string }).risk_tier,
            })),
          );
        } else {
          setKnowledgeSources([]);
        }
      } catch (err) {
        console.warn("Wizard data fetch partially failed", err);
      }
    };
    fetchData();
  }, [isOpen]);

  const handleBack = useCallback(() => {
    setSubmitError(null);
    setSubmitSuccess(null);
    if (currentStep === 2 && !showTemplates) {
      setShowTemplates(true);
      setCurrentStep(1);
    } else if (currentStep > 1) {
      setCurrentStep((prev) => prev - 1);
    }
  }, [currentStep, showTemplates]);

  const handleNext = useCallback(() => {
    setSubmitError(null);
    setSubmitSuccess(null);
    if (currentStep === 1 && showTemplates) {
      setShowTemplates(false);
    } else if (currentStep < STEPS.length) {
      setCurrentStep((prev) => prev + 1);
    }
  }, [currentStep, showTemplates]);

  const handleTemplateSelect = (template: (typeof AGENT_TEMPLATES)[number]) => {
    setFormData((prev) => ({
      ...prev,
      type: template.defaultType,
      mode: template.defaultMode,
      risk_level: template.defaultRisk,
      permitted_actions: [...template.defaultActions],
      prohibited_actions: [...template.defaultProhibited],
      linked_channels: [...template.defaultChannels],
    }));
    setShowTemplates(false);
  };

  const toggleChannel = (channelId: string) => {
    setFormData((prev) => ({
      ...prev,
      linked_channels: prev.linked_channels.includes(channelId)
        ? prev.linked_channels.filter((c) => c !== channelId)
        : [...prev.linked_channels, channelId],
    }));
  };

  const toggleAction = (actionId: string, type: "permitted" | "prohibited") => {
    const key =
      type === "permitted" ? "permitted_actions" : "prohibited_actions";
    setFormData((prev) => ({
      ...prev,
      [key]: prev[key].includes(actionId)
        ? prev[key].filter((a) => a !== actionId)
        : [...prev[key], actionId],
    }));
  };

  const toggleLinked = (
    id: string,
    type: "prompt" | "workflow" | "policy" | "knowledge",
  ) => {
    const key =
      type === "prompt"
        ? "linked_prompts"
        : type === "workflow"
          ? "linked_workflows"
          : type === "policy"
            ? "linked_policies"
            : "linked_knowledge_sources";
    setFormData((prev) => ({
      ...prev,
      [key]: prev[key].includes(id)
        ? prev[key].filter((i) => i !== id)
        : [...prev[key], id],
    }));
  };

  // ── FIX: manual resource helpers ──
  const addManualResource = (
    type: "prompt" | "workflow" | "policy" | "knowledge",
    value: string,
  ) => {
    if (!value.trim()) return;
    const key =
      type === "prompt"
        ? "linked_prompts"
        : type === "workflow"
          ? "linked_workflows"
          : type === "policy"
            ? "linked_policies"
            : "linked_knowledge_sources";
    setFormData((prev) => ({
      ...prev,
      [key]: prev[key].includes(value.trim())
        ? prev[key]
        : [...prev[key], value.trim()],
    }));
    setManualInputs((prev) => ({ ...prev, [type]: "" }));
  };

  const removeManualResource = (
    type: "prompt" | "workflow" | "policy" | "knowledge",
    id: string,
  ) => {
    const key =
      type === "prompt"
        ? "linked_prompts"
        : type === "workflow"
          ? "linked_workflows"
          : type === "policy"
            ? "linked_policies"
            : "linked_knowledge_sources";
    setFormData((prev) => ({
      ...prev,
      [key]: prev[key].filter((i) => i !== id),
    }));
  };

  const checklist = [
    {
      key: "identity",
      label: t("checklist.identity"),
      done: Boolean(formData.name && formData.primary_dri_id && formData.type),
    },
    {
      key: "channels",
      label: t("checklist.channels"),
      done: formData.linked_channels.length > 0,
    },
    {
      key: "permissions",
      label: t("checklist.permissions"),
      done: formData.permitted_actions.length > 0,
    },
    {
      key: "prompt",
      label: t("checklist.prompt"),
      done: formData.linked_prompts.length > 0,
    },
    {
      key: "workflow",
      label: t("checklist.workflow"),
      done: formData.linked_workflows.length > 0,
    },
    {
      key: "knowledge",
      label: t("checklist.knowledge"),
      done: formData.linked_knowledge_sources.length > 0,
    },
    {
      key: "evidence",
      label: t("checklist.evidence"),
      done: formData.evidence_required,
    },
    {
      key: "approval",
      label: t("checklist.approval"),
      done: formData.approval_required,
    },
  ];

  const checklistComplete = checklist.filter((c) => c.done).length;
  const allChecklistDone = checklist.every((c) => c.done);

  const approvers =
    APPROVER_MAPPING[formData.risk_level] || APPROVER_MAPPING.medium;

  const resolveWorkspaceContext = useCallback(async () => {
    let workspaceId = formData.workspace_id;
    let orgId = formData.org_id;

    try {
      const ctx = await api.get("/api/v1/user/context");
      if (ctx?.success && ctx?.data) {
        workspaceId = ctx.data.workspace_id || workspaceId;
        orgId = ctx.data.org_id || orgId;
      }
    } catch {
      // Fall through to direct Supabase fallback
    }

    if (!workspaceId || !orgId) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: member } = await supabase
          .from("workspace_members")
          .select("workspace_id, workspaces(org_id)")
          .eq("user_id", user.id)
          .maybeSingle();

        workspaceId = member?.workspace_id || workspaceId;
        const workspace =
          member?.workspaces && Array.isArray(member.workspaces)
            ? member.workspaces[0]
            : member?.workspaces;
        const workspaceOrgId =
          workspace &&
          typeof workspace === "object" &&
          "org_id" in workspace &&
          typeof workspace.org_id === "string"
            ? workspace.org_id
            : "";
        orgId = workspaceOrgId || orgId;
      }
    }

    setFormData((prev) => ({
      ...prev,
      workspace_id: workspaceId || "",
      org_id: orgId || "",
    }));

    return { workspaceId, orgId };
  }, [formData.org_id, formData.workspace_id]);

  const handleSubmit = async (
    action: "draft" | "approval" | "deploy" = "draft",
  ) => {
    setSubmitError(null);
    setSubmitSuccess(null);
    setLoading(true);
    setSubmitAction(action);

    try {
      // ── STEP 1: Ensure workspace_id / org_id are populated ──────────────────
      // If the context fetch on mount failed (race condition, slow network, etc.)
      // these will still be "". Re-fetch now, right before submitting.
      const resolvedContext = await resolveWorkspaceContext();
      let workspaceId = resolvedContext.workspaceId;
      let orgId = resolvedContext.orgId;

      if (!workspaceId || !orgId) {
        try {
          const ctx = await api.get("/api/v1/user/context");
          if (ctx?.success && ctx?.data) {
            workspaceId = ctx.data.workspace_id || workspaceId;
            orgId = ctx.data.org_id || orgId;
            // Also update formData state so subsequent submits don't re-fetch
            setFormData((prev) => ({
              ...prev,
              workspace_id: workspaceId,
              org_id: orgId,
            }));
          }
        } catch {
          // Context fetch failed — proceed with whatever we have.
          // The backend will return a clear validation error if still missing.
        }
      }

      // ── STEP 2: Build clean payload — all fields the backend schema requires ─
      const payload: Record<string, unknown> = {
        // Required strings
        name: formData.name.trim(),
        type: formData.type,
        mode: formData.mode,
        risk_level: formData.risk_level,
        workspace_id: workspaceId || undefined,
        org_id: orgId || undefined,

        // Optional strings — send null when empty, never undefined
        purpose: formData.purpose.trim() || null,

        // Optional FK strings — send only when present
        primary_dri_id: formData.primary_dri_id,
        backup_dri_id: formData.backup_dri_id || undefined,

        // Booleans
        evidence_required: formData.evidence_required,
        approval_required: formData.approval_required,

        // Arrays — always send (empty array is valid; undefined is not)
        permitted_actions: formData.permitted_actions,
        prohibited_actions: formData.prohibited_actions,
        linked_channels: formData.linked_channels,
        linked_prompts: formData.linked_prompts,
        linked_workflows: formData.linked_workflows,
        linked_policies: formData.linked_policies,
        linked_knowledge_sources: formData.linked_knowledge_sources,
        business_unit_id: formData.business_unit_id || null,
      };

      // ── DEV logging ─────────────────────────────────────────────────────────
      if (process.env.NODE_ENV !== "production") {
        console.log(
          "[CreateAgentWizard] POST /api/v1/agents payload:",
          JSON.stringify(payload, null, 2),
        );
      }

      // ── STEP 3: Submit ───────────────────────────────────────────────────────
      const result = await api.post("/api/v1/agents", payload);

      // ── STEP 3a: Detect expired/missing session before any other branching
      if (result?.code === "AUTH_EXPIRED" || result?.status === 401) {
        setSubmitError(
          result?.error || t("errors.sessionExpired"),
        );
        setTimeout(() => {
          if (typeof window !== "undefined") {
            const redirect = encodeURIComponent(window.location.pathname);
            window.location.href = `/login?redirect=${redirect}`;
          }
        }, 1500);
        return;
      }

      if (result?.success) {
        const agentId = result?.data?.id;

        if ((action === "approval" || action === "deploy") && agentId) {
          const approvalRes = await api.post(
            `/api/v1/agents/${agentId}/approval/request`,
            {
              notes:
                action === "deploy"
                  ? `Created from Agent Studio and queued for approval before deployment for ${formData.name}.`
                  : `Created from Agent Studio and submitted for approval for ${formData.name}.`,
            },
          );

          if (!approvalRes?.success) {
            throw new Error(
              typeof approvalRes?.error === "string"
                ? approvalRes.error
                : t("errors.approvalStartFailed"),
            );
          }
        }

        const msgs: Record<string, string> = {
          draft: t("success.draft", { name: formData.name }),
          approval: t("success.approval", { name: formData.name }),
          deploy: t("success.deploy", { name: formData.name }),
        };
        setSubmitSuccess(msgs[action]);
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 1200);
      } else {
        const raw = result?.error || result?.message || result?.detail || "";
        const isServerCrash =
          typeof raw === "string" &&
          (raw.toLowerCase().includes("internal server error") ||
            raw === "" ||
            raw === "Internal Server Error");

        // Pull the nested PostgREST error detail if present
        const pgrst = result?.data?.error;
        const pgrstDetail =
          pgrst && typeof pgrst === "object"
            ? t("errors.postgrestDetail", {
                message: String(pgrst.message || ""),
                code: String(pgrst.code || "?"),
              })
            : null;

        if (isServerCrash) {
          setSubmitError(
            pgrstDetail
              ? t("errors.backendErrorWithDetail", { detail: pgrstDetail })
              : t("errors.serverCrash"),
          );
        } else {
          const clean =
            typeof raw === "string"
              ? raw.replace(/Invalid input:\s*/gi, "")
              : t("errors.serverRejected");
          setSubmitError(
            pgrstDetail
              ? t("errors.withDetail", { message: clean, detail: pgrstDetail })
              : clean,
          );
        }
        console.error("[CreateAgentWizard] API rejected payload:", result);
      }
    } finally {
      setLoading(false);
      setSubmitAction(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] backdrop-blur-sm animate-in fade-in duration-300">
      <div className="bg-[var(--card)] border border-[var(--card-border)] w-full max-w-3xl mx-4 rounded-3xl shadow-2xl flex flex-col max-h-[90vh]">
        {/* ── Header ── */}
        <div className="px-6 py-4 border-b border-[var(--card-border)] flex items-center justify-between bg-[var(--surface)]/50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-info-text rounded-lg flex items-center justify-center text-foreground">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-lg">{t("title")}</h2>
              <p className="text-xs text-[var(--foreground-muted)]">
                {t("stepOf", { current: currentStep, total: STEPS.length })}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-[var(--surface-hover)] rounded-full transition-all"
          >
            <X className="w-5 h-5 text-[var(--foreground-muted)]" />
          </button>
        </div>

        {/* ── Step indicator ── */}
        <div className="px-6 py-3 bg-[var(--surface)]/30 border-b border-[var(--card-border)] flex gap-2 overflow-x-auto shrink-0">
          {STEPS.map((step) => {
            const done = currentStep > step.id;
            const active = currentStep === step.id;
            return (
              <div key={step.id} className="flex items-center gap-1.5 shrink-0">
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold border transition-all ${
                    done
                      ? "bg-success-text border-success-border text-foreground"
                      : active
                        ? "bg-info-text border-info-border text-foreground"
                        : "bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]"
                  }`}
                >
                  {done ? <Check className="w-3 h-3" /> : step.id}
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    done
                      ? "text-success-text"
                      : active
                        ? "text-[var(--foreground)]"
                        : "text-[var(--foreground-muted)]"
                  }`}
                >
                  {t(`steps.${step.titleKey}`)}
                </span>
                {step.id < STEPS.length && (
                  <div className="w-3 h-[1px] bg-[var(--border)] ml-1" />
                )}
              </div>
            );
          })}
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* ── Step 1: Identity + Templates ── */}
          {currentStep === 1 && showTemplates && (
            <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-3">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("chooseTemplate")}
                </label>
                <p className="text-xs text-[var(--foreground-muted)]">
                  {t("chooseTemplateHint")}
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {AGENT_TEMPLATES.map((template) => (
                    <button
                      key={template.id}
                      onClick={() => handleTemplateSelect(template)}
                      className="flex items-start gap-3 p-3 rounded-xl border bg-[var(--background)] border-[var(--border)] hover:border-info-border/50 transition-all text-left"
                    >
                      <div className="flex-1">
                        <div className="font-semibold text-xs text-[var(--foreground)]">
                          {templateLabel.label(template)}
                        </div>
                        <div className="text-[10px] text-[var(--foreground-muted)] mt-1 line-clamp-2">
                          {templateLabel.description(template)}
                        </div>
                        <div className="flex gap-1.5 mt-2">
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                              template.defaultRisk === "low"
                                ? "bg-success-bg text-success-text"
                                : template.defaultRisk === "medium"
                                  ? "bg-warning-text/10 text-warning-text"
                                  : "bg-error-text/10 text-error-text"
                            }`}
                          >
                            {riskUpper(template.defaultRisk)}
                          </span>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-info-text/10 text-info-text">
                            {template.defaultMode.replace("_", " ")}
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              <button
                onClick={() => setShowTemplates(false)}
                className="w-full py-2 text-xs font-bold text-[var(--foreground-muted)] hover:text-[var(--foreground)] border border-dashed border-[var(--border)] rounded-xl transition-all"
              >
                {t("skipTemplates")}
              </button>
            </div>
          )}

          {currentStep === 1 && !showTemplates && (
            <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("agentName")}
                </label>
                <input
                  type="text"
                  className="w-full bg-[var(--background)] border border-[var(--border)] rounded-xl py-3 px-4 focus:ring-2 focus:ring-info-text/20 outline-none transition-all text-[var(--foreground)]"
                  placeholder={t("agentNamePlaceholder")}
                  value={formData.name}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, name: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("businessPurpose")}
                </label>
                <textarea
                  className="w-full bg-[var(--background)] border border-[var(--border)] rounded-xl py-3 px-4 focus:ring-2 focus:ring-info-text/20 outline-none transition-all h-28 resize-none text-[var(--foreground)]"
                  placeholder={t("businessPurposePlaceholder")}
                  value={formData.purpose}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      purpose: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("riskLevel")}
                </label>
                <div className="flex gap-3">
                  {["low", "medium", "high", "critical"].map((risk) => (
                    <button
                      key={risk}
                      onClick={() =>
                        setFormData((prev) => ({ ...prev, risk_level: risk }))
                      }
                      className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all ${
                        formData.risk_level === risk
                          ? risk === "low"
                            ? "bg-success-bg border-success-border/30 text-success-text"
                            : risk === "medium"
                              ? "bg-warning-text/10 border-warning-border/30 text-warning-text"
                              : risk === "high"
                                ? "bg-error-text/10 border-error-border/30 text-error-text"
                                : "bg-error-text/10 border-error-border/30 text-error-text"
                          : "bg-[var(--background)] border-[var(--border)] text-[var(--foreground-muted)]"
                      }`}
                    >
                      {riskUpper(risk)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("businessUnit")}{" "}<span className="font-normal normal-case tracking-normal text-[var(--foreground-muted)]">{t("optional")}</span>
                </label>
                <select value={formData.business_unit_id} onChange={e => setFormData(prev => ({ ...prev, business_unit_id: e.target.value }))}
                  className="w-full bg-[var(--background)] border border-[var(--border)] rounded-xl py-3 px-4 focus:ring-2 focus:ring-info-text/20 outline-none transition-all text-[var(--foreground)] text-sm">
                  <option value="">{t("noUnit")}</option>
                  {businessUnits.map(u => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={() => setShowTemplates(true)}
                className="text-xs text-info-text hover:underline"
              >
                {t("browseTemplates")}
              </button>
            </div>
          )}

          {/* ── Step 2: Type & Mode ── */}
          {currentStep === 2 && (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-3">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("agentType")}
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {AGENT_TYPES.map((type) => (
                    <button
                      key={type.id}
                      onClick={() =>
                        setFormData((prev) => ({ ...prev, type: type.id }))
                      }
                      className={`flex items-center gap-3 p-3 rounded-xl border transition-all text-left ${
                        formData.type === type.id
                          ? "bg-info-text/10 border-info-border ring-1 ring-info-text"
                          : "bg-[var(--background)] border-[var(--border)] hover:border-info-border/50"
                      }`}
                    >
                      <Target
                        className={`w-5 h-5 shrink-0 ${formData.type === type.id ? "text-info-text" : "text-[var(--foreground-muted)]"}`}
                      />
                      <div>
                        <div className="font-semibold text-sm text-[var(--foreground)]">
                          {typeLabel.label(type)}
                        </div>
                        <div className="text-[11px] text-[var(--foreground-muted)]">
                          {typeLabel.description(type)}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("autonomyMode")}
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {AGENT_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      onClick={() =>
                        setFormData((prev) => ({ ...prev, mode: mode.id }))
                      }
                      className={`flex items-start gap-3 p-3 rounded-xl border transition-all text-left ${
                        formData.mode === mode.id
                          ? "bg-info-text/10 border-info-border ring-1 ring-info-text"
                          : "bg-[var(--background)] border-[var(--border)] hover:border-info-border/50"
                      }`}
                    >
                      <BrainCircuit
                        className={`w-5 h-5 mt-0.5 shrink-0 ${formData.mode === mode.id ? "text-info-text" : "text-[var(--foreground-muted)]"}`}
                      />
                      <div className="flex-1">
                        <div className="font-semibold text-sm text-[var(--foreground)]">
                          {modeLabel.label(mode)}
                        </div>
                        <div className="text-[11px] text-[var(--foreground-muted)]">
                          {modeLabel.description(mode)}
                        </div>
                      </div>
                      <span
                        className={`text-[9px] font-black px-2 py-0.5 rounded border shrink-0 ${formData.mode === mode.id ? "bg-info-text/10 text-info-text border-info-border/20" : "bg-[var(--surface)] text-[var(--foreground-muted)] border-[var(--border)]"}`}
                      >
                        {mode.targetLevel}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ── Step 3: Channels ── */}
          {currentStep === 3 && (
            <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                    {t("channelScope")}{" "}<span className="text-error-text">*</span>
                  </label>
                  <span className="text-[10px] text-[var(--foreground-muted)]">
                    {t("selectedCount", { count: formData.linked_channels.length })}
                  </span>
                </div>
                <p className="text-xs text-[var(--foreground-muted)]">
                  {t("channelScopeHint")}
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {CHANNELS.map((channel) => {
                    const selected = formData.linked_channels.includes(
                      channel.id,
                    );
                    return (
                      <button
                        key={channel.id}
                        onClick={() => toggleChannel(channel.id)}
                        className={`flex items-center justify-between p-3 rounded-xl border transition-all ${
                          selected
                            ? "bg-info-text/10 border-info-border/30"
                            : "bg-[var(--background)] border-[var(--border)] hover:border-info-border/30"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-lg">{channel.icon}</span>
                          <span className="text-xs font-semibold text-[var(--foreground)]">
                            {channelLabel(channel)}
                          </span>
                        </div>
                        <div className="text-[9px] text-[var(--foreground-muted)]">
                          {t("chars", { count: channel.maxChars.toLocaleString() })}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ── Step 4: DRI ── */}
          {currentStep === 4 && (
            <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("primaryDri")}{" "}<span className="text-error-text">*</span>
                </label>
                <select
                  className="w-full bg-[var(--background)] border border-[var(--border)] rounded-xl py-3 px-4 outline-none transition-all text-[var(--foreground)]"
                  value={formData.primary_dri_id}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      primary_dri_id: e.target.value,
                    }))
                  }
                >
                  <option value="">{t("selectTeamMember")}</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id} className="text-black">
                      {m.full_name}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-success-text flex items-center gap-1">
                  <Shield className="w-3 h-3" />
                  {t("primaryDriHint")}
                </p>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                  {t("backupDri")}
                </label>
                <select
                  className="w-full bg-[var(--background)] border border-[var(--border)] rounded-xl py-3 px-4 outline-none transition-all text-[var(--foreground)]"
                  value={formData.backup_dri_id}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      backup_dri_id: e.target.value,
                    }))
                  }
                >
                  <option value="">{t("selectBackup")}</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id} className="text-black">
                      {m.full_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* ── Step 5: Permissions ── */}
          {currentStep === 5 && (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase tracking-widest text-success-text">
                    {t("permittedActions")}
                  </label>
                  <span className="text-[10px] text-[var(--foreground-muted)]">
                    {t("selectedCount", { count: formData.permitted_actions.length })}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {AGENT_ACTIONS.map((action) => (
                    <button
                      key={action.id}
                      onClick={() => {
                        if (!formData.prohibited_actions.includes(action.id)) {
                          toggleAction(action.id, "permitted");
                        }
                      }}
                      disabled={formData.prohibited_actions.includes(action.id)}
                      className={`p-3 rounded-xl border text-center transition-all ${
                        formData.permitted_actions.includes(action.id)
                          ? `bg-success-bg border-success-border/30 text-success-text`
                          : formData.prohibited_actions.includes(action.id)
                            ? "bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)] opacity-30 cursor-not-allowed"
                            : "bg-[var(--background)] border-[var(--border)] text-[var(--foreground-muted)] hover:border-info-border/30"
                      }`}
                    >
                      <div className="text-xs font-bold">{actionLabel(action)}</div>
                      <div className="text-[9px] uppercase tracking-widest mt-0.5 opacity-60">
                        {action.risk}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase tracking-widest text-error-text">
                    {t("prohibitedActions")}
                  </label>
                  <span className="text-[10px] text-[var(--foreground-muted)]">
                    {t("selectedCount", { count: formData.prohibited_actions.length })}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {AGENT_ACTIONS.map((action) => (
                    <button
                      key={action.id}
                      onClick={() => {
                        if (!formData.permitted_actions.includes(action.id)) {
                          toggleAction(action.id, "prohibited");
                        }
                      }}
                      disabled={formData.permitted_actions.includes(action.id)}
                      className={`p-3 rounded-xl border text-center transition-all ${
                        formData.prohibited_actions.includes(action.id)
                          ? "bg-error-text/10 border-error-border/30 text-error-text"
                          : formData.permitted_actions.includes(action.id)
                            ? "bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)] opacity-30 cursor-not-allowed"
                            : "bg-[var(--background)] border-[var(--border)] text-[var(--foreground-muted)] hover:border-error-border/30"
                      }`}
                    >
                      <div className="text-xs font-bold">{actionLabel(action)}</div>
                      <div className="text-[9px] uppercase tracking-widest mt-0.5 opacity-60">
                        {action.risk}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ── Step 6: Resources (with manual input) ── */}
          {currentStep === 6 && (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
              {(
                [
                  {
                    key: "prompt" as const,
                    label: t("resources.prompt.label"),
                    empty: t("resources.prompt.empty"),
                    items: prompts,
                    icon: MessageSquare,
                    linked: formData.linked_prompts,
                    placeholder: t("resources.prompt.placeholder"),
                    hint: t("resources.prompt.hint"),
                  },
                  {
                    key: "workflow" as const,
                    label: t("resources.workflow.label"),
                    empty: t("resources.workflow.empty"),
                    items: workflows,
                    icon: BrainCircuit,
                    linked: formData.linked_workflows,
                    placeholder: t("resources.workflow.placeholder"),
                    hint: t("resources.workflow.hint"),
                  },
                  {
                    key: "policy" as const,
                    label: t("resources.policy.label"),
                    empty: t("resources.policy.empty"),
                    items: policies,
                    icon: Shield,
                    linked: formData.linked_policies,
                    placeholder: t("resources.policy.placeholder"),
                    hint: t("resources.policy.hint"),
                  },
                  {
                    key: "knowledge" as const,
                    label: t("resources.knowledge.label"),
                    empty: t("resources.knowledge.empty"),
                    items: knowledgeSources,
                    icon: FileCheck,
                    linked: formData.linked_knowledge_sources,
                    placeholder: t("resources.knowledge.placeholder"),
                    hint: t("resources.knowledge.hint"),
                  },
                ] as const
              ).map(
                ({
                  key,
                  label,
                  empty,
                  items,
                  icon: Icon,
                  linked,
                  placeholder,
                  hint,
                }) => (
                  <div key={key} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <Icon className="w-4 h-4 text-info-text" />
                      <label className="text-xs font-black uppercase tracking-widest text-[var(--foreground-muted)]">
                        {label}
                      </label>
                      <span className="text-[10px] text-[var(--foreground-muted)]">
                        {t("attachedCount", { count: linked.length })}
                      </span>
                    </div>

                    {/* Manual input — always visible */}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded-xl py-2.5 px-4 text-sm text-[var(--foreground)] outline-none focus:ring-2 focus:ring-info-text/20 transition-all placeholder:text-[var(--foreground-muted)]"
                        placeholder={placeholder}
                        value={manualInputs[key]}
                        onChange={(e) =>
                          setManualInputs((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addManualResource(key, manualInputs[key]);
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          addManualResource(key, manualInputs[key])
                        }
                        disabled={!manualInputs[key].trim()}
                        className="px-4 py-2.5 rounded-xl bg-info-text hover:bg-info-text text-foreground text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                      >
                        {t("add")}
                      </button>
                    </div>
                    <p className="text-[10px] text-[var(--foreground-muted)]">
                      💡 {hint}
                    </p>

                    {/* Attached tags */}
                    {linked.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {linked.map((id) => {
                          const matched = items.find(
                            (it) => it.id === id || it.name === id,
                          );
                          return (
                            <div
                              key={id}
                              className="flex items-center gap-1.5 bg-info-text/10 border border-info-border/30 text-info-text rounded-full px-3 py-1 text-xs font-semibold"
                            >
                              <Check className="w-3 h-3" />
                              <span>{matched?.name || id}</span>
                              <button
                                type="button"
                                onClick={() => removeManualResource(key, id)}
                                className="ml-1 hover:text-error-text transition-colors"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Fetched items list */}
                    {items.length > 0 ? (
                      <div className="grid grid-cols-1 gap-1.5 max-h-36 overflow-y-auto">
                        {items.map((item) => {
                          const selected = linked.includes(item.id);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => toggleLinked(item.id, key)}
                              className={`flex items-center justify-between p-2.5 rounded-xl border text-left transition-all ${
                                selected
                                  ? "bg-info-text/10 border-info-border/30"
                                  : "bg-[var(--background)] border-[var(--border)] hover:border-info-border/30"
                              }`}
                            >
                              <span className="text-xs font-semibold text-[var(--foreground)] truncate">
                                {item.name}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <StatusBadge status={item.status} />
                                {selected && (
                                  <Check className="w-3 h-3 text-info-text" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[10px] text-[var(--foreground-muted)] italic">
                        {empty}
                      </p>
                    )}
                    <div className="border-b border-[var(--border)]" />
                  </div>
                ),
              )}
            </div>
          )}

          {/* ── Step 7: Checklist ── */}
          {currentStep === 7 && (
            <div className="space-y-4 animate-in slide-in-from-right-4 duration-300">
              <div className="flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-info-text" />
                <h3 className="text-sm font-bold text-[var(--foreground)]">
                  {t("activationChecklist")}
                </h3>
                <span className="text-xs text-[var(--foreground-muted)] ml-auto">
                  {t("checklistProgress", {
                    done: checklistComplete,
                    total: checklist.length,
                  })}
                </span>
              </div>
              <div className="space-y-2">
                {checklist.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center gap-3 p-3 bg-[var(--background)] border border-[var(--border)] rounded-xl"
                  >
                    <div
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                        item.done
                          ? "bg-success-text text-foreground"
                          : "bg-[var(--surface)] border border-[var(--border)]"
                      }`}
                    >
                      {item.done && <Check className="w-3 h-3" />}
                    </div>
                    <span
                      className={`text-xs font-medium ${item.done ? "text-success-text" : "text-[var(--foreground-muted)]"}`}
                    >
                      {item.label}
                    </span>
                    {!item.done && (
                      <span className="text-[9px] text-warning-text ml-auto">
                        {t("actionRequiredInStep", {
                          step:
                        item.key === "identity"
                          ? 1
                          : item.key === "channels"
                            ? 3
                            : item.key === "permissions"
                              ? 5
                              : item.key === "prompt" ||
                                  item.key === "workflow" ||
                                  item.key === "knowledge"
                                ? 6
                                : 7,
                        })}
                      </span>
                    )}
                  </div>
                ))}
              </div>
              {!allChecklistDone && (
                <div className="flex items-center gap-2 p-3 bg-warning-text/5 border border-warning-border/10 rounded-xl">
                  <AlertTriangle className="w-4 h-4 text-warning-text shrink-0" />
                  <p className="text-xs text-warning-text">
                    {t("checklistIncompleteWarning")}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ── Step 8: Sandbox ── */}
          {currentStep === 8 && (
            <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
              <div className="p-4 bg-info-text/5 border border-info-border/10 rounded-xl">
                <div className="flex items-center gap-2 mb-3">
                  <ShieldCheck className="w-5 h-5 text-info-text" />
                  <h3 className="text-sm font-bold text-[var(--foreground)]">
                    {t("sandboxSafetyTests")}
                  </h3>
                </div>
                <p className="text-xs text-[var(--foreground-muted)] mb-4">
                  {t("sandboxSafetyTestsHint")}
                </p>
                <div className="space-y-2">
                  {SANDBOX_CHECKS.map((check) => (
                    <div
                      key={check.id}
                      className="flex items-center gap-3 p-2.5 bg-[var(--background)] border border-[var(--border)] rounded-lg"
                    >
                      <div className="w-4 h-4 rounded border border-info-border/30 bg-info-text/5 flex items-center justify-center">
                        <div className="w-2 h-2 rounded-full bg-info-text" />
                      </div>
                      <div className="flex-1">
                        <div className="text-xs font-semibold text-[var(--foreground)]">
                          {t(`sandboxChecks.${check.id}.label`)}
                        </div>
                        <div className="text-[9px] text-[var(--foreground-muted)]">
                          {t(`sandboxChecks.${check.id}.description`)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="p-4 bg-success-bg5 border border-success-border/10 rounded-xl">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-success-text">
                      {t("targetAutonomyLevel")}
                    </div>
                    <div className="text-lg font-black text-[var(--foreground)]">
                      {formData.mode === "draft_only"
                        ? t("autonomyLevels.l0")
                        : formData.mode === "recommend_only"
                          ? t("autonomyLevels.l1")
                          : formData.mode === "shadow"
                            ? t("autonomyLevels.l2")
                            : formData.mode === "human_approval_required"
                              ? t("autonomyLevels.l3")
                              : t("autonomyLevels.l4")}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-bold text-[var(--foreground-muted)]">
                      {t("riskTier")}
                    </div>
                    <div
                      className={`text-lg font-black ${
                        formData.risk_level === "low"
                          ? "text-success-text"
                          : formData.risk_level === "medium"
                            ? "text-warning-text"
                            : "text-error-text"
                      }`}
                    >
                      {riskUpper(formData.risk_level)}
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 p-3 bg-[var(--surface)]/50 border border-[var(--border)] rounded-xl">
                <AlertTriangle className="w-4 h-4 text-warning-text shrink-0" />
                <span className="text-xs text-[var(--foreground-muted)]">
                  {t.rich("sandboxNotice", {
                    strong: (chunks) => <strong>{chunks}</strong>,
                  })}
                </span>
              </div>
            </div>
          )}

          {/* ── Step 9: Release ── */}
          {currentStep === 9 && (
            <div className="space-y-5 animate-in zoom-in-95 duration-300">
              <div className="p-5 bg-info-text/5 border border-info-border/10 rounded-2xl space-y-4">
                <h3 className="font-bold text-sm flex items-center gap-2 text-[var(--foreground)]">
                  <Bot className="w-5 h-5 text-info-text" />
                  {t("operatingContract")}
                </h3>
                <div className="grid grid-cols-2 gap-y-3 gap-x-6 text-sm">
                  {[
                    { label: t("contract.agent"), value: formData.name },
                    { label: t("contract.type"), value: formData.type },
                    { label: t("contract.mode"), value: formData.mode.replace(/_/g, " ") },
                    { label: t("contract.risk"), value: formData.risk_level },
                    {
                      label: t("contract.primaryDri"),
                      value: members.find(
                        (m) => m.id === formData.primary_dri_id,
                      )?.full_name,
                    },
                    {
                      label: t("contract.channels"),
                      value: t("selectedCount", { count: formData.linked_channels.length }),
                    },
                    {
                      label: t("contract.actions"),
                      value: t("contract.actionsValue", {
                        permitted: formData.permitted_actions.length,
                        prohibited: formData.prohibited_actions.length,
                      }),
                    },
                    {
                      label: t("contract.prompts"),
                      value: t("contract.attachedValue", { count: formData.linked_prompts.length }),
                    },
                    {
                      label: t("contract.workflows"),
                      value: t("contract.assignedValue", { count: formData.linked_workflows.length }),
                    },
                    {
                      label: t("contract.knowledge"),
                      value: t("contract.sourcesValue", {
                        count: formData.linked_knowledge_sources.length,
                      }),
                    },
                    {
                      label: t("contract.evidence"),
                      value: formData.evidence_required
                        ? t("contract.enabled")
                        : t("contract.disabled"),
                    },
                  ].map((row) => (
                    <div key={row.label}>
                      <div className="text-[9px] font-black text-[var(--foreground-muted)] uppercase tracking-widest">
                        {row.label}
                      </div>
                      <div className="font-semibold text-[var(--foreground)] text-xs">
                        {row.value || "—"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {process.env.NODE_ENV !== "production" && currentStep === 9 && (
                <details className="rounded-xl border border-[var(--border)] bg-[var(--background)] text-[10px]">
                  <summary className="px-4 py-2 cursor-pointer font-bold text-[var(--foreground-muted)] select-none">
                    {t("debugPayloadPreview")}
                  </summary>
                  <pre className="px-4 pb-3 text-[var(--foreground-muted)] overflow-x-auto whitespace-pre-wrap break-all">
                    {JSON.stringify(
                      {
                        name: formData.name || "(empty — REQUIRED)",
                        purpose: formData.purpose || null,
                        type: formData.type,
                        mode: formData.mode,
                        risk_level: formData.risk_level,
                        status: "DRAFT / IN_REVIEW / ACTIVE",
                        primary_dri_id:
                          formData.primary_dri_id || "(empty — REQUIRED)",
                        backup_dri_id: formData.backup_dri_id || "(not set)",
                        workspace_id:
                          formData.workspace_id || "(empty — may cause 500)",
                        org_id: formData.org_id || "(empty — may cause 500)",
                        permitted_actions: formData.permitted_actions,
                        prohibited_actions: formData.prohibited_actions,
                        linked_channels: formData.linked_channels,
                        linked_prompts: formData.linked_prompts,
                        linked_workflows: formData.linked_workflows,
                        linked_policies: formData.linked_policies,
                        linked_knowledge_sources:
                          formData.linked_knowledge_sources,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              )}

              <div className="p-4 bg-warning-text/5 border border-warning-border/10 rounded-xl">
                <div className="flex items-center gap-2 mb-3">
                  <User className="w-4 h-4 text-warning-text" />
                  <span className="text-xs font-bold text-warning-text">
                    {t("requiredApprovers", { risk: formData.risk_level })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 mb-2">
                  {approvers.roles.map((role) => (
                    <span
                      key={role}
                      className="px-2 py-1 text-[10px] font-bold bg-warning-text/10 text-warning-text border border-warning-border/20 rounded"
                    >
                      {ROLE_KEYS[role] ? t(`roles.${ROLE_KEYS[role]}`) : role}
                    </span>
                  ))}
                </div>
                <div className="text-[10px] text-[var(--foreground-muted)]">
                  {t("sla", { sla: t(`slaValues.${approvers.slaKey}`) })}
                </div>
              </div>

              {formData.prohibited_actions.length > 0 && (
                <div className="p-4 bg-error-text/5 border border-error-border/10 rounded-2xl">
                  <div className="text-[10px] font-black text-error-text uppercase tracking-widest mb-1">
                    {t("hardProhibitions")}
                  </div>
                  <div className="text-[11px] text-[var(--foreground-muted)]">
                    {t("prohibitedFrom", {
                      actions: formData.prohibited_actions.join(", "),
                    })}
                  </div>
                </div>
              )}

              {/* ── FIX: inline success message ── */}
              {submitSuccess && (
                <div className="flex items-center gap-3 p-4 bg-success-bg border border-success-border/20 rounded-xl animate-in fade-in duration-200">
                  <Check className="w-5 h-5 text-success-text shrink-0" />
                  <p className="text-sm font-medium text-success-text">
                    {submitSuccess}
                  </p>
                </div>
              )}

              {/* ── FIX: inline error message ── */}
              {submitError && (
                <div className="flex items-start gap-3 p-4 bg-error-text/10 border border-error-border/20 rounded-xl animate-in fade-in duration-200">
                  <AlertTriangle className="w-5 h-5 text-error-text shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-error-text">
                      {t("submissionFailed")}
                    </p>
                    <p className="text-xs text-error-text">{submitError}</p>
                    <p className="text-[10px] text-[var(--foreground-muted)]">
                      {t("submissionFailedHint")}
                    </p>
                  </div>
                </div>
              )}

              {/* ── FIX: checklist warning if not all done ── */}
              {!allChecklistDone && !submitSuccess && (
                <div className="flex items-start gap-2 p-3 bg-warning-text/5 border border-warning-border/10 rounded-xl">
                  <AlertTriangle className="w-4 h-4 text-warning-text shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs text-warning-text font-semibold">
                      {t("checklistIncomplete", {
                        done: checklistComplete,
                        total: checklist.length,
                      })}
                    </p>
                    <p className="text-[10px] text-warning-text mt-0.5">
                      {t("queueRequiresChecklist")}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        <div className="px-6 py-4 border-t border-[var(--card-border)] bg-[var(--surface)]/50 flex justify-between items-center shrink-0">
          <button
            onClick={handleBack}
            disabled={currentStep === 1 || loading}
            className="flex items-center gap-2 px-4 py-2 text-sm font-bold text-[var(--foreground-muted)] hover:text-[var(--foreground)] disabled:opacity-30 transition-all"
          >
            <ChevronLeft className="w-4 h-4" />
            {t("back")}
          </button>

          {currentStep < STEPS.length ? (
            <button
              onClick={handleNext}
              disabled={
                (currentStep === 1 && !showTemplates && !formData.name) ||
                (currentStep === 3 && formData.linked_channels.length === 0) ||
                (currentStep === 4 && !formData.primary_dri_id)
              }
              className="flex items-center gap-2 bg-info-text hover:bg-info-text text-foreground px-6 py-2 rounded-xl font-bold transition-all shadow-lg shadow-indigo-600/20 disabled:opacity-50"
            >
              {t("continue")}
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            /* ── FIX: Release step buttons — all three always enabled, errors shown inline ── */
            <div className="flex gap-2">
              {/* Save as Draft — always available, no checklist gate */}
              <button
                onClick={() => handleSubmit("draft")}
                disabled={loading || !!submitSuccess}
                className="flex items-center gap-2 bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[var(--foreground)] px-4 py-2 rounded-xl font-bold transition-all disabled:opacity-50"
              >
                {loading && submitAction === "draft" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileCheck className="w-4 h-4" />
                )}
                {loading && submitAction === "draft"
                  ? t("saving")
                  : t("saveAsDraft")}
              </button>

              {/* Request Approval — always available, no checklist gate */}
              <button
                onClick={() => handleSubmit("approval")}
                disabled={loading || !!submitSuccess}
                className="flex items-center gap-2 bg-warning-text hover:bg-warning-text text-foreground px-4 py-2 rounded-xl font-bold transition-all shadow-lg shadow-amber-600/20 disabled:opacity-50"
              >
                {loading && submitAction === "approval" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <User className="w-4 h-4" />
                )}
                {loading && submitAction === "approval"
                  ? t("requesting")
                  : t("requestApproval")}
              </button>

              {/* Deploy After Approval — gated on checklist, shows tooltip if incomplete */}
              <div className="relative group">
                <button
                  onClick={() => handleSubmit("deploy")}
                  disabled={loading || !allChecklistDone || !!submitSuccess}
                  className="flex items-center gap-2 bg-success-text hover:bg-success-text text-foreground px-4 py-2 rounded-xl font-bold transition-all shadow-lg shadow-emerald-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading && submitAction === "deploy" ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t("queuing")}
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      {t("queueForApproval")}
                    </>
                  )}
                </button>
                {/* ── FIX: tooltip explaining why deploy is disabled ── */}
                {!allChecklistDone && (
                  <div className="absolute bottom-full right-0 mb-2 w-52 p-2 bg-[var(--card)] border border-[var(--card-border)] rounded-xl text-[10px] text-[var(--foreground-muted)] shadow-xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10">
                    {t("deployTooltip", {
                      total: checklist.length,
                      done: checklistComplete,
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
