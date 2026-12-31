"use client";

import { useState, useEffect, useRef } from "react";
import {
  Shield,
  Search,
  Info,
  CheckCircle2,
  Cpu,
  Scale,
  CheckSquare,
  Lock,
  AlertTriangle,
  Building2,
  Plus,
  Trash2,
  X,
  Archive,
  RotateCcw,
} from "lucide-react";
import { ROLE_ARCHITECTURE, CONTROL_LAYERS } from "@/lib/roles";
import { api } from "@/lib/api";
import { useTranslations } from "next-intl";
import { useRoleLabels, useControlLayerLabels } from "@/lib/i18nfx/labels";

// ─── Types ────────────────────────────────────────────────────────────────────

// ─── Colour presets for the unit picker ──────────────────────────────────────

const COLOR_PRESETS = [
  "#6366f1", "#8b5cf6", "#ec4899", "#f43f5e",
  "#f97316", "#eab308", "#22c55e", "#14b8a6",
  "#3b82f6", "#06b6d4", "#64748b", "#a16207",
];

// ─── Roles Tab ────────────────────────────────────────────────────────────────

function RolesTab() {
  const t = useTranslations("accessRoles");
  const roleLabel = useRoleLabels();
  const layerLabel = useControlLayerLabels();
  const [search, setSearch] = useState("");
  const [activeLayer, setActiveLayer] = useState<string | null>(null);

  const filteredRoles = ROLE_ARCHITECTURE.filter((role) => {
    const matchesSearch =
      role.name.toLowerCase().includes(search.toLowerCase()) ||
      role.description.toLowerCase().includes(search.toLowerCase()) ||
      // Also match the text shown in the current language (English matching is unchanged).
      roleLabel.name(role).toLocaleLowerCase().includes(search.toLocaleLowerCase()) ||
      roleLabel.description(role).toLocaleLowerCase().includes(search.toLocaleLowerCase());
    const matchesLayer = activeLayer ? role.layer === activeLayer : true;
    return matchesSearch && matchesLayer;
  });

  return (
    <div>
      {/* Control Layer Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-10">
        {Object.entries(CONTROL_LAYERS).map(([key, layer]) => (
          <button
            key={key}
            onClick={() => setActiveLayer(activeLayer === key ? null : key)}
            className={`text-left p-5 rounded-2xl border transition-all relative overflow-hidden ${
              activeLayer === key
                ? "bg-[var(--surface-hover)] border-info-border/50 shadow-lg shadow-info-text/10"
                : "bg-[var(--card)] border-[var(--border)] hover:border-info-border/30"
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg mb-4 flex items-center justify-center ${
                key === "BUILD"
                  ? "bg-success-text/10 text-success-text"
                  : key === "GOVERNANCE"
                  ? "bg-warning-text/10 text-warning-text"
                  : "bg-info-text/10 text-info-text"
              }`}
            >
              {key === "BUILD" ? (
                <Cpu className="w-4 h-4" />
              ) : key === "GOVERNANCE" ? (
                <Scale className="w-4 h-4" />
              ) : (
                <CheckSquare className="w-4 h-4" />
              )}
            </div>
            <h3 className="text-[var(--foreground)] font-bold text-sm mb-1">
              {layerLabel.name(key, layer)}
            </h3>
            <p className="text-[var(--foreground-muted)] text-xs leading-relaxed">
              {layerLabel.description(key, layer)}
            </p>
            {activeLayer === key && (
              <div className="absolute top-4 right-4">
                <div className="w-2 h-2 rounded-full bg-info-text animate-pulse" />
              </div>
            )}
          </button>
        ))}
      </div>

      {/* Search + count */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-muted)]" />
          <input
            type="text"
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-[var(--card)] border border-[var(--border)] rounded-xl pl-10 pr-4 py-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-info-border/50 transition-all"
          />
        </div>
        <div className="flex items-center gap-2 text-[var(--foreground-muted)] text-xs font-medium">
          <Info className="w-3.5 h-3.5" />
          {t("showingRoles", { shown: filteredRoles.length, total: ROLE_ARCHITECTURE.length })}
        </div>
      </div>

      {/* Role grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredRoles.map((role) => (
          <div
            key={role.id}
            className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-5 flex flex-col hover:border-info-border/30 transition-all group"
          >
            <div className="flex items-start justify-between mb-3">
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <h3 className="text-[var(--foreground)] font-bold text-sm">
                    {roleLabel.name(role)}
                  </h3>
                  {role.id === "WORKSPACE_OWNER" && (
                    <Lock className="w-3 h-3 text-warning-text" />
                  )}
                </div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--foreground-muted)] px-2 py-0.5 rounded bg-[var(--surface-hover)] border border-[var(--border)]">
                  {roleLabel.category(role)}
                </span>
              </div>
              <div
                className={`px-2 py-1 rounded text-[10px] font-black uppercase ${
                  role.layer === "Build"
                    ? "bg-success-text/10 text-success-text"
                    : role.layer === "Governance"
                    ? "bg-warning-text/10 text-warning-text"
                    : "bg-info-text/10 text-info-text"
                }`}
              >
                {roleLabel.layer(role)}
              </div>
            </div>

            <p className="text-[var(--foreground-muted)] text-xs leading-relaxed mb-5 flex-1">
              {roleLabel.description(role)}
            </p>

            <div className="space-y-1.5 mt-auto">
              <span className="text-[10px] font-bold text-[var(--foreground-muted)] uppercase tracking-widest">
                {t("keyResponsibilities")}
              </span>
              <div className="grid grid-cols-1 gap-1">
                {role.responsibilities.map((_resp, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 text-[var(--foreground-muted)] text-[11px]"
                  >
                    <CheckCircle2 className="w-3 h-3 text-[var(--foreground-muted)] group-hover:text-info-text transition-colors shrink-0" />
                    {roleLabel.responsibility(role, idx)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Separation of duties notice */}
      <div className="mt-14 p-7 rounded-2xl bg-info-text/5 border border-info-border/10 flex flex-col md:flex-row items-center gap-6">
        <div className="w-14 h-14 rounded-2xl bg-info-text/10 flex items-center justify-center shrink-0">
          <AlertTriangle className="w-7 h-7 text-info-text" />
        </div>
        <div className="flex-1">
          <h3 className="text-[var(--foreground)] font-bold mb-1">
            {t("sodTitle")}
          </h3>
          <p className="text-[var(--foreground-muted)] text-sm leading-relaxed">
            {t.rich("sodBody", {
              hl: (chunks) => (
                <span className="text-[var(--foreground)] font-medium">
                  {chunks}
                </span>
              ),
            })}
          </p>
        </div>
      </div>
    </div>
  );
}

