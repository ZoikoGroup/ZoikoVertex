"use client";

import { useEffect, useState, useCallback, useMemo, useRef, memo } from "react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  LayoutDashboard,
  Activity,
  Cpu,
  ImageIcon,
  Calendar,
  ClipboardCheck,
  ListChecks,
  AlertOctagon,
  Bot,
  Shield,
  Link2,
  ClipboardList,
  CheckSquare,
  Settings,
  LogOut,
  Users,
  HelpCircle,
  ChevronDown,
  MessageSquare,
  GitBranch,
  LineChart,
  BookOpen,
  MessageSquareCode,
  Scale,
  BookMarked,
  ShieldAlert,
  FileSearch,
  Archive,
  Database,
  Globe,
  Sliders,
  ToggleRight,
  Zap,
  Webhook,
  HeartPulse,
  Building2,
  CreditCard,

  TrendingUp,
  FolderKanban,
  Inbox,
  MonitorPlay,
  Fingerprint,
  Bell,
  Eye,
  Lock,
  Sparkles,
  BarChart3,
  Edit3,
  RotateCcw,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { api } from "@/lib/api";
import { useRealtimeNotifications } from "@/lib/hooks/useRealtimeNotifications";
import { useDraftGuard } from "@/lib/context/DraftGuardContext";
import { useNotifications } from "@/lib/context/NotificationContext";
import { useRoleContext } from "@/lib/context/RoleContext";
import { usePlan } from "@/lib/hooks/usePlan";
import { useSidebarCollapse } from "@/lib/hooks/useSidebarCollapse";
import { type Feature } from "@/lib/planFeatures";
import { useI18nFxCapabilities } from "@/lib/i18nfx/useCapabilities";
import DiscardModal from "@/components/DiscardModal";
import PlanUpgradeModal from "@/components/PlanUpgradeModal";

/* ─────────────────────────────────────────────
   Types
 ───────────────────────────────────────────── */
type NavItem = {
  name: string;
  /** Stable i18n message key ("shell" namespace) for the display name. */
  key: string;
  href: string;
  icon: React.ElementType;
  roles: string[];
  badge?: boolean;
  dirty?: boolean;
  soon?: boolean;
  plan?: Feature;   // minimum feature required; omit = available on all plans
  /** i18n/FX feature the server must report as enabled (hidden otherwise, and always when the UI flag is off). */
  i18nFeature?: "TRANSLATION";
};

type NavGroup = {
  id: string;
  label: string;
  /** Stable i18n message key ("shell" namespace) for the display label. */
  labelKey: string;
  icon: React.ElementType;
  items: NavItem[];
};

/* ─────────────────────────────────────────────
   Navigation structure — strict role mapping per docs
   Canonical order: Command → Media → Validation → Agents → Governance → Integrations → Access → Admin
 ───────────────────────────────────────────── */

// Roles that see every item (convenience constant)
const ALL_ROLES = [
  "ADMIN","WORKSPACE_OWNER","GOVERNANCE_ADMIN","AGENT_ARCHITECT","AGENT_OPERATOR",
  "KNOWLEDGE_MANAGER","CAMPAIGN_MANAGER","MANAGER","ANALYST","CREATOR","REVIEWER","VALIDATOR","APPROVER",
  "PUBLISHER","COMPLIANCE_REVIEWER","AUDITOR","SECURITY_ADMIN","PRIVACY_ADMIN",
  "BRAND_REVIEWER","DEVELOPER","VIEWER",
] as const;

