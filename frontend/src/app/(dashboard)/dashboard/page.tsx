"use client";

import {
  Layers, CheckCircle2, AlertCircle, Zap, DollarSign, BarChart3,
  ClipboardList, ShieldAlert, FileSearch, Shield, BookOpen, Fingerprint,
  Users, ChevronRight, Bot, MonitorPlay, GitBranch, MessageSquareCode,
  Cpu, Database, Webhook, Link2, HeartPulse, Lock, Eye,
} from "lucide-react";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";
import { useRoleContext } from "@/lib/context/RoleContext";
import { currencyExponent, formatMoney, subtractDecimal } from "@/lib/i18nfx/money";
import { fetchCampaignMoney } from "@/lib/i18nfx/campaignMoney";
import { useLocaleFormat } from "@/lib/i18nfx/displayPrefs";
import CurrencyBudgetRows, { type CurrencyMoney } from "@/components/finance/CurrencyBudgetRows";
import Money from "@/components/i18n/Money";
import DisplayCurrencyNote from "@/components/i18n/DisplayCurrencyNote";

// Mirror backend guard role sets exactly
const CAMPAIGN_ROLES = new Set([
  'ADMIN','WORKSPACE_OWNER','CAMPAIGN_MANAGER','MANAGER','CREATOR','PUBLISHER',
  'ANALYST','VIEWER',
]);
const REVIEW_ROLES = new Set([
  'ADMIN','WORKSPACE_OWNER','REVIEWER','VALIDATOR','APPROVER',
  'BRAND_REVIEWER','COMPLIANCE_REVIEWER',
]);
const AUDIT_ROLES = new Set([
  'ADMIN','WORKSPACE_OWNER','GOVERNANCE_ADMIN','KNOWLEDGE_MANAGER',
  'VALIDATOR','COMPLIANCE_REVIEWER','AUDITOR',
]);
const SAFETY_ROLES = new Set([
  'ADMIN','WORKSPACE_OWNER','BRAND_REVIEWER','COMPLIANCE_REVIEWER','SECURITY_ADMIN',
]);

// ── Shared components ──────────────────────────────────────────────────────

function StatCard({ label, value, sub, Icon, iconBg, iconColor }: {
  label: string; value: string | number; sub: string | null;
  Icon: React.ElementType; iconBg: string; iconColor: string;
}) {
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 shadow-sm hover:shadow-md hover:border-[var(--card-border)] transition-all duration-300 group">
      <div className="flex justify-between items-start mb-4">
        <div className={`p-2 ${iconBg} rounded-lg group-hover:scale-110 transition-transform duration-300`}>
          <Icon className={`w-5 h-5 ${iconColor}`} />
        </div>
        {sub && (
          <span className="text-xs text-[var(--foreground-muted)] bg-[var(--surface)] px-2 py-1 rounded-full">
            {sub}
          </span>
        )}
      </div>
      <h3 className="text-[var(--foreground-muted)] text-sm font-medium mb-1">{label}</h3>
      <p className="text-3xl font-bold text-[var(--foreground)] tabular-nums">{value}</p>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 animate-pulse">
      <div className="flex justify-between mb-4">
        <div className="w-9 h-9 bg-[var(--border)] rounded-lg" />
        <div className="w-20 h-5 bg-[var(--border)] rounded-full" />
      </div>
      <div className="w-24 h-3 bg-[var(--border)] rounded mb-3" />
      <div className="w-16 h-8 bg-[var(--border)] rounded" />
    </div>
  );
}

function QuickLinkCard({ href, label, description, Icon }: {
  href: string; label: string; description: string; Icon: React.ElementType;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-4 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-5 shadow-sm hover:shadow-md hover:border-[var(--card-border)] transition-all duration-300 group"
    >
      <div className="p-3 bg-info-bg rounded-xl group-hover:scale-110 transition-transform duration-300 shrink-0">
        <Icon className="w-5 h-5 text-info-text" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-[var(--foreground)] truncate">{label}</p>
        <p className="text-xs text-[var(--foreground-muted)] mt-0.5 truncate">{description}</p>
      </div>
      <ChevronRight className="w-4 h-4 text-[var(--foreground-muted)] shrink-0 group-hover:translate-x-0.5 transition-transform" />
    </Link>
  );
}

