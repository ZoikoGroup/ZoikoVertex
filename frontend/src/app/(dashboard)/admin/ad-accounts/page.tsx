"use client";

import { useState, useEffect, useCallback } from "react";
import {
  CheckCircle2, AlertCircle, RefreshCw, Loader2,
  Shield, X, ChevronDown, ChevronUp, Star,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";

interface AdAccount {
  id: string;
  platform: string;
  account_name: string;
  account_handle?: string;
  ad_account_id?: string;
  ad_account_name?: string;
  agency_ad_account_id?: string;
  agency_page_id?: string;
  is_agency_default: boolean;
  status: string;
}

interface AdAccountsData {
  meta: AdAccount[];
}

const inp = "w-full bg-surface border border-border rounded-xl px-4 py-2.5 text-foreground text-sm placeholder:text-foreground-muted focus:outline-none focus:border-white/30 transition-all";

export default function AdminAdAccountsPage() {
  const t = useTranslations("adminAdAccounts");
  const [data,    setData]    = useState<AdAccountsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState<string | null>(null);
  const [error,   setError]   = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [editingId,       setEditingId]       = useState<string | null>(null);
  const [editAdAccountId, setEditAdAccountId] = useState("");
  const [editPageId,      setEditPageId]      = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get("/api/v1/admin/ad-accounts");
      if (r.success) setData(r.data);
      else setError(r.error || t("errLoad"));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSetDefault = async (account: AdAccount) => {
    setSaving(account.id); setError(null); setSuccess(null);
    try {
      const body: Record<string, string> = {};
      if (editingId === account.id) {
        if (editAdAccountId) body.agency_ad_account_id = editAdAccountId;
        if (editPageId)      body.agency_page_id       = editPageId;
      }
      const r = await api.post(`/api/v1/admin/ad-accounts/${account.id}/set-default`, body);
      if (r.success) {
        setSuccess(r.message || t("defaultUpdated"));
        setEditingId(null);
        await load();
      } else {
        setError(r.error || t("errSetDefault"));
      }
    } finally { setSaving(null); }
  };

  const handleUnsetDefault = async (id: string) => {
    setSaving(id); setError(null);
    try {
      await api.delete(`/api/v1/admin/ad-accounts/${id}/unset-default`);
      await load();
    } finally { setSaving(null); }
  };

  const startEdit = (account: AdAccount) => {
    setEditingId(account.id);
    setEditAdAccountId(account.agency_ad_account_id || account.ad_account_id || "");
    setEditPageId(account.agency_page_id || "");
  };

  const labelCls = "block text-[11px] font-semibold text-foreground-muted uppercase tracking-widest mb-1.5";

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <Loader2 className="w-8 h-8 animate-spin text-foreground-muted" />
    </div>
  );

  const renderAccountCard = (account: AdAccount) => {
    const isDefault    = account.is_agency_default;
    const isEditing    = editingId === account.id;
    const isSavingThis = saving === account.id;

    return (
      <div key={account.id}
        className={`p-5 rounded-2xl border transition-all ${
          isDefault ? "bg-success-text/5 border-success-border/30" : "bg-surface/40 border-border"
        }`}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            {isDefault && <Star className="w-4 h-4 text-success-text fill-emerald-400" />}
            <div>
              <p className="text-sm font-bold text-foreground">{account.account_name}</p>
              <p className="text-[11px] text-foreground-muted">{account.account_handle || account.id}</p>
            </div>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md uppercase ${
              account.platform === "facebook"
                ? "bg-blue-600/10 text-blue-300 border border-blue-600/20"
                : "bg-pink-500/10 text-pink-400 border border-pink-500/20"
            }`}>
              {account.platform}
            </span>
            {isDefault && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-success-text/10 text-success-text border border-success-border/20">
                {t("agencyDefaultBadge")}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isDefault && (
              <button onClick={() => handleUnsetDefault(account.id)} disabled={!!saving}
                className="text-xs text-foreground-muted hover:text-error-text transition-colors px-2 py-1 rounded-lg hover:bg-error-text/10">
                {t("removeDefault")}
              </button>
            )}
            <button onClick={() => isEditing ? setEditingId(null) : startEdit(account)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-surface-hover hover:bg-surface-hover text-foreground-muted rounded-xl transition-all">
              {isEditing ? <><ChevronUp className="w-3 h-3" />{t("cancel")}</> : <><ChevronDown className="w-3 h-3" />{t("configure")}</>}
            </button>
            <button
              onClick={() => handleSetDefault(account)}
              disabled={!!saving || (isDefault && !isEditing)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl transition-all disabled:opacity-40 ${
                isDefault && !isEditing
                  ? "bg-success-text/10 text-success-text cursor-default"
                  : "bg-white hover:bg-zinc-100 text-zinc-900"
              }`}>
              {isSavingThis ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              {isDefault && !isEditing ? t("activeDefault") : t("setAsDefault")}
            </button>
          </div>
        </div>

        {!isEditing && (
          <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-foreground-muted">
            <span>{t("adAccountLabel")} <span className="text-foreground-muted">{account.agency_ad_account_id || account.ad_account_id || t("notSet")}</span></span>
            <span>{t("pageIdLabel")} <span className="text-foreground-muted">{account.agency_page_id || t("notSet")}</span></span>
          </div>
        )}

        {isEditing && (
          <div className="mt-4 pt-4 border-t border-border space-y-3">
            <div>
              <label className={labelCls}>{t("metaAdAccountId")} <span className="normal-case text-foreground-muted font-normal">{t("metaAdAccountIdHint")}</span></label>
              <input value={editAdAccountId} onChange={e => setEditAdAccountId(e.target.value)}
                className={inp} placeholder="act_123456789" />
              <p className="text-[11px] text-foreground-muted mt-1">{t("metaAdAccountIdHelp")}</p>
            </div>
            <div>
              <label className={labelCls}>{t("facebookPageId")} <span className="normal-case text-foreground-muted font-normal">{t("facebookPageIdHint")}</span></label>
              <input value={editPageId} onChange={e => setEditPageId(e.target.value)}
                className={inp} placeholder="123456789012345" />
              <p className="text-[11px] text-foreground-muted mt-1">{t("facebookPageIdHelp")}</p>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-3xl mx-auto px-6 py-8 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="text-sm text-foreground-muted mt-1">
            {t("subtitle")}
          </p>
        </div>
        <button onClick={load} className="p-2.5 bg-surface border border-border rounded-xl text-foreground-muted hover:text-foreground-muted transition-all">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-start gap-3 p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl">
        <Shield className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
        <div className="text-xs text-blue-300 space-y-1">
          <p className="font-semibold">{t("infoTitle")}</p>
          <p className="text-blue-400">{t("infoBody1")}</p>
          <p className="text-blue-400">{t("infoBody2")}</p>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-error-text/10 border border-error-border/20 rounded-xl text-error-text text-xs">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />{error}
          <button onClick={() => setError(null)} className="ml-auto"><X className="w-3 h-3" /></button>
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2 p-3 bg-success-text/10 border border-success-border/20 rounded-xl text-success-text text-xs">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />{success}
          <button onClick={() => setSuccess(null)} className="ml-auto"><X className="w-3 h-3" /></button>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-xs font-bold text-foreground-muted uppercase tracking-widest">Meta (Facebook & Instagram)</h2>
        {data?.meta && data.meta.length > 0 ? (
          data.meta.map(a => renderAccountCard(a))
        ) : (
          <div className="p-8 bg-surface/40 border border-border rounded-2xl text-center">
            <p className="text-foreground-muted text-sm">{t("emptyTitle")}</p>
            <p className="text-foreground-muted text-xs mt-1">{t.rich("emptyHint", { strong: (chunks) => <strong className="text-foreground-muted">{chunks}</strong> })}</p>
          </div>
        )}
      </div>
    </div>
  );
}