// ─── Units Tab ────────────────────────────────────────────────────────────────

const UNIT_TYPES = [
  { value: "department", label: "Department", labelKey: "typeDepartment" },
  { value: "region", label: "Region", labelKey: "typeRegion" },
  { value: "team", label: "Team", labelKey: "typeTeam" },
  { value: "division", label: "Division", labelKey: "typeDivision" },
  { value: "project", label: "Project", labelKey: "typeProject" },
];

interface WorkspaceMember {
  id: string; workspace_member_id?: string;
  full_name: string; email: string; role: string;
}

function UnitsTab() {
  const t = useTranslations("accessRoles");
  const [units, setUnits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(COLOR_PRESETS[0]);
  const [unitType, setUnitType] = useState("department");
  const [ownerId, setOwnerId] = useState("");

  const fetchUnits = async () => {
    setLoading(true);
    try {
      const res = await api.get("/api/v1/units");
      if (res.success !== false) setUnits(Array.isArray(res?.data) ? res.data : []);
      else setError(res.error || t("loadUnitsFailed"));
    } catch {
      setError(t("loadUnitsFailed"));
    } finally {
      setLoading(false);
    }
  };

  const fetchedRef = useRef(false);
  useEffect(() => {
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    fetchUnits();
    api.get("/api/v1/team/members").then((r) => {
      if (r.success !== false) setMembers(r.data || []);
    }).catch(() => {});
  }, []);

  const handleCreate = async () => {
    if (!name.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.post("/api/v1/units", {
        name: name.trim(),
        description: description.trim() || null,
        color,
        unit_type: unitType,
        owner_id: ownerId || null,
      });
      if (res.success !== false) {
        fetchUnits();
        setName("");
        setDescription("");
        setColor(COLOR_PRESETS[0]);
        setUnitType("department");
        setOwnerId("");
        setShowForm(false);
      } else {
        setError(res.error || t("createFailed"));
      }
    } catch {
      setError(t("createFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAction = async (action: "archive" | "restore" | "delete", id: string) => {
    setDeletingId(id);
    try {
      let res;
      if (action === "delete") {
        res = await api.delete(`/api/v1/units/${id}`);
      } else {
        res = await api.post(`/api/v1/units/${id}/${action}`, {});
      }
      if (res.success !== false) {
        fetchUnits();
      } else {
        setError(res.error || t("actionFailed", { action }));
      }
    } catch {
      setError(t("actionFailed", { action }));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      {/* Header row */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-[var(--foreground)] font-bold">{t("businessUnits")}</h2>
          <p className="text-[var(--foreground-muted)] text-sm mt-0.5">
            {t("unitsSubtitle")}
          </p>
        </div>
        {!showForm && (
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 px-4 py-2 bg-info-text hover:bg-info-text text-foreground text-sm font-semibold rounded-xl transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t("newUnit")}
          </button>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-center justify-between">
          {error}
          <button onClick={() => setError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Create form */}
      {showForm && (
        <div className="mb-6 p-5 bg-[var(--card)] border border-[var(--border)] rounded-2xl space-y-4">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[var(--foreground)] font-semibold text-sm">
              {t("createTitle")}
            </span>
            <button
              onClick={() => setShowForm(false)}
              className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--foreground-muted)] mb-1.5 uppercase tracking-wide">{t("nameLabel")}</label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                className="w-full bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl px-3 py-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-info-border/50 transition-all" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--foreground-muted)] mb-1.5 uppercase tracking-wide">{t("descriptionLabel")}</label>
              <input type="text" value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder={t("descriptionPlaceholder")}
                className="w-full bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl px-3 py-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-info-border/50 transition-all" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--foreground-muted)] mb-1.5 uppercase tracking-wide">{t("unitTypeLabel")}</label>
              <select value={unitType} onChange={(e) => setUnitType(e.target.value)}
                className="w-full bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl px-3 py-2.5 text-sm text-[var(--foreground)] focus:outline-none focus:border-info-border/50 transition-all">
                {UNIT_TYPES.map((ut) => <option key={ut.value} value={ut.value}>{t(ut.labelKey)}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--foreground-muted)] mb-1.5 uppercase tracking-wide">{t("ownerLabel")}</label>
              <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}
                className="w-full bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl px-3 py-2.5 text-sm text-[var(--foreground)] focus:outline-none focus:border-info-border/50 transition-all">
                <option value="">{t("noOwner")}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.workspace_member_id || m.id}>{m.full_name} ({m.email})</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--foreground-muted)] mb-2 uppercase tracking-wide">{t("colourLabel")}</label>
            <div className="flex items-center gap-2 flex-wrap">
              {COLOR_PRESETS.map((c) => (
                <button key={c} onClick={() => setColor(c)} title={c}
                  className={`w-7 h-7 rounded-lg transition-all ${color === c ? "ring-2 ring-offset-2 ring-offset-[var(--card)] ring-white scale-110" : "hover:scale-110"}`}
                  style={{ background: c }} />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button onClick={handleCreate} disabled={submitting || !name.trim()}
              className="px-5 py-2 bg-info-text hover:bg-info-text disabled:opacity-50 text-foreground text-sm font-semibold rounded-xl transition-colors">
              {submitting ? t("creating") : t("createUnit")}
            </button>
            <button onClick={() => setShowForm(false)}
              className="px-4 py-2 text-[var(--foreground-muted)] hover:text-[var(--foreground)] text-sm transition-colors">{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Units list */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 bg-[var(--card)] border border-[var(--border)] rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : units.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[var(--surface-hover)] flex items-center justify-center mb-4">
            <Building2 className="w-7 h-7 text-[var(--foreground-muted)]" />
          </div>
          <p className="text-[var(--foreground)] font-semibold mb-1">{t("noUnitsYet")}</p>
          <p className="text-[var(--foreground-muted)] text-sm max-w-xs">{t("noUnitsHint")}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {units.map((unit: any) => (
            <div key={unit.id}
              className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-5 group hover:border-info-border/30 transition-all">
              <div className="flex items-start gap-3">
                <div className="w-3 h-3 rounded-full mt-1 shrink-0" style={{ background: unit.color }} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-[var(--foreground)] font-semibold text-sm">{unit.name}</p>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${unit.status === 'ACTIVE' ? 'bg-success-text/10 text-success-text' : 'bg-warning-text/10 text-warning-text'}`}>{unit.status}</span>
                  </div>
                  {unit.description && (
                    <p className="text-[var(--foreground-muted)] text-xs mt-0.5 leading-relaxed">{unit.description}</p>
                  )}
                  <div className="flex items-center gap-3 mt-1.5 text-[10px] text-[var(--foreground-muted)]">
                    <span className="capitalize">{unit.unit_type || 'department'}</span>
                    {unit.owner_name && <span>{unit.owner_name}</span>}
                    <span>{t("membersCount", { count: unit.member_count || 0 })}</span>
                  </div>
                </div>
              </div>
              <div className="mt-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                {unit.status === "ACTIVE" ? (
                  <button onClick={() => handleAction("archive", unit.id)} disabled={deletingId === unit.id}
                    className="p-1.5 rounded-lg text-[var(--foreground-muted)] hover:text-warning-text hover:bg-warning-text/10 transition-all disabled:opacity-50" title={t("archiveUnit")}>
                    <Archive className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button onClick={() => handleAction("restore", unit.id)} disabled={deletingId === unit.id}
                    className="p-1.5 rounded-lg text-[var(--foreground-muted)] hover:text-success-text hover:bg-success-text/10 transition-all disabled:opacity-50" title={t("restoreUnit")}>
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
                <button onClick={() => handleAction("delete", unit.id)} disabled={deletingId === unit.id}
                  className="p-1.5 rounded-lg text-[var(--foreground-muted)] hover:text-red-400 hover:bg-red-500/10 transition-all disabled:opacity-50" title={t("deleteUnit")}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

type Tab = "roles" | "units";

export default function RolesAndUnitsPage() {
  const t = useTranslations("accessRoles");
  const [tab, setTab] = useState<Tab>("roles");

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 pb-24">
      {/* Page header */}
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-info-text/10 flex items-center justify-center">
            <Shield className="w-5 h-5 text-info-text" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--foreground)]">
            {t("title")}
          </h1>
        </div>
        <p className="text-[var(--foreground-muted)] max-w-3xl leading-relaxed text-sm">
          {t.rich("subtitle", {
            hl: (chunks) => (
              <span className="text-[var(--foreground)] font-medium">
                {chunks}
              </span>
            ),
          })}
        </p>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 p-1 bg-[var(--surface-hover)] rounded-xl w-full sm:w-fit mb-8">
        {(["roles", "units"] as Tab[]).map((tb) => (
          <button
            key={tb}
            onClick={() => setTab(tb)}
            className={`flex-1 sm:flex-none px-5 py-2 rounded-lg text-sm font-semibold transition-all capitalize ${
              tab === tb
                ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm"
                : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
            }`}
          >
            {tb === "roles" ? t("roleArchitecture") : t("businessUnits")}
          </button>
        ))}
      </div>

      {tab === "roles" ? <RolesTab /> : <UnitsTab />}
    </div>
  );
}