// ── Campaign section ───────────────────────────────────────────────────────

interface CampaignStats {
  total: number; draft: number; in_review: number; approval_pending: number;
  active: number; paused: number; completed: number; risk_flags: number;
  budget_allocated: number; spend_recorded: number; needs_action: number;
  /** Per-currency totals (decimal strings). Absent on older backends. */
  money?: CurrencyMoney;
}

function CampaignSection() {
  const t = useTranslations("dashboard");
  const lf = useLocaleFormat();
  const [campaigns, setCampaigns] = useState<CampaignStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/api/v1/campaigns/stats')
      .then(async res => {
        if (!res.success) return;
        // Older APIs send no per-currency `money` block: build it from the campaign list
        // (only with the i18n/FX UI flag on) so amounts show and convert in their real currency.
        const money = res.data && !res.data.money ? await fetchCampaignMoney() : null;
        setCampaigns(money ? { ...res.data, money } : res.data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const statusBars = campaigns ? [
    { label: t('statusDraft'),           count: campaigns.draft,            color: 'bg-slate-500' },
    { label: t('inReview'),              count: campaigns.in_review,        color: 'bg-info-text' },
    { label: t('statusApprovalPending'), count: campaigns.approval_pending, color: 'bg-warning-text' },
    { label: t('statusActive'),          count: campaigns.active,           color: 'bg-success-text' },
    { label: t('statusPaused'),          count: campaigns.paused,           color: 'bg-warning-text' },
    { label: t('completed'),             count: campaigns.completed,        color: 'bg-info-text' },
  ] : [];
  const maxCount = Math.max(...statusBars.map(b => b.count), 1);
  const spendPct = campaigns && campaigns.budget_allocated > 0
    ? Math.min((campaigns.spend_recorded / campaigns.budget_allocated) * 100, 100) : 0;
  // Single-currency workspaces: show that currency instead of a hard-coded "$".
  const single = campaigns?.money && !campaigns.money.mixed_currency ? campaigns.money.by_currency[0] : undefined;
  const fmtSingle = (v: number | string) =>
    single ? formatMoney(String(v), single.currency, currencyExponent(single.currency)) : `$${lf.number(v)}`;

  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)] mb-2">{t('socialPerformanceTitle')}</h1>
        <p className="text-[var(--foreground-muted)] text-sm">{t('socialPerformanceSubtitle')}</p>
        <DisplayCurrencyNote className="mt-2" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : campaigns ? (
          <>
            <StatCard label={t('totalCampaigns')}  value={campaigns.total}            sub={t('activeCount', { count: campaigns.active })}                                          Icon={Layers}       iconBg="bg-info-bg"    iconColor="text-info-text"    />
            <StatCard label={t('completed')}       value={campaigns.completed}        sub={null}                                                                                   Icon={CheckCircle2} iconBg="bg-success-bg" iconColor="text-success-text" />
            <StatCard label={t('pendingApproval')} value={campaigns.approval_pending} sub={campaigns.needs_action > 0 ? t('needActionCount', { count: campaigns.needs_action }) : null} Icon={AlertCircle}  iconBg="bg-warning-bg" iconColor="text-warning-text" />
            <StatCard label={t('riskFlags')}       value={campaigns.risk_flags}       sub={null}                                                                                   Icon={Zap}          iconBg="bg-error-bg"   iconColor="text-error-text"   />
          </>
        ) : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-8 shadow-sm">
          <div className="flex items-center gap-2 mb-6">
            <BarChart3 className="w-5 h-5 text-info-text" />
            <div>
              <h2 className="text-lg font-bold text-[var(--foreground)]">{t('statusDistributionTitle')}</h2>
              <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('statusDistributionSubtitle')}</p>
            </div>
          </div>
          {loading ? (
            <div className="space-y-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="animate-pulse">
                  <div className="flex justify-between mb-1.5">
                    <div className="w-32 h-3 bg-[var(--border)] rounded" />
                    <div className="w-6 h-3 bg-[var(--border)] rounded" />
                  </div>
                  <div className="h-2 bg-[var(--border)] rounded-full" />
                </div>
              ))}
            </div>
          ) : campaigns ? (
            <div className="space-y-5">
              {statusBars.map(bar => (
                <div key={bar.label}>
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-sm font-medium text-[var(--foreground-muted)]">{bar.label}</span>
                    <span className="text-sm font-bold text-[var(--foreground)] tabular-nums">{bar.count}</span>
                  </div>
                  <div className="h-2 bg-[var(--surface)] rounded-full overflow-hidden">
                    <div
                      className={`h-full ${bar.color} rounded-full transition-all duration-700`}
                      style={{ width: `${Math.max((bar.count / maxCount) * 100, bar.count > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--foreground-muted)] italic text-center py-8">{t('noData')}</p>
          )}
        </div>

        <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-8 shadow-sm flex flex-col gap-6">
          <div className="flex items-center gap-2">
            <DollarSign className="w-5 h-5 text-success-text" />
            <div>
              <h2 className="text-lg font-bold text-[var(--foreground)]">{t('budgetTrackerTitle')}</h2>
              <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('budgetTrackerSubtitle')}</p>
            </div>
          </div>
          {loading ? (
            <div className="space-y-4 animate-pulse">
              <div className="w-full h-8 bg-[var(--border)] rounded" />
              <div className="w-full h-2 bg-[var(--border)] rounded-full" />
            </div>
          ) : campaigns ? (
            <>
              {campaigns.money?.mixed_currency ? (
                <CurrencyBudgetRows rows={campaigns.money.by_currency} />
              ) : (<>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-xs text-[var(--foreground-muted)]">{t('spendRecorded')}</span>
                  <span className="text-xs font-bold text-[var(--foreground)]">{single ? <Money value={single.sums.spend_recorded} currency={single.currency} fallback={fmtSingle(single.sums.spend_recorded)} /> : fmtSingle(campaigns.spend_recorded)}</span>
                </div>
                <div className="flex justify-between mb-3">
                  <span className="text-xs text-[var(--foreground-muted)]">{t('budgetAllocated')}</span>
                  <span className="text-xs font-bold text-[var(--foreground)]">{single ? <Money value={single.sums.budget_allocated} currency={single.currency} fallback={fmtSingle(single.sums.budget_allocated)} /> : fmtSingle(campaigns.budget_allocated)}</span>
                </div>
                <div className="h-3 bg-[var(--surface)] rounded-full overflow-hidden">
                  <div className="h-full bg-success-text rounded-full transition-all duration-1000" style={{ width: `${spendPct}%` }} />
                </div>
                <div className="flex justify-between mt-1.5">
                  <span className="text-xs text-[var(--foreground-muted)]">{t('utilization')}</span>
                  <span className="text-xs font-bold text-success-text">{spendPct.toFixed(1)}%</span>
                </div>
              </div>
              <div className="border-t border-[var(--border)] pt-4">
                <p className="text-xl font-bold text-[var(--foreground)] tabular-nums mb-1">
                  {single
                    ? <Money value={subtractDecimal(single.sums.budget_allocated, single.sums.spend_recorded)} currency={single.currency} fallback={fmtSingle(subtractDecimal(single.sums.budget_allocated, single.sums.spend_recorded))} />
                    : fmtSingle(campaigns.budget_allocated - campaigns.spend_recorded)}
                </p>
                <p className="text-xs text-[var(--foreground-muted)]">{t('remainingBudgetAllCampaigns')}</p>
              </div>
              </>)}
              <div className="space-y-3 pt-1">
                {[
                  { label: t('riskFlags'),   value: campaigns.risk_flags,   color: 'text-error-text' },
                  { label: t('needsAction'), value: campaigns.needs_action, color: 'text-warning-text' },
                  { label: t('inReview'),    value: campaigns.in_review,    color: 'text-info-text' },
                ].map(item => (
                  <div key={item.label} className="flex justify-between items-center">
                    <span className="text-xs text-[var(--foreground-muted)]">{item.label}</span>
                    <span className={`text-xs font-bold ${item.color} tabular-nums`}>{item.value}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--foreground-muted)] italic">{t('budgetDataUnavailable')}</p>
          )}
        </div>
      </div>
    </>
  );
}

// ── Review Queue section ───────────────────────────────────────────────────

interface ReviewStats {
  pending_review: number; assigned_to_me: number; high_critical_risk: number;
  awaiting_revision: number; escalated: number; approved: number;
  rejected: number; released: number; critical_overdue: number;
}

function ReviewSection() {
  const t = useTranslations("dashboard");
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/api/v1/review-queue/stats')
      .then(res => { if (res.success) setStats(res.data); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const total = stats ? stats.approved + stats.rejected + stats.released + stats.pending_review + stats.awaiting_revision : 1;
  const statusBars = stats ? [
    { label: t('pendingReview'),    count: stats.pending_review,    color: 'bg-warning-text' },
    { label: t('awaitingRevision'), count: stats.awaiting_revision, color: 'bg-info-text' },
    { label: t('escalated'),        count: stats.escalated,         color: 'bg-error-text' },
    { label: t('approved'),         count: stats.approved,          color: 'bg-success-text' },
    { label: t('rejected'),         count: stats.rejected,          color: 'bg-slate-500' },
  ] : [];
  const maxCount = Math.max(...statusBars.map(b => b.count), 1);

  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)] mb-2">{t('reviewDashboardTitle')}</h1>
        <p className="text-[var(--foreground-muted)] text-sm">{t('reviewDashboardSubtitle')}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : stats ? (
          <>
            <StatCard label={t('pendingReview')}    value={stats.pending_review}    sub={stats.critical_overdue > 0 ? t('criticalOverdueCount', { count: stats.critical_overdue }) : null} Icon={ClipboardList}  iconBg="bg-warning-bg" iconColor="text-warning-text" />
            <StatCard label={t('assignedToMe')}     value={stats.assigned_to_me}    sub={null}                                                                              Icon={Users}          iconBg="bg-info-bg"    iconColor="text-info-text"    />
            <StatCard label={t('highCritical')}     value={stats.high_critical_risk} sub={null}                                                                             Icon={Zap}            iconBg="bg-error-bg"   iconColor="text-error-text"   />
            <StatCard label={t('awaitingRevision')} value={stats.awaiting_revision} sub={null}                                                                              Icon={AlertCircle}    iconBg="bg-warning-bg" iconColor="text-warning-text" />
          </>
        ) : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-8 shadow-sm">
          <div className="flex items-center gap-2 mb-6">
            <BarChart3 className="w-5 h-5 text-info-text" />
            <div>
              <h2 className="text-lg font-bold text-[var(--foreground)]">{t('queueStatusTitle')}</h2>
              <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('queueStatusSubtitle')}</p>
            </div>
          </div>
          {loading ? (
            <div className="space-y-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="animate-pulse">
                  <div className="flex justify-between mb-1.5">
                    <div className="w-32 h-3 bg-[var(--border)] rounded" />
                    <div className="w-6 h-3 bg-[var(--border)] rounded" />
                  </div>
                  <div className="h-2 bg-[var(--border)] rounded-full" />
                </div>
              ))}
            </div>
          ) : stats ? (
            <div className="space-y-5">
              {statusBars.map(bar => (
                <div key={bar.label}>
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-sm font-medium text-[var(--foreground-muted)]">{bar.label}</span>
                    <span className="text-sm font-bold text-[var(--foreground)] tabular-nums">{bar.count}</span>
                  </div>
                  <div className="h-2 bg-[var(--surface)] rounded-full overflow-hidden">
                    <div
                      className={`h-full ${bar.color} rounded-full transition-all duration-700`}
                      style={{ width: `${Math.max((bar.count / maxCount) * 100, bar.count > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--foreground-muted)] italic text-center py-8">{t('noData')}</p>
          )}
        </div>

        <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-8 shadow-sm flex flex-col gap-4">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle2 className="w-5 h-5 text-success-text" />
            <div>
              <h2 className="text-lg font-bold text-[var(--foreground)]">{t('outcomesTitle')}</h2>
              <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('outcomesSubtitle')}</p>
            </div>
          </div>
          {loading ? (
            <div className="space-y-3 animate-pulse">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-6 bg-[var(--border)] rounded" />)}
            </div>
          ) : stats ? (
            <div className="space-y-4 pt-1">
              {[
                { label: t('approved'),  value: stats.approved,  color: 'text-success-text' },
                { label: t('rejected'),  value: stats.rejected,  color: 'text-error-text' },
                { label: t('released'),  value: stats.released,  color: 'text-info-text' },
                { label: t('escalated'), value: stats.escalated, color: 'text-warning-text' },
              ].map(item => (
                <div key={item.label} className="flex justify-between items-center">
                  <span className="text-sm text-[var(--foreground-muted)]">{item.label}</span>
                  <span className={`text-sm font-bold tabular-nums ${item.color}`}>{item.value}</span>
                </div>
              ))}
              <div className="border-t border-[var(--border)] pt-3 mt-2">
                <div className="flex justify-between items-center">
                  <span className="text-sm text-[var(--foreground-muted)]">{t('totalItems')}</span>
                  <span className="text-sm font-bold text-[var(--foreground)] tabular-nums">{total}</span>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--foreground-muted)] italic">{t('noOutcomeData')}</p>
          )}
        </div>
      </div>
    </>
  );
}

