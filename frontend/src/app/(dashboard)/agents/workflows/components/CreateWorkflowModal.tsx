"use client";

import React, { useState } from "react";
import { X, GitBranch, Loader2, AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";

// Per Workflows Document §6.2 (Create Wizard) and §10 (Workflow Template data model).
// Captures the required identity + scope fields needed to spawn a Draft workflow template.

interface CreateWorkflowModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (workflowId: string) => void;
}

const RISK_LEVELS = [
  { value: "low",      labelKey: "riskLow",      descKey: "riskLowDesc" },
  { value: "medium",   labelKey: "riskMedium",   descKey: "riskMediumDesc" },
  { value: "high",     labelKey: "riskHigh",     descKey: "riskHighDesc" },
  { value: "critical", labelKey: "riskCritical", descKey: "riskCriticalDesc" },
];

const WORKFLOW_TYPES = [
  { value: "content_creation",  labelKey: "typeContentCreation" },
  { value: "content_review",    labelKey: "typeContentReview" },
  { value: "approval_flow",     labelKey: "typeApprovalFlow" },
  { value: "publishing",        labelKey: "typePublishing" },
  { value: "moderation",        labelKey: "typeModeration" },
  { value: "reporting",         labelKey: "typeReporting" },
  { value: "campaign_handoff",  labelKey: "typeCampaignHandoff" },
  { value: "custom",            labelKey: "typeCustom" },
];

const PLATFORMS = ["linkedin", "x", "facebook", "instagram", "youtube", "blog", "internal"];

// Non-brand platform chips get a translated label; brand names render as-is.
const PLATFORM_LABEL_KEYS: Record<string, string> = {
  blog: "platformBlog",
  internal: "platformInternal",
};

export default function CreateWorkflowModal({ open, onClose, onCreated }: CreateWorkflowModalProps) {
  const t = useTranslations("agentWorkflows");
  const [name, setName]               = useState("");
  const [description, setDescription] = useState("");
  const [riskLevel, setRiskLevel]     = useState("medium");
  const [type, setType]               = useState("content_creation");
  const [platforms, setPlatforms]     = useState<string[]>([]);
  const [submitting, setSubmitting]   = useState(false);
  const [error, setError]             = useState<string | null>(null);

  if (!open) return null;

  const togglePlatform = (p: string) => {
    setPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const reset = () => {
    setName("");
    setDescription("");
    setRiskLevel("medium");
    setType("content_creation");
    setPlatforms([]);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t("errorNameRequired"));
      return;
    }
    if (trimmedName.length < 3) {
      setError(t("errorNameMinLength"));
      return;
    }

    setSubmitting(true);
    try {
      // FIX: use api.createWorkflow() so workspace_id + owner_id are
      // injected server-side from req.user (set by authMiddleware).
      // Previously called api.post() directly, which hit the same route
      // but caused confusion; more importantly the response-shape check
      // below now correctly handles both success and error branches.
      const res = await api.createWorkflow({
        name: trimmedName,
        description: description.trim() || undefined,
        risk_level: riskLevel,
        type,
        platforms,
        brand_ids: [],
      });

      // FIX: backend returns { success: true, data: { id } }.
      // Previous code checked res?.data?.id but api.post() already
      // unwraps to the raw JSON, so the shape is exactly { success, data }.
      if (res && res.success === true && res.data?.id) {
        reset();
        onCreated(res.data.id);
        onClose();
        return;
      }

      // Surface whatever error message the backend returned.
      // Handles both { error: string } and { error: { message: string } }.
      const backendMsg =
        typeof res?.error === "object"
          ? res?.error?.message
          : res?.error || res?.message;

      setError(backendMsg || t("errorCreateFailedRetry"));
    } catch (err: any) {
      setError(err?.message || t("errorCreateFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="sticky top-0 bg-[var(--surface)] border-b border-[var(--border)] px-6 py-4 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-info-text/10 rounded-xl">
              <GitBranch className="w-5 h-5 text-info-text" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">{t("createWorkflowTitle")}</h2>
              <p className="text-xs text-[var(--text-secondary)]">{t("createWorkflowSubtitle")}</p>
            </div>
          </div>
          <button
            onClick={() => { reset(); onClose(); }}
            className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            aria-label={t("close")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-5">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-error-text/10 border border-error-border/20 text-error-text text-xs">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              {t("workflowNameLabel")} <span className="text-error-text">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("workflowNamePlaceholder")}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-info-border/40"
              required
              minLength={3}
              maxLength={120}
              disabled={submitting}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              {t("descriptionLabel")}
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("descriptionPlaceholder")}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-info-border/40 resize-none"
              rows={3}
              maxLength={500}
              disabled={submitting}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              {t("workflowTypeLabel")}
            </label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-info-border/40"
              disabled={submitting}
            >
              {WORKFLOW_TYPES.map((wt) => (
                <option key={wt.value} value={wt.value}>{t(wt.labelKey)}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              {t("riskTierLabel")} <span className="text-error-text">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {RISK_LEVELS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setRiskLevel(r.value)}
                  disabled={submitting}
                  className={`text-left p-2.5 rounded-xl border transition-colors ${
                    riskLevel === r.value
                      ? "bg-info-text/10 border-info-border/40 text-[var(--text-primary)]"
                      : "bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]"
                  }`}
                >
                  <p className="text-xs font-semibold">{t(r.labelKey)}</p>
                  <p className="text-[10px] text-[var(--text-muted)] mt-0.5">{t(r.descKey)}</p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              {t("platformsLabel")}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => togglePlatform(p)}
                  disabled={submitting}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium capitalize border transition-colors ${
                    platforms.includes(p)
                      ? "bg-info-text/10 border-info-border/40 text-info-text"
                      : "bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-muted)]"
                  }`}
                >
                  {PLATFORM_LABEL_KEYS[p] ? t(PLATFORM_LABEL_KEYS[p]) : p}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border)] flex justify-end gap-2">
            <button
              type="button"
              onClick={() => { reset(); onClose(); }}
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-[var(--surface-hover)] border border-[var(--border)] text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="px-4 py-2 rounded-xl bg-info-text hover:bg-info-text disabled:bg-info-text/50 disabled:cursor-not-allowed text-sm font-semibold text-foreground transition-colors flex items-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {t("createDraft")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}