const NAV_GROUPS: NavGroup[] = [
  // ── Platform Owner — internal superadmin only ─────────────────────────────
  {
    id: "platform",
    label: "Platform Owner",
    labelKey: "groupPlatformOwner",
    icon: Shield,
    items: [
      { name: "Global Analytics", key: "navGlobalAnalytics", href: "/superadmin/analytics", icon: LineChart,   roles: ["SUPERADMIN"] },
      { name: "Support Queue", key: "navSupportQueue",    href: "/superadmin/tickets",   icon: MessageSquare, roles: ["SUPERADMIN"] },
    ],
  },

  // ── Command — executive & operational visibility ──────────────────────────
  {
    id: "command",
    label: "Command",
    labelKey: "groupCommand",
    icon: LayoutDashboard,
    items: [
      {
        name: "Dashboard",
        key: "navDashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        roles: [...ALL_ROLES],
      },
      // "Operations Feed" (/operations) was a duplicate of the Agent Operations
      // control room (see "Agent Operations" entry -> /agents/operations).
      // Consolidated to a single canonical page; /operations now redirects there.
{
        name: "Resource Monitoring",
        key: "navResourceMonitoring",
        href: "/resources",
        icon: Cpu,
        // Token/AI spend/compute — technical admins only
        roles: ["ADMIN","WORKSPACE_OWNER","DEVELOPER"],
      },
    ],
  },

  // ── Media Engine — social media production floor ──────────────────────────
  {
    id: "media",
    label: "Media Engine",
    labelKey: "groupMediaEngine",
    icon: ImageIcon,
    items: [
      {
        name: "Media Vault",
        key: "navMediaVault",
        href: "/library",
        icon: Database,
        // Asset library — creators, reviewers, publishers, auditors (read); managers (oversight)
        roles: ["ADMIN","WORKSPACE_OWNER","CAMPAIGN_MANAGER","MANAGER","CREATOR","PUBLISHER","REVIEWER","AUDITOR","VIEWER"],
      },
      {
        name: "Campaigns",
        key: "navCampaigns",
        href: "/campaigns",
        icon: FolderKanban,
        // Campaigns — creators, publishers, externals (assigned work); managers (oversight)
        roles: ["ADMIN","WORKSPACE_OWNER","CAMPAIGN_MANAGER","MANAGER","CREATOR","PUBLISHER","ANALYST","VIEWER"],
        plan: "campaigns" as Feature,
      },
      {
        name: "Calendar",
        key: "navCalendar",
        href: "/calendar",
        icon: Calendar,
        // Publishing schedule — content operators; managers (oversight)
        roles: ["ADMIN","WORKSPACE_OWNER","CAMPAIGN_MANAGER","MANAGER","CREATOR","PUBLISHER","VIEWER"],
        plan: "calendar" as Feature,
      },
      {
        name: "LinkedIn Community",
        key: "navLinkedinCommunity",
        href: "/linkedin",
        icon: Building2,
        // LinkedIn Page feed, comments and analytics — same roles as the /api/v1/linkedin routes
        roles: ["ADMIN","WORKSPACE_OWNER","PUBLISHER"],
      },
      // Hidden for now — uncomment to show Inbox & Engagement in the sidebar again.
      // {
      //   name: "Inbox & Engagement",
      //   key: "navInboxEngagement",
      //   href: "/inbox",
      //   icon: Inbox,
      //   // Social inbox — publishers, workspace owners, and governance admins
      //   roles: ["ADMIN","WORKSPACE_OWNER","PUBLISHER"],
      //   plan: "inbox" as Feature,
      // },
      {
        name: "Publishing Hub",
        key: "navPublishingHub",
        href: "/publish",
        icon: Globe,
        // Publishing execution — publishers, campaign managers
        roles: ["ADMIN","WORKSPACE_OWNER","PUBLISHER","CAMPAIGN_MANAGER","CREATOR"],
        dirty: true,
        plan: "publishing" as Feature,
      },
      {
        name: "Drafts",
        key: "navDrafts",
        href: "/drafts",
        icon: Edit3,
        // Private drafts per publisher — users see only their own, admins see all
        roles: ["ADMIN","WORKSPACE_OWNER","PUBLISHER","CAMPAIGN_MANAGER","CREATOR"],
        badge: true,
      },
      {
        name: "Returned Items",
        key: "navReturnedItems",
        href: "/returned",
        icon: RotateCcw,
        // Returned/revision-requested content — creators, publishers, admins
        roles: ["ADMIN","WORKSPACE_OWNER","CREATOR","PUBLISHER","CAMPAIGN_MANAGER"],
        badge: true,
      },
      {
        name: "Translation Drafts",
        key: "navTranslationDrafts",
        href: "/translations",
        icon: Globe,
        // Mirrors the backend 'translation.variant.view' permission (content creators + reviewers).
        // Shown only when the server reports translation as enabled (ZV-ENG-I18N-FX-001).
        roles: ["ADMIN","WORKSPACE_OWNER","MANAGER","CAMPAIGN_MANAGER","CREATOR","PUBLISHER","BRAND_REVIEWER","REVIEWER","VALIDATOR","APPROVER","COMPLIANCE_REVIEWER"],
        i18nFeature: "TRANSLATION",
      },
    ],
  },

  // ── Accountability Layer — human-in-the-loop validation ───────────────────
  {
    id: "validation",
    label: "Accountability Layer",
    labelKey: "groupAccountabilityLayer",
    icon: ClipboardCheck,
    items: [
      {
        name: "Approval Rules",
        key: "navApprovalRules",
        href: "/governance/rules",
        icon: ListChecks,
        // Approval rule configuration — governance admin only
        roles: ["ADMIN","WORKSPACE_OWNER","GOVERNANCE_ADMIN"],
        plan: "governance" as Feature,
      },
      {
        name: "Validation Desk",
        key: "navValidationDesk",
        href: "/validation",
        icon: ClipboardCheck,
        // Higher-trust HITL validation — validators and approvers
        roles: ["ADMIN","WORKSPACE_OWNER","VALIDATOR","APPROVER"],
        plan: "review_queue" as Feature,
      },
      {
        name: "Review Queue",
        key: "navReviewQueue",
        href: "/review-queue",
        icon: ClipboardList,
        // All review roles + compliance reviewers + managers (can approve per backend)
        roles: ["ADMIN","WORKSPACE_OWNER","MANAGER","REVIEWER","VALIDATOR","APPROVER","BRAND_REVIEWER","COMPLIANCE_REVIEWER"],
        badge: true,
        plan: "review_queue" as Feature,
      },
    ],
  },

  // ── Authority Layer — agentic intelligence ────────────────────────────────
  {
    id: "agents",
    label: "Authority Layer",
    labelKey: "groupAuthorityLayer",
    icon: Bot,
    items: [
      {
        name: "Agent Studio",
        key: "navAgentStudio",
        href: "/agents/studio",
        icon: Bot,
        // Build/configure agents — architects (full), knowledge managers (read), governance (oversee)
        roles: ["ADMIN","WORKSPACE_OWNER","AGENT_ARCHITECT","KNOWLEDGE_MANAGER"],
        plan: "agents" as Feature,
      },
      {
        name: "Agent Operations",
        key: "navAgentOperations",
        href: "/agents/operations",
        icon: MonitorPlay,
        // Run/supervise/pause agents — operators only; architects do not operate
        roles: ["ADMIN","WORKSPACE_OWNER","AGENT_OPERATOR"],
        plan: "agents" as Feature,
      },
      {
        name: "Workflows",
        key: "navWorkflows",
        href: "/agents/workflows",
        icon: GitBranch,
        // Multi-agent orchestration — architects design; operators do not configure workflows
        roles: ["ADMIN","WORKSPACE_OWNER","AGENT_ARCHITECT"],
        plan: "agents" as Feature,
      },
      {
        name: "Prompt Governance",
        key: "navPromptGovernance",
        href: "/agents/prompts",
        icon: MessageSquareCode,
        // Single source of truth for the governed prompt lifecycle. The former
        // standalone Prompt Governance Center, Evaluation, Adversarial, and
        // Drift dashboards are now tabs inside this page.
        roles: ["ADMIN","WORKSPACE_OWNER","GOVERNANCE_ADMIN","AGENT_ARCHITECT"],
        plan: "agents" as Feature,
      },
      {
        name: "Knowledge Base",
        key: "navKnowledgeBase",
        href: "/agents/knowledge",
        icon: BookOpen,
        // RAG sources — knowledge manager primary, governance (oversee)
        roles: ["ADMIN","WORKSPACE_OWNER","KNOWLEDGE_MANAGER","GOVERNANCE_ADMIN"],
        plan: "agents" as Feature,
      },
    ],
  },

  // ── Safety Layer — governance, risk, brand standards ─────────────────────
  {
    id: "governance",
    label: "Safety Layer",
    labelKey: "groupSafetyLayer",
    icon: Scale,
    items: [
      {
        name: "Safety Overview",
        key: "navSafetyOverview",
        href: "/governance/safety",
        icon: ShieldAlert,
        // Risk/safety monitoring — governance, compliance, security
        roles: ["ADMIN","WORKSPACE_OWNER","BRAND_REVIEWER","COMPLIANCE_REVIEWER","SECURITY_ADMIN"],
        plan: "governance" as Feature,
      },
      {
        name: "Approval Console",
        key: "navApprovalConsole",
        href: "/governance/reviews",
        icon: ClipboardCheck,
        // Safety-layer approvals — governance and compliance
        roles: ["ADMIN","WORKSPACE_OWNER","APPROVER","COMPLIANCE_REVIEWER"],
        plan: "governance" as Feature,
      },
    ],
  },

  // ── Evidence Layer — M1 Audit Trail · M2 Forensic Hub · M3 Evidence Vault · M4 Identity Ledger · M5 Legal Holds ──
  {
    id: "evidence",
    label: "Evidence Layer",
    labelKey: "groupEvidenceLayer",
    icon: FileSearch,
    items: [
      {
        name: "Audit Trail",
        key: "navAuditTrail",
        href: "/evidence/audit-trail",
        icon: FileSearch,
        // M1 — Immutable hash-chained timeline. What happened?
        roles: ["ADMIN","WORKSPACE_OWNER","GOVERNANCE_ADMIN","KNOWLEDGE_MANAGER","AUDITOR","COMPLIANCE_REVIEWER","VALIDATOR"],
        plan: "audit_trail" as Feature,
      },
      {
        name: "Forensic Hub",
        key: "navForensicHub",
        href: "/evidence/forensic-hub",
        icon: Fingerprint,
        // M2 — Investigation of flagged / escalated events. What can we reconstruct?
        roles: ["ADMIN","WORKSPACE_OWNER","AUDITOR","COMPLIANCE_REVIEWER","SECURITY_ADMIN"],
        plan: "forensic_hub" as Feature,
      },
      {
        name: "Evidence Vault",
        key: "navEvidenceVault",
        href: "/evidence/evidence-vault",
        icon: Archive,
        // M3 — Snapshots, outputs, approvals, artifacts. What's the proof?
        roles: ["ADMIN","WORKSPACE_OWNER","AUDITOR","COMPLIANCE_REVIEWER"],
        plan: "evidence_vault" as Feature,
      },
      {
        name: "Identity Ledger",
        key: "navIdentityLedger",
        href: "/evidence/identity-ledger",
        icon: Users,
        // M4 — Actor registry, delegations, break-glass. Who acted?
        roles: ["ADMIN","WORKSPACE_OWNER","AUDITOR","COMPLIANCE_REVIEWER","SECURITY_ADMIN"],
        plan: "identity_ledger" as Feature,
      },
    ],
  },

  // ── Infrastructure — integrations & API ──────────────────────────────────
  {
    id: "integrations",
    label: "Infrastructure",
    labelKey: "groupInfrastructure",
    icon: Zap,
    items: [
      {
        name: "Platform Accounts",
        key: "navPlatformAccounts",
        href: "/accounts",
        icon: Link2,
        // Social/platform connections — admins, devs, publishers
        roles: ["ADMIN","WORKSPACE_OWNER","DEVELOPER"],
      },
      {
        name: "Data Connectors",
        key: "navDataConnectors",
        href: "/integrations/data",
        icon: Database,
        // Enterprise data pipelines — technical admins and developers only
        roles: ["ADMIN","WORKSPACE_OWNER","DEVELOPER"],
        plan: "data_connectors" as Feature,
      },
      {
        name: "API & Webhooks",
        key: "navApiWebhooks",
        href: "/integrations/api",
        icon: Webhook,
        // API keys, webhooks, sandbox — developers only
        roles: ["ADMIN","WORKSPACE_OWNER","DEVELOPER"],
        plan: "api_webhooks" as Feature,
      },
      {
        name: "Integration Health",
        key: "navIntegrationHealth",
        href: "/integrations/health",
        icon: HeartPulse,
        // Connectivity status — technical admins and developers
        roles: ["ADMIN","WORKSPACE_OWNER","DEVELOPER"],
      },
    ],
  },

  // ── Access & Organization — identity & permissions ────────────────────────
  {
    id: "access",
    label: "Access & Organization",
    labelKey: "groupAccessOrganization",
    icon: Shield,
    items: [
      {
        name: "Users & Access",
        key: "navUsersAccess",
        href: "/team",
        icon: Users,
        // User management — admins and security admin
        roles: ["ADMIN","WORKSPACE_OWNER","SECURITY_ADMIN"],
      },
      {
        name: "Roles & Units",
        key: "navRolesUnits",
        href: "/access/roles",
        icon: Building2,
        roles: ["WORKSPACE_OWNER"],
      },
      {
        name: "Organization Structure",
        key: "navOrganizationStructure",
        href: "/access/organization",
        icon: GitBranch,
        roles: ["WORKSPACE_OWNER"],
      },
    ],
  },

  // ── System / Admin — workspace foundation ────────────────────────────────
  {
    id: "admin",
    label: "System",
    labelKey: "groupSystem",
    icon: Settings,
    items: [
      {
        name: "Workspace Settings",
        key: "navWorkspaceSettings",
        href: "/admin/settings",
        icon: Sliders,
        roles: ["WORKSPACE_OWNER"],
      },
      {
        name: "Billing & Usage",
        key: "navBillingUsage",
        href: "/admin/billing",
        icon: CreditCard,
        roles: ["WORKSPACE_OWNER"],
      },
      {
        name: "Privacy & Data",
        key: "navPrivacyData",
        href: "/admin/privacy",
        icon: Eye,
        // Retention, consent, GDPR — privacy admin manages
        roles: ["ADMIN","WORKSPACE_OWNER","PRIVACY_ADMIN"],
      },
      {
        name: "Notifications",
        key: "navNotifications",
        href: "/admin/notifications",
        icon: Bell,
        roles: ["ADMIN","WORKSPACE_OWNER","VIEWER"],
        badge: false,
      },
      {
        name: "System Status",
        key: "navSystemStatus",
        href: "/admin/status",
        icon: Activity,
        // Platform health — admins and developers
        roles: ["ADMIN","WORKSPACE_OWNER","DEVELOPER"],
      },
      {
        name: "Support & Docs",
        key: "navSupportDocs",
        href: "/support",
        icon: HelpCircle,
        roles: [...ALL_ROLES],
      },
    ],
  },
];