// ── Audit Trail section ────────────────────────────────────────────────────

interface AuditStats {
  total_events: number; events_today: number; critical_events: number;
  high_risk_events: number; ai_events: number; preserved_events: number;
  legal_hold_events: number; failed_events: number; chain_status: string;
  last_event_at: string | null;
}

function AuditSection() {
  const t = useTranslations("dashboard");
  const lf = useLocaleFormat();
  const [stats, setStats] = useState<AuditStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/api/v1/evidence/audit-trail/events/stats')
      .then(res => { if (res.success) setStats(res.data); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const chainOk = stats?.chain_status === 'intact';

  if (!loading && !stats) return null;

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)] mb-2">{t('auditOverviewTitle')}</h1>
        <p className="text-[var(--foreground-muted)] text-sm">{t('auditOverviewSubtitle')}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : stats ? (
          <>
            <StatCard label={t('totalEvents')}   value={lf.number(stats.total_events)}  sub={t('eventsTodayCount', { count: stats.events_today })}                            Icon={FileSearch}   iconBg="bg-info-bg"    iconColor="text-info-text"    />
            <StatCard label={t('critical')}      value={stats.critical_events}                sub={stats.high_risk_events > 0 ? t('highRiskCount', { count: stats.high_risk_events }) : null} Icon={Zap}          iconBg="bg-error-bg"   iconColor="text-error-text"   />
            <StatCard label={t('aiEvents')}      value={lf.number(stats.ai_events)}     sub={null}                                                     Icon={Bot}          iconBg="bg-warning-bg" iconColor="text-warning-text" />
            <StatCard label={t('preserved')}     value={lf.number(stats.preserved_events)} sub={stats.legal_hold_events > 0 ? t('legalHoldCount', { count: stats.legal_hold_events }) : null} Icon={Shield} iconBg="bg-success-bg" iconColor="text-success-text" />
          </>
        ) : null}
      </div>

      {stats && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-8 shadow-sm">
            <div className="flex items-center gap-2 mb-6">
              <BarChart3 className="w-5 h-5 text-info-text" />
              <div>
                <h2 className="text-lg font-bold text-[var(--foreground)]">{t('eventBreakdownTitle')}</h2>
                <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('eventBreakdownSubtitle')}</p>
              </div>
            </div>
            <div className="space-y-5">
              {[
                { label: t('highRisk'),  count: stats.high_risk_events,  color: 'bg-error-text' },
                { label: t('aiEvents'),  count: stats.ai_events,         color: 'bg-warning-text' },
                { label: t('preserved'), count: stats.preserved_events,  color: 'bg-success-text' },
                { label: t('failed'),    count: stats.failed_events,     color: 'bg-slate-500' },
                { label: t('legalHold'), count: stats.legal_hold_events, color: 'bg-info-text' },
              ].map(bar => {
                const maxBar = Math.max(stats.high_risk_events, stats.ai_events, stats.preserved_events, stats.failed_events, stats.legal_hold_events, 1);
                return (
                  <div key={bar.label}>
                    <div className="flex justify-between items-center mb-1.5">
                      <span className="text-sm font-medium text-[var(--foreground-muted)]">{bar.label}</span>
                      <span className="text-sm font-bold text-[var(--foreground)] tabular-nums">{bar.count}</span>
                    </div>
                    <div className="h-2 bg-[var(--surface)] rounded-full overflow-hidden">
                      <div
                        className={`h-full ${bar.color} rounded-full transition-all duration-700`}
                        style={{ width: `${Math.max((bar.count / maxBar) * 100, bar.count > 0 ? 3 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-8 shadow-sm flex flex-col gap-4">
            <div className="flex items-center gap-2 mb-2">
              <Shield className={`w-5 h-5 ${chainOk ? 'text-success-text' : 'text-error-text'}`} />
              <div>
                <h2 className="text-lg font-bold text-[var(--foreground)]">{t('chainIntegrityTitle')}</h2>
                <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('chainIntegritySubtitle')}</p>
              </div>
            </div>
            <div className={`rounded-xl px-4 py-3 ${chainOk ? 'bg-success-bg' : 'bg-error-bg'}`}>
              <p className={`text-sm font-bold ${chainOk ? 'text-success-text' : 'text-error-text'}`}>
                {chainOk ? t('chainIntact') : t('chainBroken')}
              </p>
              <p className="text-xs text-[var(--foreground-muted)] mt-0.5 capitalize">{stats.chain_status}</p>
            </div>
            <div className="space-y-3 pt-2">
              {[
                { label: t('totalEvents'),  value: lf.number(stats.total_events),  color: 'text-[var(--foreground)]' },
                { label: t('todaysEvents'), value: stats.events_today,                  color: 'text-info-text' },
                { label: t('critical'),     value: stats.critical_events,               color: 'text-error-text' },
                { label: t('failed'),       value: stats.failed_events,                 color: 'text-warning-text' },
              ].map(item => (
                <div key={item.label} className="flex justify-between items-center">
                  <span className="text-sm text-[var(--foreground-muted)]">{item.label}</span>
                  <span className={`text-sm font-bold tabular-nums ${item.color}`}>{item.value}</span>
                </div>
              ))}
            </div>
            {stats.last_event_at && (
              <div className="border-t border-[var(--border)] pt-3 mt-1">
                <p className="text-xs text-[var(--foreground-muted)]">{t('lastEvent')}</p>
                <p className="text-xs font-medium text-[var(--foreground)] mt-0.5">
                  {lf.dateTime(stats.last_event_at)}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Security quick links section ───────────────────────────────────────────

function SecuritySection() {
  const t = useTranslations("dashboard");
  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)] mb-2">{t('securityOverviewTitle')}</h1>
        <p className="text-[var(--foreground-muted)] text-sm">{t('securityOverviewSubtitle')}</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <QuickLinkCard href="/governance/safety"        label={t('linkSafetyOverview')}   description={t('linkSafetyOverviewDesc')}   Icon={ShieldAlert}  />
        <QuickLinkCard href="/evidence/forensic-hub"   label={t('linkForensicHub')}      description={t('linkForensicHubDesc')}      Icon={Fingerprint}  />
        <QuickLinkCard href="/evidence/identity-ledger" label={t('linkIdentityLedger')}   description={t('linkIdentityLedgerDesc')}   Icon={Lock}         />
        <QuickLinkCard href="/team"                    label={t('linkUsersAccess')}      description={t('linkUsersAccessDesc')}      Icon={Users}        />
        <QuickLinkCard href="/admin/security"          label={t('linkSecuritySettings')} description={t('linkSecuritySettingsDesc')} Icon={Shield}       />
      </div>
    </>
  );
}

// ── Welcome / quick links for roles with no primary data section ───────────

// labelKey / descriptionKey are message keys in the "dashboard" namespace.
const ROLE_LINKS: Record<string, { href: string; labelKey: string; descriptionKey: string; Icon: React.ElementType }[]> = {
  KNOWLEDGE_MANAGER: [
    { href: '/agents/studio',    labelKey: 'linkAgentStudio',   descriptionKey: 'linkAgentStudioViewDesc',   Icon: Bot     },
    { href: '/agents/knowledge', labelKey: 'linkKnowledgeBase', descriptionKey: 'linkKnowledgeBaseDesc',     Icon: BookOpen },
    { href: '/evidence/audit-trail', labelKey: 'linkAuditTrail', descriptionKey: 'linkAuditTrailDesc',       Icon: FileSearch },
  ],
  MANAGER: [],
  DEVELOPER: [
    { href: '/accounts',          labelKey: 'linkPlatformAccounts',   descriptionKey: 'linkPlatformAccountsDesc',   Icon: Link2       },
    { href: '/integrations/api',  labelKey: 'linkApiWebhooks',        descriptionKey: 'linkApiWebhooksDesc',        Icon: Webhook     },
    { href: '/integrations/data', labelKey: 'linkDataConnectors',     descriptionKey: 'linkDataConnectorsDesc',     Icon: Database    },
    { href: '/integrations/health',labelKey: 'linkIntegrationHealth', descriptionKey: 'linkIntegrationHealthDesc',  Icon: HeartPulse  },
    { href: '/resources',         labelKey: 'linkResourceMonitoring', descriptionKey: 'linkResourceMonitoringDesc', Icon: Cpu         },
  ],
  AGENT_ARCHITECT: [
    { href: '/agents/studio',     labelKey: 'linkAgentStudio',      descriptionKey: 'linkAgentStudioBuildDesc',   Icon: Bot         },
    { href: '/agents/workflows',  labelKey: 'linkWorkflows',        descriptionKey: 'linkWorkflowsDesc',          Icon: GitBranch   },
    { href: '/agents/prompts',    labelKey: 'linkPromptGovernance', descriptionKey: 'linkPromptGovernanceDesc',   Icon: MessageSquareCode },
    { href: '/agents/autonomy',   labelKey: 'linkAutonomySettings', descriptionKey: 'linkAutonomySettingsDesc',   Icon: Shield      },
  ],
  AGENT_OPERATOR: [
    { href: '/agents/operations', labelKey: 'linkAgentOperations',  descriptionKey: 'linkAgentOperationsDesc',    Icon: MonitorPlay },
  ],
  PRIVACY_ADMIN: [
    { href: '/admin/privacy',     labelKey: 'linkPrivacyData',      descriptionKey: 'linkPrivacyDataDesc',        Icon: Eye         },
  ],
};

function WelcomeSection({ role }: { role: string }) {
  const t = useTranslations("dashboard");
  const links = ROLE_LINKS[role] ?? [];
  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--foreground)] mb-2">{t('welcomeTitle')}</h1>
        <p className="text-[var(--foreground-muted)] text-sm">{t('welcomeSubtitle')}</p>
      </div>
      {links.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {links.map(l => <QuickLinkCard key={l.href} href={l.href} label={t(l.labelKey)} description={t(l.descriptionKey)} Icon={l.Icon} />)}
        </div>
      ) : (
        <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-12 text-center">
          <Shield className="w-10 h-10 text-[var(--foreground-muted)] mx-auto mb-4" />
          <p className="text-sm text-[var(--foreground-muted)]">
            {t('limitedAccess')}
          </p>
        </div>
      )}
    </>
  );
}

// ── Root dashboard page ────────────────────────────────────────────────────

export default function DashboardPage() {
  const { role, isSuperAdmin, isLoading } = useRoleContext();

  if (isLoading) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="mb-8 animate-pulse">
          <div className="w-64 h-8 bg-[var(--border)] rounded mb-3" />
          <div className="w-96 h-4 bg-[var(--border)] rounded" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)}
        </div>
      </div>
    );
  }

  const upper = (role ?? '').toUpperCase();
  const hasCampaigns = isSuperAdmin || CAMPAIGN_ROLES.has(upper);
  const hasReview    = !hasCampaigns && REVIEW_ROLES.has(upper);
  const hasAudit     = !hasCampaigns && AUDIT_ROLES.has(upper);
  const hasSafety    = !hasCampaigns && !hasReview && !hasAudit && SAFETY_ROLES.has(upper);

  return (
    <div className="max-w-6xl mx-auto">
      {hasCampaigns && <CampaignSection />}

      {!hasCampaigns && (
        <div className="space-y-12">
          {hasReview  && <ReviewSection />}
          {hasAudit   && <AuditSection />}
          {hasSafety  && <SecuritySection />}
          {!hasReview && !hasAudit && !hasSafety && <WelcomeSection role={upper} />}
        </div>
      )}
    </div>
  );
}
