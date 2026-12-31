"use client";

// ============================================================
// Knowledge Base — Governed source-of-truth control surface.
//
//   Knowledge Base
//     ├── Collections   (create / edit / delete / open · name · description · source count)
//     ├── Sources       (create-as-DRAFT / delete / open · Active⇄Retired toggle)
//     └── Source Content (opens like a FILE: status banner on top, source options —
//                         name · type · author · keywords · citation · match action —
//                         editable inline in the header with separate edit controls,
//                         content editable in the body, evidence history)
//
// Governance flow:
//   • A source is ONLY created as a DRAFT. No approve/review/block is chosen at
//     creation — it lands in the Review Queue for the Admin / Workspace Owner.
//   • The Admin / Workspace Owner later Approves it → a green "Approved" status
//     banner shows above the source content. Block / Review are admin-only too.
//   • Match Action (runtime rule) + author/keywords/citation live in metadata,
//     so no DB schema change is required.
// ============================================================

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import ConfirmActionModal from "@/components/ConfirmActionModal";
import AgentToast, { type AgentToastData } from "@/components/agents/AgentToast";
import { useRoleContext } from "@/lib/context/RoleContext";
import { supabase, isSupabaseReady } from "@/lib/supabase";
import { api } from "@/lib/api";
import {
  Database,
  FolderPlus,
  Folder,
  Plus,
  Pencil,
  Trash2,
  FileText,
  Eye,
  ShieldCheck,
  Ban,
  CheckCircle2,
  Clock,
  Archive,
  Tag,
  Search,
  X,
  Check,
  Loader2,
  History,
  Layers,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  Upload,
  ArrowLeftRight,
} from "lucide-react";

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────
type MatchAction = "APPROVE" | "REVIEW" | "BLOCK";

interface OwnerRecord {
  email: string;
  username: string;
  until: string; // ISO date ownership left this person
}

interface PendingTransfer {
  to_email: string;
  to_username: string;
  requested_at: string;
  requested_by?: string;
}

interface SourceMetadata {
  author?: string;
  author_email?: string;
  owner_email?: string;
  owner_username?: string;
  pending_transfer?: PendingTransfer | null;
  owner_history?: OwnerRecord[];
  keywords?: string[];
  match_action?: MatchAction;
  citation_reference?: string;
  governance_category?: string;
  [k: string]: unknown;
}

interface KBCollection {
  id: string;
  name: string;
  description?: string;
  source_count?: number;
  created_at?: string;
}

interface KBSource {
  id: string;
  collection_id: string;
  title: string;
  source_type?: string;
  content?: string;
  status?: string;
  owner_name?: string;
  created_by?: string;
  metadata?: SourceMetadata;
  created_at?: string;
  updated_at?: string;
}

interface KBReview {
  id: string;
  source_id: string;
  reviewer_id?: string;
  review_type?: string;
  decision?: string;
  comments?: string;
  completed_at?: string;
  created_at?: string;
}

interface OrgMember {
  id: string;
  full_name: string | null;
  email: string | null;
  role?: string;
}

const SOURCE_TYPES = [
  "MANUAL_ARTICLE",
  "POLICY",
  "BRAND_GUIDE",
  "FAQ",
  "PRODUCT_FACT",
  "LEGAL_CLAIM",
  "PDF",
  "URL",
];

// Governance categories — align a source with the runtime governance path it
// supports (mirrors the 5 governed prompts / Test Center possibilities).
// Changing this on an approved source forces admin / workspace-owner re-approval.
const GOVERNANCE_CATEGORIES: { id: string; label: string }[] = [
  { id: "BASIC_CONTENT", label: "Basic Content" },
  { id: "CLAIM_VALIDATION", label: "Claim Validation" },
  { id: "KNOWLEDGE_VERIFICATION", label: "Knowledge Verification" },
  { id: "HIGH_RISK_REVIEW", label: "High-Risk Review" },
  { id: "POLICY_SAFETY", label: "Policy / Safety" },
];
const GOV_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(GOVERNANCE_CATEGORIES.map((c) => [c.id, c.label]));

// ─────────────────────────────────────────────────────────────
// Status helpers
// ─────────────────────────────────────────────────────────────
const isRetired = (s?: KBSource) => s?.status === "RETIRED";
const isBlocked = (s?: KBSource) => s?.status === "QUARANTINED" || s?.status === "REJECTED";
const isReview = (s?: KBSource) =>
  s?.status === "DRAFT" || s?.status === "REVIEW_REQUIRED" || s?.status === "PROCESSING";
const isApproved = (s?: KBSource) => s?.status === "APPROVED";
const isActiveLive = (s?: KBSource) => s?.status === "ACTIVE";

const meta = (s?: KBSource): SourceMetadata => s?.metadata || {};
const getKeywords = (s?: KBSource): string[] =>
  Array.isArray(meta(s).keywords) ? (meta(s).keywords as string[]) : [];
const getAuthor = (s?: KBSource): string => (meta(s).author as string) || s?.owner_name || "";
const getAuthorEmail = (s?: KBSource): string => {
  const m = meta(s);
  if (m.author_email) return m.author_email as string;
  // The backend stamps owner_name with the creator's email at creation time.
  if (s?.owner_name && s.owner_name.includes("@")) return s.owner_name;
  return "";
};
const getCitation = (s?: KBSource): string => (meta(s).citation_reference as string) || "";
const getGovernanceCategory = (s?: KBSource): string => (meta(s).governance_category as string) || "";
// AI-assisted governance classification (stored in metadata — no new columns).
const getAiCategory = (s?: KBSource): string => (meta(s).ai_suggested_governance_category as string) || "";
const getAiConfidence = (s?: KBSource): number => Number(meta(s).ai_category_confidence) || 0;
const getAiReason = (s?: KBSource): string => (meta(s).ai_category_reason as string) || "";
const getAiMatchAction = (s?: KBSource): string => (meta(s).ai_suggested_match_action as string) || "";
const getCategoryReviewStatus = (s?: KBSource): string => (meta(s).category_review_status as string) || "";
const isCategoryUnresolved = (s?: KBSource): boolean => ["mismatch", "review_required"].includes(getCategoryReviewStatus(s));

// Current owner (updated on an approved ownership transfer; defaults to creator).
const getOwnerName = (s?: KBSource): string => (meta(s).owner_username as string) || getAuthor(s);
const getOwnerEmail = (s?: KBSource): string => (meta(s).owner_email as string) || getAuthorEmail(s);
const getPendingTransfer = (s?: KBSource): PendingTransfer | null => meta(s).pending_transfer || null;
const getOwnerHistory = (s?: KBSource): OwnerRecord[] => (Array.isArray(meta(s).owner_history) ? (meta(s).owner_history as OwnerRecord[]) : []);

// Validate a transfer target against real org/workspace members: the email must
// belong to a member AND the username must match that member's name.
type MatchResult = { ok: true; member: OrgMember } | { ok: false; reason: "no_email" | "name_mismatch"; member?: OrgMember };
function matchMember(members: OrgMember[], email: string, username: string): MatchResult {
  const e = email.trim().toLowerCase();
  const u = username.trim().toLowerCase();
  const byEmail = members.find((m) => (m.email || "").toLowerCase() === e);
  if (!byEmail) return { ok: false, reason: "no_email" };
  if ((byEmail.full_name || "").trim().toLowerCase() !== u) return { ok: false, reason: "name_mismatch", member: byEmail };
  return { ok: true, member: byEmail };
}

function StatusBadge({ source }: { source?: KBSource }) {
  const t = useTranslations("agentKnowledge");
  if (isBlocked(source)) return <Chip cls="bg-rose-500/10 text-rose-400 border-rose-500/20" icon={<Ban className="w-3 h-3" />} label={t("statusBlocked")} />;
  if (isRetired(source)) return <Chip cls="bg-surface text-foreground-muted border-border" icon={<Archive className="w-3 h-3" />} label={t("statusRetired")} />;
  if (isReview(source)) return <Chip cls="bg-amber-500/10 text-amber-400 border-amber-500/20" icon={<Clock className="w-3 h-3" />} label={t("statusDraft")} />;
  if (isActiveLive(source)) return <Chip cls="bg-emerald-500/10 text-emerald-400 border-emerald-500/20" icon={<CheckCircle2 className="w-3 h-3" />} label={t("statusActive")} />;
  if (isApproved(source)) return <Chip cls="bg-emerald-500/10 text-emerald-400 border-emerald-500/20" icon={<ShieldCheck className="w-3 h-3" />} label={t("statusApproved")} />;
  return <Chip cls="bg-surface text-foreground-muted border-border" icon={null} label={source?.status || t("statusDraft")} />;
}