const OWNER_REQUIRED_PAGES = [
  "/",
  "/superadmin",
  "/superadmin/analytics",
  "/superadmin/tickets",
  "/admin/status",
  "/support",
];

/* ─────────────────────────────────────────────
   Component
───────────────────────────────────────────── */
function Sidebar({ onMobileClose }: { onMobileClose?: () => void }) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const router = useRouter();
  const { role, isSuperAdmin, isLoading: roleLoading } = useRoleContext();
  const { canUse, minPlanLabelFor } = usePlan();
  const { enabled: collapseEnabled } = useSidebarCollapse();
  const [isHovered, setIsHovered] = useState(false);
  const isCollapsed = collapseEnabled && !isHovered;
  const [roleLoaded, setRoleLoaded] = useState(false);
  const [lockedFeature, setLockedFeature] = useState<Feature | null>(null);

  const { isDirty, setIsDirty, requestNavigation, pendingHref, showDiscardModal, confirmDiscard, cancelDiscard, saveDraft } = useDraftGuard();

  const [pendingCount, setPendingCount] = useState(0);
  const [returnedCount, setReturnedCount] = useState(0);
  const [draftCount, setDraftCount] = useState(0);
  const [supportTicketCount, setSupportTicketCount] = useState(0);
  const prevRoleRef = useRef<string | null>(null);

  const { state } = useNotifications();
  const unreadCount = state?.notifications?.filter((n) => !n.read).length || 0;

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV_GROUPS.map((g) => [g.id, true])),
  );

  const toggleGroup = (id: string) =>
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));

  useRealtimeNotifications();

  const fetchSidebarCounts = useCallback(async () => {
    try {
      const result = await api.get("/api/v1/sidebar/counts");
      if (result.success) {
        setPendingCount(result.data?.pending_count ?? 0);
        setReturnedCount(result.data?.returned_count ?? 0);
        setDraftCount(result.data?.draft_count ?? 0);
      }
    } catch {
      setPendingCount(0);
      setReturnedCount(0);
      setDraftCount(0);
    }
  }, []);

  const fetchSupportTicketCount = useCallback(async () => {
    try {
      const result = await api.get("/api/v1/superadmin/tickets/count");
      if (result.success) setSupportTicketCount(result.count ?? 0);
    } catch {
      setSupportTicketCount(0);
    }
  }, []);

  useEffect(() => {
    if (roleLoading) {
      // A new login is in progress — reset so the skeleton shows instead of
      // stale items from the previous session.
      setRoleLoaded(false);
      return;
    }
    setRoleLoaded(true);
    // Only fetch when the role value itself changes, not on every roleLoading toggle.
    // The realtime channel below keeps the count live after the initial fetch.
    if (role && role !== prevRoleRef.current) {
      prevRoleRef.current = role;
      fetchSidebarCounts();
    }
  }, [roleLoading, role, fetchSidebarCounts]);

  useEffect(() => {
    if (isSuperAdmin) {
      fetchSupportTicketCount();
    }
  }, [isSuperAdmin, fetchSupportTicketCount]);

  useEffect(() => {
    if (!role) return;
    const channel = supabase
      .channel("pending-count-sync")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "publish_intents" },
        () => {
          fetchSidebarCounts();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [role, fetchSidebarCounts]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    const channel = supabase
      .channel("support-ticket-count-sync")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "support_tickets" },
        () => {
          fetchSupportTicketCount();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [isSuperAdmin, fetchSupportTicketCount]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const handleNavClick = useCallback(
    (e: React.MouseEvent, href: string) => {
      if (isDirty && pathname === '/publish' && pathname !== href) {
        e.preventDefault();
        requestNavigation(href);
      } else {
        onMobileClose?.();
      }
    },
    [isDirty, pathname, onMobileClose, requestNavigation],
  );

  const handleDiscardConfirm = useCallback(async () => {
    const dest = pendingHref;
    confirmDiscard();
    setIsDirty(false);
    onMobileClose?.();
    if (!dest) return;
    if (dest === "/login" || dest === "/platform-login") {
      await supabase.auth.signOut();
      router.replace(dest);
    } else {
      router.push(dest);
    }
  }, [pendingHref, router, setIsDirty, onMobileClose, confirmDiscard]);

  const handleDiscardCancel = useCallback(() => {
    cancelDiscard();
  }, [cancelDiscard]);

  const handleSaveDraft = useCallback(async () => {
    const dest = pendingHref;
    await saveDraft();
    onMobileClose?.();
    if (!dest) return;
    if (dest === "/login" || dest === "/platform-login") {
      await supabase.auth.signOut();
      router.replace(dest);
    } else {
      router.push(dest);
    }
  }, [pendingHref, router, onMobileClose, saveDraft]);

  const handleLogout = async () => {
    const loginDest = isSuperAdmin ? "/platform-login" : "/login";
    if (isDirty && pathname === '/publish') {
      requestNavigation(loginDest);
      return;
    }
    onMobileClose?.();
    await supabase.auth.signOut();
    router.replace(loginDest);
  };

  const i18nCaps = useI18nFxCapabilities();
  const visibleGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.i18nFeature && !i18nCaps?.features[item.i18nFeature]) return false;
        // Platform owner sees only their own group — no org sections
        if (isSuperAdmin) return group.id === "platform";

        if (!role && !roleLoaded) {
          return item.roles.includes("CREATOR");
        }
        if (!role) return false;
        const normalizedRole = role.toUpperCase();

        // WORKSPACE_OWNER sees everything except the Platform Owner group
        if (normalizedRole === "WORKSPACE_OWNER") {
          return group.id !== "platform";
        }
        // ADMIN sees everything except Platform Owner and items explicitly restricted to WORKSPACE_OWNER
        if (normalizedRole === "ADMIN") {
          return group.id !== "platform" && item.roles.includes("ADMIN");
        }

        return item.roles.includes(normalizedRole);
      }),
    })).filter((group) => group.items.length > 0);
  }, [isSuperAdmin, role, roleLoaded, i18nCaps]);

  return (
    <>
      <DiscardModal
        isOpen={showDiscardModal}
        pendingHref={pendingHref}
        onConfirm={handleDiscardConfirm}
        onCancel={handleDiscardCancel}
        onSaveDraft={handleSaveDraft}
      />

      <PlanUpgradeModal
        feature={lockedFeature}
        onClose={() => setLockedFeature(null)}
      />

      <div
        onMouseEnter={() => collapseEnabled && setIsHovered(true)}
        onMouseLeave={() => collapseEnabled && setIsHovered(false)}
        style={{ width: isCollapsed ? "4rem" : "16rem" }}
        className={`
          bg-[var(--sidebar-bg)] border-r border-[var(--sidebar-border)] flex flex-col h-full overflow-hidden
          transition-[width] duration-300 ease-in-out
          ${collapseEnabled && isHovered ? "absolute left-0 top-0 z-50 shadow-2xl shadow-black/40" : "relative"}
        `}
      >
        {/* Brand */}
        <div className="flex flex-col px-3 pt-4 pb-3 border-b border-[var(--sidebar-border)] shrink-0">
          <div className="flex items-center min-w-0">
            <div className={`rounded-full overflow-hidden shrink-0 relative border border-[var(--sidebar-border)] transition-all duration-300 ${isCollapsed ? "w-8 h-8" : "w-8 h-8"}`}>
              <Image
                src="/images/logos/vertex-logo-dark.jpeg"
                alt="ZoikoVertex"
                fill
                sizes="32px"
                className="object-cover"
              />
            </div>
            <div className={`overflow-hidden transition-[max-width,opacity] duration-300 ease-in-out ${isCollapsed ? "max-w-0 opacity-0" : "max-w-[160px] opacity-100"}`}>
              <span className="ms-3 text-[var(--sidebar-text)] font-bold text-xl tracking-wide whitespace-nowrap">
                ZoikoVertex
              </span>
            </div>
          </div>
          <div className={`overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out ${isCollapsed ? "max-h-0 opacity-0" : "max-h-10 opacity-100"}`}>
            <p className="text-[var(--sidebar-text-muted)] text-xs mt-1 ml-11 leading-tight">
              {t("sidebarTagline")}
            </p>
          </div>
        </div>

        {/* Navigation */}
        <div className="flex-1 overflow-y-auto no-scrollbar py-3 px-2">
          {!roleLoaded ? (
            <div className="space-y-1 px-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 rounded-lg bg-[var(--sidebar-hover)]/50 animate-pulse" />
              ))}
            </div>
          ) : (
            visibleGroups.map((group) => (
              <div key={group.id} className="mb-2">
                {/* Group header — fades out when collapsed */}
                <div className={`overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out ${isCollapsed ? "max-h-0 opacity-0" : "max-h-8 opacity-100"}`}>
                  <button
                    onClick={() => toggleGroup(group.id)}
                    className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-semibold text-[var(--sidebar-text-muted)] uppercase tracking-wider hover:text-[var(--sidebar-text)] transition-colors"
                  >
                    <span className="whitespace-nowrap">{t(group.labelKey)}</span>
                    <ChevronDown className={`w-3 h-3 transition-transform shrink-0 ${openGroups[group.id] ? "" : "-rotate-90"}`} />
                  </button>
                </div>

                {/* Items — always rendered, text fades */}
                {(openGroups[group.id] || isCollapsed) && (
                  <nav className="space-y-0.5 mt-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = pathname === item.href;
                      const planLocked = !!(item.plan && !canUse(item.plan));

                      const badges = (
                        <>
                          {item.name === "Drafts" && draftCount > 0 && (
                            <span className={`flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-black text-[#080E1A] shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[20px]"}`}>
                              {draftCount}
                            </span>
                          )}
                          {item.badge && item.name !== "Drafts" && item.href !== "/returned" && pendingCount > 0 && (
                            <span className={`flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-black text-[#080E1A] shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[20px]"}`}>
                              {pendingCount}
                            </span>
                          )}
                          {item.href === "/returned" && returnedCount > 0 && (
                            <span className={`flex h-5 w-5 items-center justify-center rounded-full bg-orange-500 text-[10px] font-black text-white shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[20px]"}`}>
                              {returnedCount > 9 ? "9+" : returnedCount}
                            </span>
                          )}
                          {item.name === "Support Queue" && supportTicketCount > 0 && (
                            <span className={`flex h-5 w-5 items-center justify-center rounded-full bg-[var(--error-text)] text-[10px] font-black text-white shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[20px]"}`}>
                              {supportTicketCount > 9 ? "9+" : supportTicketCount}
                            </span>
                          )}
                          {item.name === "Notifications" && unreadCount > 0 && (
                            <span className={`flex h-5 w-5 items-center justify-center rounded-full bg-[var(--error-text)] text-[10px] font-black text-white shrink-0 animate-pulse transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[20px]"}`}>
                              {unreadCount > 9 ? "9+" : unreadCount}
                            </span>
                          )}
                          {item.soon && (
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold bg-purple-500/15 text-purple-400 border border-purple-500/20 shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[40px]"}`}>
                              {t("soonBadge")}
                            </span>
                          )}
                        </>
                      );

                      if (planLocked) {
                        return (
                          <button
                            key={item.name}
                            type="button"
                            title={isCollapsed ? t("upgradeRequiredTitle", { name: t(item.key) }) : undefined}
                            onClick={() => setLockedFeature(item.plan!)}
                            className="w-full flex items-center px-3 py-2 rounded-lg transition-colors text-foreground-muted hover:text-foreground-muted hover:bg-[var(--sidebar-hover)]/40 group"
                          >
                            <Icon className="w-4 h-4 shrink-0 text-foreground-muted" />
                            <span className={`overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-in-out text-sm text-start flex-1 ${isCollapsed ? "max-w-0 opacity-0 ms-0" : "max-w-[140px] opacity-100 ms-3"}`}>
                              {t(item.key)}
                            </span>
                            <Lock className={`w-3 h-3 text-foreground-muted shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[12px]"}`} />
                          </button>
                        );
                      }

                      return (
                        <Link
                          key={item.name}
                          href={item.href}
                          title={isCollapsed ? t(item.key) : undefined}
                          onClick={(e) => handleNavClick(e, item.href)}
                          className={`flex items-center px-3 py-2 rounded-lg transition-colors group ${
                            isActive
                              ? "bg-[var(--sidebar-active)] text-[var(--accent)] font-medium"
                              : "text-[var(--sidebar-text-muted)] hover:text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]"
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-[var(--accent)]" : "text-[var(--sidebar-text-muted)] group-hover:text-[var(--sidebar-text)]"}`} />
                          <span className={`overflow-hidden transition-[max-width,opacity,margin] duration-300 ease-in-out text-sm flex-1 leading-tight ${isCollapsed ? "max-w-0 opacity-0 ms-0" : "max-w-[140px] opacity-100 ms-3"}`}>
                            {item.name === "Organization Structure" ? (
                              t.rich("navOrganizationStructureTwoLines", { br: () => <br /> })
                            ) : (
                              t(item.key)
                            )}
                          </span>
                          {badges}
                          {item.dirty && isDirty && (
                            <span className={`w-2 h-2 rounded-full bg-[var(--warning-text)] animate-pulse shrink-0 transition-[opacity,max-width] duration-300 ${isCollapsed ? "opacity-0 max-w-0 overflow-hidden" : "opacity-100 max-w-[8px] ms-auto"}`} />
                          )}
                        </Link>
                      );
                    })}
                  </nav>
                )}
              </div>
            ))
          )}
        </div>

        {/* Action Footer */}
        <div className="border-t border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] px-3 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <Link
              href="/profile"
              onClick={(e) => handleNavClick(e, "/profile")}
              title={isCollapsed ? t("settingsProfileTitle") : undefined}
              aria-label={t("settingsProfileTitle")}
              className="w-10 h-10 flex items-center justify-center bg-[var(--surface)] text-[var(--sidebar-text-muted)] hover:text-[var(--accent)] hover:bg-[var(--sidebar-hover)] border border-[var(--sidebar-border)] rounded-full transition-all shadow-sm group shrink-0"
            >
              <Settings className="w-4 h-4 transition-transform duration-500 group-hover:rotate-90" />
            </Link>
            <button
              onClick={handleLogout}
              title={isCollapsed ? t("logOut") : undefined}
              className={`overflow-hidden flex items-center justify-center h-10 bg-[var(--error-bg)] text-[var(--error-text)] hover:bg-[var(--error-text)] hover:text-white rounded-xl transition-all font-semibold text-sm group ${isCollapsed ? "w-0 opacity-0 px-0" : "flex-1 px-4 opacity-100"}`}
              style={{ transition: "width 300ms ease-in-out, opacity 300ms ease-in-out, padding 300ms ease-in-out, flex 300ms ease-in-out" }}
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className={`overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-in-out ${isCollapsed ? "max-w-0 opacity-0 ms-0" : "max-w-[80px] opacity-100 ms-2"}`}>
                {t("logOut")}
              </span>
            </button>
            {/* Collapsed logout icon button */}
            {isCollapsed && (
              <button
                onClick={handleLogout}
                title={t("logOut")}
                className="w-10 h-10 flex items-center justify-center bg-[var(--error-bg)] text-[var(--error-text)] hover:bg-[var(--error-text)] hover:text-white rounded-full transition-all shrink-0"
                style={{ transition: "opacity 300ms ease-in-out" }}
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default memo(Sidebar);