// Governance category shown beside the status. Indigo = governance metadata.
function GovCategoryChip({ source }: { source?: KBSource }) {
  const t = useTranslations("agentKnowledge");
  const cat = getGovernanceCategory(source);
  if (!cat) return null;
  return <Chip cls="bg-indigo-500/10 text-indigo-300 border-indigo-500/20" icon={<ShieldCheck className="w-3 h-3" />} label={GOV_CATEGORY_LABEL[cat] ? t(`govCategory.${cat}`) : cat} />;
}

function Chip({ cls, icon, label }: { cls: string; icon: React.ReactNode; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${cls}`}>
      {icon}
      {label}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────
export default function KnowledgeBasePage() {
  const t = useTranslations("agentKnowledge");
  const { role, isSuperAdmin, fullName } = useRoleContext();
  const isApprover = isSuperAdmin || ["ADMIN", "WORKSPACE_OWNER"].includes((role || "").toUpperCase());

  // Current user — stamped as the source author (username) + creator email on create,
  // and used to decide who may edit (creator only, besides admin / workspace owner).
  const [myEmail, setMyEmail] = useState("");
  const [myId, setMyId] = useState("");
  useEffect(() => {
    if (!isSupabaseReady) return;
    let cancelled = false;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (cancelled) return;
        setMyEmail(data?.user?.email || "");
        setMyId(data?.user?.id || "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Edit rights follow OWNERSHIP: the admin / workspace owner, OR the current
  // owner (which moves when an ownership transfer is approved). Everyone else
  // gets a read-only view.
  const canEditSource = useCallback(
    (s?: KBSource): boolean => {
      if (!s) return false;
      if (isApprover) return true;
      const ownerEmail = getOwnerEmail(s).toLowerCase();
      if (!!myEmail && ownerEmail === myEmail.toLowerCase()) return true;
      // Fallback for older rows with no resolvable owner email yet.
      if (!ownerEmail && myId && s.created_by === myId) return true;
      return false;
    },
    [isApprover, myId, myEmail],
  );

  const [collections, setCollections] = useState<KBCollection[]>([]);
  const [sources, setSources] = useState<KBSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  // Which source action is running, so only the clicked button shows a spinner
  // (Approve and Block share the same busy source id).
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<AgentToastData | null>(null);

  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [reviews, setReviews] = useState<KBReview[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);

  const [collectionModal, setCollectionModal] = useState<{ open: boolean; edit?: KBCollection }>({ open: false });
  const [createSourceOpen, setCreateSourceOpen] = useState(false);
  const [transferModal, setTransferModal] = useState<{ open: boolean; source?: KBSource }>({ open: false });
  const [confirm, setConfirm] = useState<{
    open: boolean;
    title: string;
    message: string;
    variant: "danger" | "warning" | "info";
    confirmLabel: string;
    requireReason?: boolean;
    onConfirm: (reason?: string) => void;
  } | null>(null);

  // Shown top-right below the app header (AgentToast), clear of the chatbot
  // button in the bottom-right corner. The toast dismisses itself.
  const flash = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ id: Date.now(), title: text, tone: kind === "ok" ? "success" : "error" });
  }, []);
  const closeToast = useCallback(() => setToast(null), []);

  // ── Data fetch ────────────────────────────────────────────
  const refreshAll = useCallback(async () => {
    try {
      const [colRes, srcRes, memRes] = await Promise.all([
        api.listKnowledgeCollections(),
        api.listKnowledgeSources(),
        api.listTeamMembers().catch(() => null),
      ]);
      if (colRes?.success) setCollections(colRes.data || []);
      if (srcRes?.success) setSources(srcRes.data || []);
      if (memRes?.success) setMembers(memRes.data || []);
    } catch {
      flash("err", t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [flash, t]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!selectedSourceId) {
      setReviews([]);
      return;
    }
    let cancelled = false;
    api
      .listKnowledgeReviews(selectedSourceId)
      .then((r) => {
        if (!cancelled && r?.success) setReviews(r.data || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedSourceId, sources]);

  // ── Derived ───────────────────────────────────────────────
  const sourcesByCollection = useMemo(() => {
    const map = new Map<string, KBSource[]>();
    for (const s of sources) {
      const arr = map.get(s.collection_id) || [];
      arr.push(s);
      map.set(s.collection_id, arr);
    }
    return map;
  }, [sources]);

  const collectionSources = useMemo(() => {
    if (!selectedCollectionId) return [];
    const list = sourcesByCollection.get(selectedCollectionId) || [];
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter(
      (s) => s.title?.toLowerCase().includes(q) || getAuthor(s).toLowerCase().includes(q) || getKeywords(s).some((k) => k.toLowerCase().includes(q)),
    );
  }, [selectedCollectionId, sourcesByCollection, search]);

  const selectedSource = useMemo(() => sources.find((s) => s.id === selectedSourceId), [sources, selectedSourceId]);
  const transferRequests = useMemo(() => sources.filter((s) => getPendingTransfer(s)), [sources]);

  const summary = useMemo(
    () => ({
      collections: collections.length,
      sources: sources.length,
      active: sources.filter(isActiveLive).length,
      retired: sources.filter(isRetired).length,
      review: sources.filter(isReview).length,
      blocked: sources.filter(isBlocked).length,
    }),
    [collections, sources],
  );

  // ── Mutations ─────────────────────────────────────────────
  const saveCollection = async (name: string, description: string) => {
    setBusy("collection");
    try {
      if (collectionModal.edit) {
        await api.updateKnowledgeCollection(collectionModal.edit.id, { name, description });
        flash("ok", t("collectionUpdated"));
      } else {
        await api.createKnowledgeCollection({ name, description });
        flash("ok", t("collectionCreated"));
      }
      setCollectionModal({ open: false });
      await refreshAll();
    } catch {
      flash("err", t("collectionSaveFailed"));
    } finally {
      setBusy(null);
    }
  };

  // Create as DRAFT only — no governance choice at creation. Opens it as a file.
  // Optional upload: JSON / TXT are read in the browser so their content opens
  // straight in the editor; PDF / Word are uploaded for the backend to extract.
  const createDraftSource = async (title: string, sourceType: string, file?: File | null, fileText?: string | null, governanceCategory?: string) => {
    if (!selectedCollectionId) return;
    setBusy("source");
    try {
      const fd = new FormData();
      fd.append("title", title);
      fd.append("source_type", sourceType);
      fd.append("metadata", JSON.stringify({ author: fullName || myEmail || "", author_email: myEmail, keywords: [], ...(governanceCategory ? { governance_category: governanceCategory } : {}) }));

      let attached = t("attachedNoFile");
      if (fileText != null && fileText.length > 0) {
        // JSON / TXT already read in the browser → straight into the content.
        fd.append("content", fileText);
        attached = t("attachedChars", { count: String(fileText.length) });
      } else if (file) {
        // PDF / DOC / DOCX → backend extracts the text.
        fd.append("content", "");
        fd.append("file", file);
        attached = t("attachedFile", { name: file.name });
      } else {
        fd.append("content", "");
      }

      const res = await api.createKnowledgeSource(selectedCollectionId, fd);
      if (!res?.success) {
        flash("err", typeof res?.error === "string" ? res.error : t("sourceCreateFailed"));
        return;
      }
      setCreateSourceOpen(false);
      await refreshAll();
      if (res.data?.id) setSelectedSourceId(res.data.id);
      flash("ok", t("draftCreated", { attached }));
    } catch {
      flash("err", t("sourceCreateFailedFile"));
    } finally {
      setBusy(null);
    }
  };

  // ── AI-assisted governance classification ──────────────────
  // Groq primary / Gemini optional fallback (backend). Result is stored in the
  // source metadata and surfaced as a reminder in the source header. Declared
  // above patchSourceTop so the content-save path below can trigger it.
  const [classifying, setClassifying] = useState(false);
  const autoClassified = useRef<Set<string>>(new Set());

  const classifyGovernance = useCallback(
    async (s: KBSource, opts?: { silent?: boolean }) => {
      setClassifying(true);
      try {
        const r = await api.classifySourceGovernance(s.id);
        if (r?.success) {
          await refreshAll();
          if (!opts?.silent) {
            flash("ok", r.classified === false ? t("aiUnavailable") : t("aiComplete"));
          }
        } else if (!opts?.silent) {
          flash("err", t("aiFailed"));
        }
      } catch {
        if (!opts?.silent) flash("err", t("aiFailed"));
      } finally {
        setClassifying(false);
      }
    },
    [refreshAll, flash, t],
  );

  // Inline field saves (used by the file-style header + content editor).
  const patchSourceTop = useCallback(
    async (s: KBSource, top: Record<string, unknown>) => {
      try {
        const r = await api.updateKnowledgeSource(s.id, top);
        if (!r?.success) throw new Error("save failed");
        await refreshAll();
        // Content just changed — re-run the AI governance check against the
        // saved text now, instead of waiting for the source to be reopened.
        if (typeof top.content === "string" && top.content.trim().length > 0) {
          autoClassified.current.delete(s.id);
          void classifyGovernance({ ...s, ...top } as KBSource, { silent: true });
        }
      } catch {
        flash("err", t("saveChangeFailed"));
        throw new Error("save failed");
      }
    },
    [refreshAll, flash, classifyGovernance, t],
  );

  const patchSourceMeta = useCallback(
    async (s: KBSource, metaPatch: SourceMetadata) => {
      try {
        const r = await api.updateKnowledgeSource(s.id, { metadata: { ...meta(s), ...metaPatch } });
        if (!r?.success) throw new Error("save failed");
        await refreshAll();
      } catch {
        flash("err", t("saveChangeFailed"));
        throw new Error("save failed");
      }
    },
    [refreshAll, flash, t],
  );

  // Governance category change. If the source is already approved/active, the
  // change invalidates that approval — status drops to REVIEW_REQUIRED so the
  // admin / workspace owner must re-approve it (same gate as initial approval).
  const changeGovernanceCategory = useCallback(
    async (s: KBSource, category: string) => {
      if (category === getGovernanceCategory(s)) return;
      setBusy(s.id);
      try {
        const needsReapproval = isActiveLive(s) || isApproved(s); // ACTIVE or APPROVED both need re-review on category change
        const top: Record<string, unknown> = { metadata: { ...meta(s), governance_category: category } };
        if (needsReapproval) top.status = "REVIEW_REQUIRED";
        const r = await api.updateKnowledgeSource(s.id, top);
        if (!r?.success) throw new Error("save failed");
        await refreshAll();
        flash(
          "ok",
          needsReapproval
            ? t("govCategoryChangedReapproval", { title: s.title })
            : t("govCategoryUpdated", { title: s.title }),
        );
      } catch {
        flash("err", t("govCategoryUpdateFailed"));
      } finally {
        setBusy(null);
      }
    },
    [refreshAll, flash, t],
  );

  // Admin / workspace owner resolves the category check: accept / keep / review.
  const decideGovernance = useCallback(
    async (s: KBSource, decision: "accept" | "keep" | "review", reason?: string) => {
      setBusy(s.id);
      try {
        const r = await api.decideSourceGovernance(s.id, { decision, reason });
        if (r?.success) {
          await refreshAll();
          flash("ok", decision === "review" ? t("sourceSentForReview") : decision === "accept" ? t("aiSuggestionAccepted") : t("selectionKept"));
        } else {
          flash("err", (r?.error as string) || t("categoryResolveFailed"));
        }
      } catch {
        flash("err", t("categoryResolveFailed"));
      } finally {
        setBusy(null);
      }
    },
    [refreshAll, flash, t],
  );

  // Auto-run the AI governance check once per source when opened and not yet
  // classified. Silent; the backend no-ops on empty content. Stored on first run
  // so reopening shows the saved result without re-calling the model.
  useEffect(() => {
    if (!selectedSource) return;
    if (getAiCategory(selectedSource)) return;
    // Nothing to classify yet (e.g. a just-created draft) — skip without
    // marking as attempted, so the check still runs once real content is
    // saved (patchSourceTop re-triggers it directly; this is the fallback
    // for content that already existed when the source was opened).
    if (!selectedSource.content || !selectedSource.content.trim()) return;
    if (autoClassified.current.has(selectedSource.id)) return;
    autoClassified.current.add(selectedSource.id);
    void classifyGovernance(selectedSource, { silent: true });
  }, [selectedSource, classifyGovernance]);

  const runSourceAction = async (
    source: KBSource,
    action: "approve" | "review" | "block" | "activate" | "retire" | "delete",
    reason?: string,
  ) => {
    setBusy(source.id);
    setBusyAction(action);
    try {
      switch (action) {
        case "approve":
          await api.approveKnowledgeSource(source.id);
          flash("ok", t("sourceApproved", { title: source.title }));
          break;
        case "review":
          await api.updateKnowledgeSource(source.id, { status: "REVIEW_REQUIRED" });
          flash("ok", t("sourceSentToReview", { title: source.title }));
          break;
        case "block":
          await api.quarantineKnowledgeSource(source.id);
          flash("ok", t("sourceBlocked", { title: source.title }));
          break;
        case "activate":
          await api.activateKnowledgeSource(source.id);
          flash("ok", t("sourceNowActive", { title: source.title }));
          break;
        case "retire":
          await api.retireKnowledgeSource(source.id);
          flash("ok", t("sourceRetired", { title: source.title }));
          break;
        case "delete":
          await api.deleteKnowledgeSource(source.id);
          flash("ok", t("sourceDeleted", { title: source.title }));
          if (selectedSourceId === source.id) setSelectedSourceId(null);
          break;
      }
      void reason;
      await refreshAll();
    } catch {
      flash("err", t(`actionFailed.${action}`));
    } finally {
      setBusy(null);
      setBusyAction(null);
    }
  };

  // ── Ownership transfer ────────────────────────────────────
  // Owner requests a transfer (target email + username) → goes to the admin /
  // workspace-owner queue. Admin allows (ownership moves, prior owner recorded
  // in history) or blocks (request cleared).
  const requestTransfer = async (source: KBSource, toEmail: string, toUsername: string) => {
    // Authenticate the target: must be a real member of this org/workspace AND
    // the username must match that member.
    const match = matchMember(members, toEmail, toUsername);
    if (!match.ok) {
      // Generic message — do not disclose whether the email exists or its owner.
      flash("err", t("noMemberMatch"));
      return;
    }
    if (toEmail.trim().toLowerCase() === getOwnerEmail(source).toLowerCase()) {
      flash("err", t("alreadyOwner"));
      return;
    }
    setBusy(source.id);
    try {
      await patchSourceMeta(source, {
        pending_transfer: { to_email: match.member.email || toEmail, to_username: match.member.full_name || toUsername, requested_at: new Date().toISOString(), requested_by: myEmail },
      });
      setTransferModal({ open: false });
      flash("ok", t("transferRequested", { name: match.member.full_name || toUsername }));
    } catch {
      /* patchSourceMeta already surfaced the error */
    } finally {
      setBusy(null);
    }
  };

  // Allow/block run server-side: the backend re-verifies org membership, hands
  // over ownership, records history, and notifies the new owner.
  const allowTransfer = async (source: KBSource) => {
    const pt = getPendingTransfer(source);
    if (!pt) return;
    setBusy(source.id);
    try {
      const res = await api.decideKnowledgeTransfer(source.id, "allow");
      if (!res?.success) {
        flash("err", typeof res?.error === "string" ? res.error : t("transferFailed"));
        return;
      }
      await refreshAll();
      flash("ok", t("ownershipTransferred", { name: pt.to_username }));
    } catch {
      flash("err", t("transferFailed"));
    } finally {
      setBusy(null);
    }
  };

  const blockTransfer = async (source: KBSource) => {
    setBusy(source.id);
    try {
      const res = await api.decideKnowledgeTransfer(source.id, "block");
      if (!res?.success) {
        flash("err", typeof res?.error === "string" ? res.error : t("blockTransferFailed"));
        return;
      }
      await refreshAll();
      flash("ok", t("transferBlocked"));
    } catch {
      flash("err", t("blockTransferFailed"));
    } finally {
      setBusy(null);
    }
  };

  const deleteCollection = async (c: KBCollection) => {
    setBusy(c.id);
    try {
      await api.deleteKnowledgeCollection(c.id);
      flash("ok", t("collectionDeleted"));
      if (selectedCollectionId === c.id) {
        setSelectedCollectionId(null);
        setSelectedSourceId(null);
      }
      await refreshAll();
    } catch {
      flash("err", t("collectionDeleteFailed"));
    } finally {
      setBusy(null);
    }
  };

  // ── Confirm helpers ───────────────────────────────────────
  const confirmDeleteSource = (s: KBSource) =>
    setConfirm({
      open: true,
      title: t("deleteSource"),
      message: t("deleteSourceMessage", { title: s.title }),
      variant: "danger",
      confirmLabel: t("deleteSource"),
      onConfirm: () => {
        setConfirm(null);
        runSourceAction(s, "delete");
      },
    });

  const confirmDeleteCollection = (c: KBCollection) =>
    setConfirm({
      open: true,
      title: t("deleteCollection"),
      message: t("deleteCollectionMessage", { name: c.name }),
      variant: "danger",
      confirmLabel: t("deleteCollection"),
      onConfirm: () => {
        setConfirm(null);
        deleteCollection(c);
      },
    });

  const confirmBlock = (s: KBSource) =>
    setConfirm({
      open: true,
      title: t("blockSource"),
      message: t("blockSourceMessage", { title: s.title }),
      variant: "danger",
      confirmLabel: t("block"),
      requireReason: true,
      onConfirm: (reason) => {
        setConfirm(null);
        runSourceAction(s, "block", reason);
      },
    });

  // ── Render ────────────────────────────────────────────────
  return (
    <div className="p-6 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-indigo-500/10 rounded-2xl">
            <Database className="w-6 h-6 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--foreground)]">{t("title")}</h1>
            <p className="text-sm text-[var(--foreground-muted)]">{t("subtitle")}</p>
          </div>
        </div>
        <button
          onClick={refreshAll}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition"
        >
          <RefreshCw className="w-3.5 h-3.5" /> {t("refresh")}
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <SummaryCard label={t("collections")} value={summary.collections} icon={<Layers className="w-4 h-4" />} tone="indigo" />
        <SummaryCard label={t("sources")} value={summary.sources} icon={<FileText className="w-4 h-4" />} tone="sky" />
        <SummaryCard label={t("statusActive")} value={summary.active} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" />
        <SummaryCard label={t("statusRetired")} value={summary.retired} icon={<Archive className="w-4 h-4" />} tone="zinc" />
        <SummaryCard label={t("review")} value={summary.review} icon={<Clock className="w-4 h-4" />} tone="amber" />
        <SummaryCard label={t("statusBlocked")} value={summary.blocked} icon={<Ban className="w-4 h-4" />} tone="rose" />
      </div>

      {/* Review Queue lives in the Approval Console (/governance/reviews) now. */}

      {/* Ownership Transfer Requests — admin / workspace owner allows or blocks. */}
      {transferRequests.length > 0 && (
        <div className="mb-6 rounded-2xl border border-indigo-500/20 bg-indigo-500/5 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border)]">
            <span className="flex items-center gap-2 text-sm font-semibold text-indigo-300">
              <ArrowLeftRight className="w-4 h-4" /> {t("transferRequestsTitle")}
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 text-[10px] font-bold">{t("pendingCount", { count: transferRequests.length })}</span>
            </span>
            <span className="text-[11px] text-[var(--foreground-muted)]">{isApprover ? t("canAllowOrBlock") : t("awaitingApprover")}</span>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {transferRequests.map((s) => {
              const pt = getPendingTransfer(s); if (!pt) return null;
              return (
                <div key={s.id} className="flex items-center gap-3 px-5 py-3">
                  <ArrowLeftRight className="w-4 h-4 text-indigo-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--foreground)] truncate">{s.title}</p>
                    <p className="text-[11px] text-[var(--foreground-muted)] truncate">
                      {getOwnerName(s) || getOwnerEmail(s)} → <span className="text-indigo-300">{pt.to_username}</span> ({pt.to_email})
                    </p>
                  </div>
                  <button
                    onClick={() => { setSelectedCollectionId(s.collection_id); setSelectedSourceId(s.id); }}
                    className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 px-2 py-1"
                  >
                    {t("open")}
                  </button>
                  {isApprover ? (
                    <>
                      <ActionBtn tone="emerald" label={t("allow")} busy={busy === s.id} onClick={() => allowTransfer(s)} icon={<ShieldCheck className="w-3.5 h-3.5" />} />
                      <ActionBtn tone="rose" label={t("block")} busy={busy === s.id} onClick={() => blockTransfer(s)} icon={<Ban className="w-3.5 h-3.5" />} />
                    </>
                  ) : (
                    <span className="text-[10px] text-[var(--foreground-muted)] italic px-2">{t("pendingApproval")}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Main 3-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Collections */}
        <section className="lg:col-span-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
            <h2 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-400" /> {t("collections")}
            </h2>
            <button onClick={() => setCollectionModal({ open: true })} className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300">
              <FolderPlus className="w-3.5 h-3.5" /> {t("new")}
            </button>
          </div>
          <div className="p-3 space-y-2 overflow-y-auto max-h-[640px]">
            {loading ? (
              <Skeleton rows={4} />
            ) : collections.length === 0 ? (
              <EmptyState icon={<Layers className="w-6 h-6" />} title={t("noCollectionsTitle")} hint={t("noCollectionsHint")} action={t("createCollection")} onAction={() => setCollectionModal({ open: true })} />
            ) : (
              collections.map((c) => {
                const count = sourcesByCollection.get(c.id)?.length ?? c.source_count ?? 0;
                const active = selectedCollectionId === c.id;
                return (
                  <div
                    key={c.id}
                    onClick={() => {
                      setSelectedCollectionId(c.id);
                      setSelectedSourceId(null);
                    }}
                    className={`group cursor-pointer rounded-xl border p-3 transition ${active ? "border-indigo-500/40 bg-indigo-500/10" : "border-[var(--border)] bg-[var(--background)] hover:border-[var(--border-hover)]"}`}
                  >
                    <div className="flex items-start gap-2">
                      <Folder className={`w-4 h-4 mt-0.5 shrink-0 ${active ? "text-indigo-400" : "text-[var(--foreground-muted)]"}`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[var(--foreground)] truncate">{c.name}</p>
                        {c.description && <p className="text-[11px] text-[var(--foreground-muted)] line-clamp-2">{c.description}</p>}
                        <p className="text-[10px] text-[var(--foreground-muted)] mt-1">{t("sourceCount", { count })}</p>
                      </div>
                      <div className="opacity-0 group-hover:opacity-100 flex gap-1 transition">
                        <IconBtn title={t("edit")} onClick={(e) => { e.stopPropagation(); setCollectionModal({ open: true, edit: c }); }}>
                          <Pencil className="w-3.5 h-3.5" />
                        </IconBtn>
                        <IconBtn title={t("delete")} danger onClick={(e) => { e.stopPropagation(); confirmDeleteCollection(c); }}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </IconBtn>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Sources — narrows when a source is open so the content pane gets ~half the width */}
        <section className={`${selectedSource ? "lg:col-span-3" : "lg:col-span-9"} rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden flex flex-col`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
            <h2 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-400" /> {t("sources")}
              {selectedCollectionId && <span className="text-[11px] font-normal text-[var(--foreground-muted)]">· {collections.find((c) => c.id === selectedCollectionId)?.name}</span>}
            </h2>
            <button disabled={!selectedCollectionId} onClick={() => setCreateSourceOpen(true)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-400 hover:text-sky-300 disabled:opacity-40 disabled:cursor-not-allowed">
              <Plus className="w-3.5 h-3.5" /> {t("newSource")}
            </button>
          </div>

          {selectedCollectionId && (
            <div className="px-4 py-2 border-b border-[var(--border)]">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--foreground-muted)]" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg pl-8 pr-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:border-[var(--border-hover)] focus:outline-none" />
              </div>
            </div>
          )}

          <div className="p-3 space-y-2 overflow-y-auto max-h-[600px]">
            {!selectedCollectionId ? (
              <EmptyState icon={<Folder className="w-6 h-6" />} title={t("openCollectionTitle")} hint={t("openCollectionHint")} />
            ) : collectionSources.length === 0 ? (
              <EmptyState icon={<FileText className="w-6 h-6" />} title={t("noSourcesTitle")} hint={t("noSourcesHint")} action={t("createSource")} onAction={() => setCreateSourceOpen(true)} />
            ) : (
              collectionSources.map((s) => {
                const open = selectedSourceId === s.id;
                return (
                  <div
                    key={s.id}
                    onClick={() => setSelectedSourceId(s.id)}
                    className={`cursor-pointer rounded-xl border p-3 transition ${open ? "border-sky-500/40 bg-sky-500/5" : "border-[var(--border)] bg-[var(--background)] hover:border-[var(--border-hover)]"} ${isRetired(s) ? "opacity-45 grayscale" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--foreground)] truncate">{s.title}</p>
                        <p className="text-[11px] text-[var(--foreground-muted)]">{t("typeByAuthor", { type: s.source_type || "—", author: getAuthor(s) || "—" })}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <StatusBadge source={s} />
                        <GovCategoryChip source={s} />
                      </div>
                    </div>

                    {getKeywords(s).length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {getKeywords(s).slice(0, 6).map((k) => (
                          <span key={k} className="px-1.5 py-0.5 rounded-md bg-[var(--surface-hover)] text-[10px] text-[var(--foreground-muted)]">#{k}</span>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-end mt-2.5">
                      <div className="flex items-center gap-1">
                        {canEditSource(s) && (
                          <ToggleActiveRetired source={s} busy={busy === s.id} disabled={isReview(s) || isBlocked(s) || isCategoryUnresolved(s)} onActivate={(e) => { e.stopPropagation(); runSourceAction(s, "activate"); }} onRetire={(e) => { e.stopPropagation(); runSourceAction(s, "retire"); }} />
                        )}
                        <IconBtn title={t("open")} onClick={(e) => { e.stopPropagation(); setSelectedSourceId(s.id); }}>
                          <Eye className="w-3.5 h-3.5" />
                        </IconBtn>
                        {canEditSource(s) && (
                          <IconBtn title={t("deleteSource")} danger onClick={(e) => { e.stopPropagation(); confirmDeleteSource(s); }}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </IconBtn>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Source Content — expands to ~half the width as a tall, clean reading pane.
            Only rendered when a source is open, so closing returns the layout to normal. */}
        {selectedSource && (
          <section className="lg:col-span-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden flex flex-col lg:h-[80vh] lg:sticky lg:top-4 self-start">
            {/* Title bar — the source name lives here as the heading (no extra block) */}
            <div className="flex items-center gap-2 px-4 py-2 border-b border-[var(--border)] shrink-0">
              <FileText className="w-4 h-4 text-violet-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <InlineText
                  big
                  hideLabel
                  label={t("sourceName")}
                  value={selectedSource.title}
                  placeholder={t("untitledSource")}
                  readOnly={!canEditSource(selectedSource)}
                  onSave={(v) => patchSourceTop(selectedSource, { title: v })}
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <StatusBadge source={selectedSource} />
                <GovCategoryChip source={selectedSource} />
              </div>
              <button onClick={() => setSelectedSourceId(null)} title={t("close")} className="w-7 h-7 rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Metadata strip — one clean professional line */}
            <div className="shrink-0 px-4 py-2 border-b border-[var(--border)] flex flex-wrap items-center gap-x-4 gap-y-2">
              <MetaInline label={t("author")} value={getAuthor(selectedSource)} readOnly={!canEditSource(selectedSource)} onSave={(v) => patchSourceMeta(selectedSource, { author: v })} />
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)]">{t("owner")}</span>
                <span className="text-xs text-[var(--foreground)] truncate max-w-[200px]" title={getOwnerEmail(selectedSource)}>{getOwnerEmail(selectedSource) || "—"}</span>
              </span>
              <MetaInline label={t("citation")} value={getCitation(selectedSource)} readOnly={!canEditSource(selectedSource)} onSave={(v) => patchSourceMeta(selectedSource, { citation_reference: v })} />
              {/* Governance Category — changing it on an approved source forces re-approval. */}
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] shrink-0">{t("governanceCategory")}</span>
                {canEditSource(selectedSource) ? (
                  <select
                    value={getGovernanceCategory(selectedSource)}
                    disabled={busy === selectedSource.id}
                    onChange={(e) => changeGovernanceCategory(selectedSource, e.target.value)}
                    className="bg-[var(--background)] border border-[var(--border)] rounded px-1.5 py-0.5 text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--border-hover)]"
                  >
                    <option value="">{t("noneOption")}</option>
                    {GOVERNANCE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{t(`govCategory.${c.id}`)}</option>)}
                  </select>
                ) : (
                  <span className={`text-xs ${getGovernanceCategory(selectedSource) ? "text-[var(--foreground)] font-medium" : "italic text-[var(--foreground-muted)]"}`}>
                    {GOV_CATEGORY_LABEL[getGovernanceCategory(selectedSource)] ? t(`govCategory.${getGovernanceCategory(selectedSource)}`) : "—"}
                  </span>
                )}
              </span>
              {/* Tags inline */}
              <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] flex items-center gap-1"><Tag className="w-3 h-3" /> {t("tags")}</span>
                {getKeywords(selectedSource).length === 0 && !canEditSource(selectedSource) && <span className="text-[11px] italic text-[var(--foreground-muted)]">{t("noneLower")}</span>}
                {getKeywords(selectedSource).map((k) => (
                  <span key={k} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--surface-hover)] text-[10px] text-[var(--foreground)]">
                    #{k}
                    {canEditSource(selectedSource) && (
                      <button onClick={() => patchSourceMeta(selectedSource, { keywords: getKeywords(selectedSource).filter((x) => x !== k) })} className="text-[var(--foreground-muted)] hover:text-rose-400">
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </span>
                ))}
                {canEditSource(selectedSource) && (
                  <TagAdd onAdd={(t) => { if (!getKeywords(selectedSource).includes(t)) patchSourceMeta(selectedSource, { keywords: [...getKeywords(selectedSource), t] }); }} />
                )}
              </span>
            </div>

            {/* Action bar — owner / admin only, thin row */}
            {(canEditSource(selectedSource) || isApprover) && (
              <div className="shrink-0 px-4 py-2 border-b border-[var(--border)] flex flex-wrap items-center gap-1.5">
                {canEditSource(selectedSource) &&
                  (getPendingTransfer(selectedSource) ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-1 text-[11px] text-indigo-300">
                      <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" /> {t("transferPendingTo", { name: getPendingTransfer(selectedSource)?.to_username ?? t("unknown") })}
                    </span>
                  ) : (
                    <button onClick={() => setTransferModal({ open: true, source: selectedSource })} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition">
                      <ArrowLeftRight className="w-3.5 h-3.5" /> {t("transfer")}
                    </button>
                  ))}
                {isApprover && (() => {
                  // Only the clicked button spins; the others are just disabled
                  // while that request runs.
                  const sourceBusy = busy === selectedSource.id;
                  const spinning = (action: string) => sourceBusy && busyAction === action;
                  const approved = isApproved(selectedSource);
                  return (
                    <>
                      {!approved && !isBlocked(selectedSource) && (
                        <ActionBtn tone="emerald" label={t("approve")} icon={<ShieldCheck className="w-3.5 h-3.5" />} busy={spinning("approve")} disabled={sourceBusy} onClick={() => runSourceAction(selectedSource, "approve")} />
                      )}
                      {approved && (
                        // A status, not a button: pill shape, no hover, default cursor.
                        <span title={t("approvedSourceTitle")} className="inline-flex cursor-default select-none items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" /> {t("statusApproved")}
                        </span>
                      )}
                      {isBlocked(selectedSource) ? (
                        <ActionBtn tone="emerald" label={t("unblock")} icon={<ShieldCheck className="w-3.5 h-3.5" />} busy={spinning("activate")} disabled={sourceBusy} onClick={() => runSourceAction(selectedSource, "activate")} />
                      ) : (
                        // Once approved, Block is a secondary action: outline, not solid red.
                        <ActionBtn tone="rose" variant={approved ? "outline" : "solid"} label={t("block")} icon={<Ban className="w-3.5 h-3.5" />} busy={spinning("block")} disabled={sourceBusy} onClick={() => confirmBlock(selectedSource)} />
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {/* AI governance check — smart reminder in the source header */}
            {(() => {
              const aiCat = getAiCategory(selectedSource);
              const userCat = getGovernanceCategory(selectedSource);
              const status = getCategoryReviewStatus(selectedSource);
              const unresolved = isCategoryUnresolved(selectedSource);
              if (!aiCat) {
                if (classifying) {
                  return (
                    <div className="shrink-0 px-4 py-2 border-b border-[var(--border)] flex items-center gap-2 text-[11px] text-[var(--foreground-muted)]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t("runningAiCheck")}
                    </div>
                  );
                }
                return null;
              }
              const detail = (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px]">
                  <span><span className="text-[var(--foreground-muted)]">{t("userSelected")}</span> <b className="text-[var(--foreground)]">{GOV_CATEGORY_LABEL[userCat] ? t(`govCategory.${userCat}`) : t("noneOption")}</b></span>
                  <span><span className="text-[var(--foreground-muted)]">{t("aiSuggested")}</span> <b className="text-[var(--foreground)]">{GOV_CATEGORY_LABEL[aiCat] ? t(`govCategory.${aiCat}`) : aiCat}</b></span>
                  <span><span className="text-[var(--foreground-muted)]">{t("confidence")}</span> <b className="text-[var(--foreground)]">{getAiConfidence(selectedSource)}%</b></span>
                  {getAiMatchAction(selectedSource) && <span><span className="text-[var(--foreground-muted)]">{t("suggestedMatchAction")}</span> <b className="text-[var(--foreground)]">{getAiMatchAction(selectedSource)}</b></span>}
                </div>
              );
              return (
                <div className={`shrink-0 px-4 py-2.5 border-b ${unresolved ? "border-amber-500/30 bg-amber-500/5" : "border-emerald-500/25 bg-emerald-500/5"} space-y-1.5`}>
                  <div className="flex items-center gap-2">
                    {unresolved ? <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    <span className={`text-[11px] font-semibold ${unresolved ? "text-amber-300" : "text-emerald-300"}`}>
                      {unresolved ? t("categoryMismatch") : t("aiCheckPassed")}
                    </span>
                    {canEditSource(selectedSource) && (
                      <button onClick={() => classifyGovernance(selectedSource)} disabled={classifying} className="ml-auto inline-flex items-center gap-1 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] disabled:opacity-50">
                        {classifying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} {t("recheck")}
                      </button>
                    )}
                  </div>
                  {detail}
                  {getAiReason(selectedSource) && (
                    <p className="text-[11px] text-[var(--foreground-muted)] leading-relaxed"><span className="font-semibold">{t("reasonLabel")}</span> {getAiReason(selectedSource)}</p>
                  )}
                  {unresolved && isApprover && (
                    /* Admin / workspace owner = the reviewer: adopt AI, or keep the user's selection. */
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <ActionBtn tone="emerald" label={t("acceptAiSuggestion")} icon={<CheckCircle2 className="w-3.5 h-3.5" />} busy={busy === selectedSource.id} onClick={() => decideGovernance(selectedSource, "accept")} />
                      <ActionBtn tone="zinc" label={t("keepMySelection")} icon={<ShieldCheck className="w-3.5 h-3.5" />} busy={busy === selectedSource.id} onClick={() => decideGovernance(selectedSource, "keep", window.prompt(t("keepSelectionPrompt")) || "")} />
                    </div>
                  )}
                  {unresolved && !isApprover && canEditSource(selectedSource) && (
                    /* Source editor (non-admin): adopt AI, or escalate so an admin can decide. */
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <ActionBtn tone="emerald" label={t("acceptAiSuggestion")} icon={<CheckCircle2 className="w-3.5 h-3.5" />} busy={busy === selectedSource.id} onClick={() => decideGovernance(selectedSource, "accept")} />
                      <ActionBtn tone="amber" label={t("sendToReview")} icon={<Clock className="w-3.5 h-3.5" />} busy={busy === selectedSource.id} onClick={() => decideGovernance(selectedSource, "review")} />
                    </div>
                  )}
                  {unresolved && !isApprover && !canEditSource(selectedSource) && (
                    <p className="text-[10px] text-[var(--foreground-muted)] italic">{t("adminMustResolve")}</p>
                  )}
                </div>
              );
            })()}

            {/* Scrollable body — content dominates, like a clean text file */}
            <div className="flex-1 overflow-y-auto px-5 py-3">
              {!canEditSource(selectedSource) && (
                <div className="mb-2 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--surface-hover)]/40 border border-[var(--border)] text-[10px] text-[var(--foreground-muted)]">
                  <Eye className="w-3 h-3 shrink-0" /> {t("viewOnlyNotice")}
                </div>
              )}
              <ContentEditor source={selectedSource} readOnly={!canEditSource(selectedSource)} onSave={(content) => patchSourceTop(selectedSource, { content })} />

              {/* History */}
              <div className="mt-6 pt-4 border-t border-[var(--border)]">
                {getOwnerHistory(selectedSource).length > 0 && (
                  <div className="mb-4">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] flex items-center gap-1 mb-1.5">
                      <ArrowLeftRight className="w-3 h-3" /> {t("previousOwners")}
                    </span>
                    <ol className="space-y-1.5">
                      {getOwnerHistory(selectedSource).slice(0, 2).map((o, i) => (
                        <li key={i} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="min-w-0 truncate text-[var(--foreground)]">
                            {o.username || o.email}
                            {o.username && o.email ? <span className="text-[var(--foreground-muted)]"> · {o.email}</span> : null}
                          </span>
                          <span className="shrink-0 text-[10px] text-[var(--foreground-muted)]">
                            {t("transferredOn", { date: o.until ? new Date(o.until).toLocaleDateString() : "—" })}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] flex items-center gap-1 mb-1.5">
                  <History className="w-3 h-3" /> {t("evidenceHistory")}
                </span>
                <EvidenceHistory source={selectedSource} reviews={reviews} />
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Toast */}
      {toast && <AgentToast key={toast.id} toast={toast} onClose={closeToast} duration={4000} />}

      {/* Modals */}
      {collectionModal.open && <CollectionModal edit={collectionModal.edit} busy={busy === "collection"} onClose={() => setCollectionModal({ open: false })} onSave={saveCollection} />}
      {createSourceOpen && <CreateSourceModal busy={busy === "source"} onClose={() => setCreateSourceOpen(false)} onCreate={createDraftSource} />}
      {transferModal.open && transferModal.source && (
        <TransferModal
          source={transferModal.source}
          members={members}
          currentOwnerEmail={getOwnerEmail(transferModal.source)}
          busy={busy === transferModal.source.id}
          onClose={() => setTransferModal({ open: false })}
          onSubmit={(email, username) => requestTransfer(transferModal.source as KBSource, email, username)}
        />
      )}
      <ConfirmActionModal
        open={!!confirm?.open}
        variant={confirm?.variant || "danger"}
        title={confirm?.title || ""}
        message={confirm?.message || ""}
        confirmLabel={confirm?.confirmLabel}
        requireReason={confirm?.requireReason}
        reasonPlaceholder={t("reasonPlaceholder")}
        loading={!!busy}
        onConfirm={(reason) => confirm?.onConfirm(reason)}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Inline file-style editors
// ─────────────────────────────────────────────────────────────
function InlineText({
  label,
  value,
  onSave,
  big,
  placeholder,
  icon,
  readOnly,
  hideLabel,
}: {
  label: string;
  value: string;
  onSave: (v: string) => Promise<void>;
  big?: boolean;
  placeholder?: string;
  icon?: React.ReactNode;
  readOnly?: boolean;
  hideLabel?: boolean;
}) {
  const t = useTranslations("agentKnowledge");
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setVal(value);
  }, [value, editing]);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(val.trim());
      setEditing(false);
    } catch {
      /* keep editing on failure */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      {!hideLabel && (
        <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] flex items-center gap-1">
          {icon}
          {label}
        </span>
      )}
      {editing && !readOnly ? (
        <div className="flex items-center gap-1.5 mt-1">
          <input
            autoFocus
            value={val}
            onChange={(e) => setVal(e.target.value)}
            placeholder={placeholder}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setEditing(false);
            }}
            className={`flex-1 bg-[var(--background)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-[var(--foreground)] focus:border-[var(--border-hover)] focus:outline-none ${big ? "text-base font-bold" : "text-sm"}`}
          />
          <button onClick={save} disabled={saving} className="w-7 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center disabled:opacity-50">
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          </button>
          <button onClick={() => setEditing(false)} className="w-7 h-7 rounded-lg border border-[var(--border)] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] flex items-center justify-center">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="group flex items-center gap-2 mt-0.5">
          <span className={`min-w-0 truncate ${big ? "text-base font-bold text-[var(--foreground)]" : "text-sm text-[var(--foreground)]"} ${!value ? "italic text-[var(--foreground-muted)]" : ""}`}>
            {value || placeholder || "—"}
          </span>
          {!readOnly && (
            <button onClick={() => setEditing(true)} title={t("editLabel", { label })} className="opacity-0 group-hover:opacity-100 text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition">
              <Pencil className="w-3 h-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Compact inline metadata field — "LABEL value" on one line, click to edit.
// Supports free text or a select (when `options` is provided).
function MetaInline({ label, value, options, placeholder, onSave, readOnly }: { label: string; value: string; options?: string[]; placeholder?: string; onSave: (v: string) => Promise<void>; readOnly?: boolean }) {
  const t = useTranslations("agentKnowledge");
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setVal(value);
  }, [value, editing]);

  const commit = async (next: string) => {
    setSaving(true);
    try {
      await onSave(next.trim());
      setEditing(false);
    } catch {
      /* keep editing */
    } finally {
      setSaving(false);
    }
  };

  const display = options ? (value || "").replace(/_/g, " ") : value;

  return (
    <span className="group inline-flex items-center gap-1.5 min-w-0">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] shrink-0">{label}</span>
      {editing && !readOnly ? (
        options ? (
          <select
            autoFocus
            defaultValue={value}
            disabled={saving}
            onChange={(e) => commit(e.target.value)}
            onBlur={() => setEditing(false)}
            className="bg-[var(--background)] border border-[var(--border)] rounded px-1.5 py-0.5 text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--border-hover)]"
          >
            {options.map((o) => (
              <option key={o} value={o}>{o.replace(/_/g, " ")}</option>
            ))}
          </select>
        ) : (
          <span className="inline-flex items-center gap-1">
            <input
              autoFocus
              value={val}
              onChange={(e) => setVal(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") commit(val); if (e.key === "Escape") setEditing(false); }}
              placeholder={placeholder}
              className="bg-[var(--background)] border border-[var(--border)] rounded px-1.5 py-0.5 text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--border-hover)] w-36"
            />
            <button onClick={() => commit(val)} disabled={saving} className="text-emerald-400 hover:text-emerald-300">{saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}</button>
            <button onClick={() => setEditing(false)} className="text-[var(--foreground-muted)] hover:text-[var(--foreground)]"><X className="w-3 h-3" /></button>
          </span>
        )
      ) : (
        <>
          <span className={`text-xs truncate max-w-[180px] ${value ? "text-[var(--foreground)] font-medium" : "italic text-[var(--foreground-muted)]"}`} title={display}>{display || placeholder || "—"}</span>
          {!readOnly && (
            <button onClick={() => setEditing(true)} title={t("editLabel", { label })} className="opacity-0 group-hover:opacity-100 text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition shrink-0">
              <Pencil className="w-2.5 h-2.5" />
            </button>
          )}
        </>
      )}
    </span>
  );
}

// Tiny inline "+tag" input for the metadata strip.
function TagAdd({ onAdd }: { onAdd: (t: string) => void }) {
  const t = useTranslations("agentKnowledge");
  const [v, setV] = useState("");
  const commit = () => {
    const tag = v.trim();
    if (tag) onAdd(tag);
    setV("");
  };
  return (
    <input
      value={v}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      onBlur={commit}
      placeholder={t("addTagPlaceholder")}
      className="bg-[var(--background)] border border-[var(--border)] rounded-md px-1.5 py-0.5 text-[10px] text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:border-[var(--border-hover)] focus:outline-none w-16"
    />
  );
}

function ContentEditor({ source, onSave, readOnly }: { source: KBSource; onSave: (content: string) => Promise<void>; readOnly?: boolean }) {
  const t = useTranslations("agentKnowledge");
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(source.content || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setVal(source.content || "");
  }, [source.content, source.id, editing]);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(val);
      setEditing(false);
    } catch {
      /* keep editing */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)] flex items-center gap-1">
          <FileText className="w-3 h-3" /> {t("content")}
        </span>
        {readOnly ? null : !editing ? (
          <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-400 hover:text-violet-300">
            <Pencil className="w-3 h-3" /> {t("edit")}
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button onClick={() => setEditing(false)} className="text-[11px] font-semibold text-[var(--foreground-muted)] hover:text-[var(--foreground)]">{t("cancel")}</button>
            <button onClick={save} disabled={saving} className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 disabled:opacity-50">
              {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} {t("save")}
            </button>
          </div>
        )}
      </div>
      {editing ? (
        <textarea
          autoFocus
          value={val}
          onChange={(e) => setVal(e.target.value)}
          rows={10}
          placeholder={t("contentPlaceholder")}
          className="w-full bg-[var(--background)] border border-[var(--border)] rounded-xl px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:border-[var(--border-hover)] focus:outline-none resize-y"
        />
      ) : (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 text-sm text-[var(--foreground)] leading-relaxed whitespace-pre-wrap min-h-[360px]">
          {source.content?.trim() ? source.content : <span className="text-[var(--foreground-muted)] italic">{t("noContentYet")}</span>}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Small UI primitives
// ─────────────────────────────────────────────────────────────
function SummaryCard({ label, value, icon, tone }: { label: string; value: number; icon: React.ReactNode; tone: string }) {
  const tones: Record<string, string> = {
    indigo: "text-indigo-400 bg-indigo-500/10",
    sky: "text-sky-400 bg-sky-500/10",
    emerald: "text-emerald-400 bg-emerald-500/10",
    zinc: "text-foreground-muted bg-zinc-500/10",
    amber: "text-amber-400 bg-amber-500/10",
    rose: "text-rose-400 bg-rose-500/10",
  };
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center mb-2 ${tones[tone]}`}>{icon}</div>
      <p className="text-2xl font-bold text-[var(--foreground)]">{value}</p>
      <p className="text-[11px] text-[var(--foreground-muted)]">{label}</p>
    </div>
  );
}

function IconBtn({ children, title, onClick, danger }: { children: React.ReactNode; title: string; onClick: (e: React.MouseEvent) => void; danger?: boolean }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`w-7 h-7 rounded-lg flex items-center justify-center border border-[var(--border)] bg-[var(--surface)] transition hover:bg-[var(--surface-hover)] ${danger ? "text-[var(--foreground-muted)] hover:text-rose-400 hover:border-rose-500/30" : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"}`}
    >
      {children}
    </button>
  );
}

function ActionBtn({ tone, label, icon, onClick, busy, disabled, variant = "solid" }: { tone: "emerald" | "amber" | "rose" | "zinc"; label: string; icon: React.ReactNode; onClick: () => void; busy?: boolean; disabled?: boolean; variant?: "solid" | "outline" }) {
  const solid = { emerald: "bg-emerald-600 hover:bg-emerald-500 text-white", amber: "bg-amber-600 hover:bg-amber-500 text-white", rose: "bg-rose-600 hover:bg-rose-500 text-white", zinc: "bg-zinc-600 hover:bg-zinc-500 text-white" };
  // Outline: secondary actions next to a status (e.g. Block on an approved source).
  const outline = { emerald: "border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10", amber: "border border-amber-500/40 text-amber-400 hover:bg-amber-500/10", rose: "border border-rose-500/40 text-rose-400 hover:bg-rose-500/10", zinc: "border border-zinc-500/40 text-zinc-300 hover:bg-zinc-500/10" };
  const tones = variant === "outline" ? outline : solid;
  return (
    <button onClick={onClick} disabled={busy || disabled} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed ${tones[tone]}`}>
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : icon}
      {label}
    </button>
  );
}

function ToggleActiveRetired({ source, busy, disabled, onActivate, onRetire }: { source: KBSource; busy?: boolean; disabled?: boolean; onActivate: (e: React.MouseEvent) => void; onRetire: (e: React.MouseEvent) => void }) {
  // Retired → green "Activate" (bring it back, live again).
  // Not retired → neutral "Retire" (counts toward the Retired total once retired).
  const t = useTranslations("agentKnowledge");
  const retired = isRetired(source);
  return (
    <button
      title={retired ? t("retiredClickToActivate") : t("activeClickToRetire")}
      role="switch"
      aria-checked={!retired}
      disabled={busy || disabled}
      onClick={retired ? onActivate : onRetire}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] font-semibold border transition disabled:opacity-40 disabled:cursor-not-allowed ${retired ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-surface text-foreground-muted border-border"}`}
    >
      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : retired ? <CheckCircle2 className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
      {retired ? t("activate") : t("retire")}
    </button>
  );
}

function EvidenceHistory({ source, reviews }: { source: KBSource; reviews: KBReview[] }) {
  // Real review events + derived lifecycle events.
  // TODO(backend): a dedicated evidence-events endpoint would give richer history.
  const t = useTranslations("agentKnowledge");
  const events: { label: string; detail: string; at?: string; tone: string; dot: string }[] = [];
  if (source.created_at) events.push({ label: t("eventCreated"), detail: t("byAuthor", { author: getAuthor(source) || "—" }), at: source.created_at, tone: "text-sky-400", dot: "bg-sky-400" });
  for (const r of reviews) {
    const approved = r.decision === "APPROVED";
    const rejected = r.decision === "REJECTED";
    events.push({
      label: approved ? t("statusApproved") : rejected ? t("eventRejected") : r.review_type || t("eventReviewed"),
      detail: r.comments || r.review_type || "",
      at: r.completed_at || r.created_at,
      tone: approved ? "text-emerald-400" : rejected ? "text-rose-400" : "text-amber-400",
      dot: approved ? "bg-emerald-400" : rejected ? "bg-rose-400" : "bg-amber-400",
    });
  }
  if (source.updated_at && source.updated_at !== source.created_at) events.push({ label: t("eventStatus", { status: String(source.status) }), detail: t("eventLastUpdated"), at: source.updated_at, tone: "text-violet-400", dot: "bg-violet-400" });

  if (events.length === 0) return <p className="text-[11px] text-[var(--foreground-muted)] italic">{t("noEvidenceEvents")}</p>;

  return (
    <ol className="space-y-2">
      {events
        .sort((a, b) => (b.at || "").localeCompare(a.at || ""))
        .map((e, i) => (
          <li key={i} className="flex gap-2 text-[11px]">
            <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${e.dot}`} />
            <div className="min-w-0">
              <span className={`font-semibold ${e.tone}`}>{e.label}</span>
              {e.detail && <span className="text-[var(--foreground-muted)]"> — {e.detail}</span>}
              {e.at && <span className="block text-[10px] text-[var(--foreground-muted)]">{new Date(e.at).toLocaleString()}</span>}
            </div>
          </li>
        ))}
    </ol>
  );
}

function EmptyState({ icon, title, hint, action, onAction }: { icon: React.ReactNode; title: string; hint: string; action?: string; onAction?: () => void }) {
  return (
    <div className="text-center py-10 px-4">
      <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--surface-hover)] flex items-center justify-center text-[var(--foreground-muted)] mb-3">{icon}</div>
      <p className="text-sm font-medium text-[var(--foreground)]">{title}</p>
      <p className="text-[11px] text-[var(--foreground-muted)] mt-1">{hint}</p>
      {action && onAction && (
        <button onClick={onAction} className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300">
          <Plus className="w-3.5 h-3.5" /> {action}
        </button>
      )}
    </div>
  );
}

function Skeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-16 rounded-xl bg-[var(--surface-hover)] animate-pulse" />
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Modals
// ─────────────────────────────────────────────────────────────
function ModalShell({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-[var(--card)] border border-[var(--border)] rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)]">
          <h3 className="text-base font-bold text-[var(--foreground)]">{title}</h3>
          <button onClick={onClose} className="text-[var(--foreground-muted)] hover:text-[var(--foreground)]">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">{children}</div>
        <div className="flex gap-3 px-6 py-4 border-t border-[var(--border)]">{footer}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--foreground-muted)]">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

const inputCls =
  "w-full bg-[var(--background)] border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:border-[var(--border-hover)] focus:outline-none";

// Ask for the new owner's email + username (both required). The request is then
// routed to the admin / workspace-owner queue for allow/block.
function TransferModal({ source, members, currentOwnerEmail, busy, onClose, onSubmit }: { source: KBSource; members: OrgMember[]; currentOwnerEmail: string; busy?: boolean; onClose: () => void; onSubmit: (email: string, username: string) => void }) {
  const t = useTranslations("agentKnowledge");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");

  const emailFormatOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const ready = emailFormatOk && username.trim().length > 0;
  const match = ready ? matchMember(members, email, username) : null;
  const isSelf = !!email.trim() && email.trim().toLowerCase() === (currentOwnerEmail || "").toLowerCase();
  const valid = !!match?.ok && !isSelf;

  // Privacy-safe feedback: never reveal whether an email exists or who it
  // belongs to. Only a requester who already knows BOTH the exact email and
  // username gets a positive match; every failure returns the same generic text.
  let hint: { text: string; ok: boolean } | null = null;
  if (email.trim() && !emailFormatOk) hint = { text: t("invalidEmail"), ok: false };
  else if (isSelf) hint = { text: t("alreadyOwner"), ok: false };
  else if (match && !match.ok) hint = { text: t("noMemberMatch"), ok: false };
  else if (match?.ok) hint = { text: t("verifiedMember"), ok: true };

  return (
    <ModalShell
      title={t("transferOwnershipTitle", { title: source.title })}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)]">{t("cancel")}</button>
          <button onClick={() => onSubmit(email.trim(), username.trim())} disabled={!valid || busy} className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold disabled:opacity-40 flex items-center justify-center gap-2">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {t("requestTransfer")}
          </button>
        </>
      }
    >
      <Field label={t("newOwnerEmail")}>
        <input autoFocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("newOwnerEmailPlaceholder")} className={inputCls} />
      </Field>
      <Field label={t("newOwnerUsername")}>
        <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder={t("newOwnerUsernamePlaceholder")} className={inputCls} />
      </Field>

      {hint && (
        <p className={`flex items-center gap-1.5 text-[11px] ${hint.ok ? "text-emerald-400" : "text-rose-400"}`}>
          {hint.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
          {hint.text}
        </p>
      )}

      <p className="text-[11px] text-[var(--foreground-muted)]">
        {t.rich("transferExplainer", { hl: (c) => <span className="font-semibold text-indigo-400">{c}</span> })}
      </p>
    </ModalShell>
  );
}

function CollectionModal({ edit, busy, onClose, onSave }: { edit?: KBCollection; busy?: boolean; onClose: () => void; onSave: (name: string, description: string) => void }) {
  const t = useTranslations("agentKnowledge");
  const [name, setName] = useState(edit?.name || "");
  const [description, setDescription] = useState(edit?.description || "");
  return (
    <ModalShell
      title={edit ? t("editCollection") : t("createCollection")}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)]">{t("cancel")}</button>
          <button onClick={() => onSave(name.trim(), description.trim())} disabled={!name.trim() || busy} className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold disabled:opacity-40 flex items-center justify-center gap-2">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {edit ? t("save") : t("create")}
          </button>
        </>
      }
    >
      <Field label={t("name")}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("collectionNamePlaceholder")} className={inputCls} />
      </Field>
      <Field label={t("description")}>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder={t("collectionDescriptionPlaceholder")} className={`${inputCls} resize-none`} />
      </Field>
    </ModalShell>
  );
}

// Create captures ONLY a name + type. The source is created as a DRAFT and
// opens like a file — author, keywords, citation, content, and match action
// are all edited inline in the source header afterwards.
function CreateSourceModal({ busy, onClose, onCreate }: { busy?: boolean; onClose: () => void; onCreate: (title: string, sourceType: string, file?: File | null, fileText?: string | null, governanceCategory?: string) => void }) {
  const t = useTranslations("agentKnowledge");
  const [title, setTitle] = useState("");
  const [sourceType, setSourceType] = useState("MANUAL_ARTICLE");
  const [governanceCategory, setGovernanceCategory] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileText, setFileText] = useState<string | null>(null);

  const ACCEPT = ".json,.pdf,.txt,.doc,.docx,application/json,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  // Read the file the moment it's picked: JSON/TXT → text into state (so it
  // can't be lost later); PDF/Word → keep the File for the backend to extract.
  const pickFile = async (f: File | null) => {
    setFileText(null);
    setFile(f);
    if (!f) return;
    const name = f.name.toLowerCase();
    const isText = name.endsWith(".json") || name.endsWith(".txt") || f.type === "application/json" || f.type === "text/plain";
    if (isText) {
      try {
        setFileText(await f.text());
      } catch {
        setFileText(null);
      }
    }
  };

  const clearFile = () => {
    setFile(null);
    setFileText(null);
  };

  return (
    <ModalShell
      title={t("createSource")}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)]">{t("cancel")}</button>
          <button onClick={() => onCreate(title.trim(), sourceType, file, fileText, governanceCategory)} disabled={!title.trim() || busy} className="flex-1 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold disabled:opacity-40 flex items-center justify-center gap-2">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {t("createDraft")}
          </button>
        </>
      }
    >
      <Field label={t("sourceName")}>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("sourceNamePlaceholder")} className={inputCls} onKeyDown={(e) => { if (e.key === "Enter" && title.trim()) onCreate(title.trim(), sourceType, file, fileText, governanceCategory); }} />
      </Field>

      <Field label={t("governanceCategory")}>
        <select value={governanceCategory} onChange={(e) => setGovernanceCategory(e.target.value)} className={inputCls}>
          <option value="">{t("noneOption")}</option>
          {GOVERNANCE_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>{t(`govCategory.${c.id}`)}</option>
          ))}
        </select>
      </Field>
      <Field label={t("uploadFileLabel")}>
        <input
          type="file"
          accept={ACCEPT}
          onChange={(e) => pickFile(e.target.files?.[0] || null)}
          className="w-full text-xs text-[var(--foreground-muted)] file:mr-3 file:rounded-lg file:border-0 file:bg-sky-600 file:px-3 file:py-1.5 file:text-white file:text-xs file:font-semibold file:cursor-pointer hover:file:bg-sky-500"
        />
        {file && (
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
            <Upload className="w-3 h-3" /> {file.name}
            {fileText != null && <span className="text-[var(--foreground-muted)]">{t("charsLoaded", { count: String(fileText.length) })}</span>}
            <button onClick={clearFile} className="text-[var(--foreground-muted)] hover:text-rose-400">
              <X className="w-3 h-3" />
            </button>
          </p>
        )}
        <p className="text-[10px] text-[var(--foreground-muted)] mt-1">{t("uploadHint")}</p>
      </Field>
      <p className="text-[11px] text-[var(--foreground-muted)]">
        {t.rich("createSourceExplainer", { hl: (c) => <span className="font-semibold text-amber-400">{c}</span> })}
      </p>
    </ModalShell>
  );
}
