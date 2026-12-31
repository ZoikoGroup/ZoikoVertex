"use client";

import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { GitMerge, Loader2, Clock, CheckCircle2, AlertCircle, XCircle, Pause, Copy, Check } from 'lucide-react';
import { isKbAgentOff } from '@/lib/agentSwitch';

function CopyBtn({ text }: { text: string }) {
  const t = useTranslations('agentWorkflows');
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
      className="p-1 hover:bg-surface-hover rounded text--(--text-muted) hover:text-(--text-primary) transition-colors shrink-0"
      title={t('copyId')}
    >
      {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
    </button>
  );
}

interface Orchestration {
  id: string;
  workflowId: string;
  workflowName: string;
  agentAssigned: string;
  status: string;
  timeInStep: string;
  riskScore?: number;
  prompt?: string;
  knowledgeBaseSource?: string;
  validationAgents?: { name: string; result: string }[];
  nextStep?: string;
  currentStep?: string;
  owner?: string;
  confidenceScore?: number;
  blocker?: string;
  sla?: string;
  post_id?: string;
  post?: { id?: string; platform?: string; excerpt?: string };
  startedAt?: string;
  kbCollection?: string;
  reviewerName?: string;
  reviewerRole?: string;
  reviewDecision?: string;
  reviewComment?: string;
  reviewedAt?: string;
}

const STATUS_MAP: Record<string, { cls: string; icon: React.ReactNode }> = {
  'In Progress': {
    cls: 'bg-info-text/10 text-info-text border-info-border/20',
    icon: <Loader2 className="w-3 h-3 animate-spin" />,
  },
  Processing: {
    cls: 'bg-warning-text/10 text-warning-text border-warning-border/20',
    icon: <Loader2 className="w-3 h-3 animate-spin" />,
  },
  Pending: {
    cls: 'bg-error-text/10 text-error-text border-error-border/20',
    icon: <Clock className="w-3 h-3" />,
  },
  // Publish Hub "Schedule for Later": waiting for its publish time.
  Scheduled: {
    cls: 'bg-info-text/10 text-info-text border-info-border/20',
    icon: <Clock className="w-3 h-3" />,
  },
  Waiting: {
    cls: 'bg-orange-500/10 text-orange-400 border-orange-500/20',
    icon: <Clock className="w-3 h-3" />,
  },
  Blocked: {
    cls: 'bg-error-text/10 text-error-text border-error-border/20',
    icon: <XCircle className="w-3 h-3" />,
  },
  Paused: {
    cls: 'bg-warning-text/10 text-warning-text border-warning-border/20',
    icon: <Pause className="w-3 h-3" />,
  },
  Completed: {
    cls: 'bg-success-text/10 text-success-text border-success-border/20',
    icon: <CheckCircle2 className="w-3 h-3" />,
  },
  Failed: {
    cls: 'bg-red-600/10 text-red-500 border-red-600/20',
    icon: <AlertCircle className="w-3 h-3" />,
  },
};

// Values are message keys in the "agentWorkflows" namespace ('—' is rendered as-is).
const NEXT_STEP_MAP: Record<string, string> = {
  'In Progress': 'nextStepMonitor',
  Processing: 'nextStepMonitor',
  Pending: 'nextStepQueueForReview',
  Scheduled: 'nextStepScheduled',
  Waiting: 'nextStepAwaitingApproval',
  Blocked: 'nextStepResolveBlock',
  Paused: 'nextStepResume',
  Completed: '—',
  Failed: 'nextStepReviewRetry',
};

// Display-label keys for the (English) status values used as logic keys above.
const STATUS_LABEL_KEYS: Record<string, string> = {
  'In Progress': 'statusInProgress',
  Processing: 'statusProcessing',
  Pending: 'statusPending',
  Scheduled: 'statusScheduled',
  Waiting: 'statusWaiting',
  Blocked: 'statusBlocked',
  Paused: 'statusPaused',
  Completed: 'statusCompleted',
  Failed: 'statusFailed',
};

const StatusBadge = ({ status }: { status: string }) => {
  const t = useTranslations('agentWorkflows');
  const style = STATUS_MAP[status] ?? { cls: 'bg-gray-500/10 text-gray-400 border-gray-500/20', icon: null };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${style.cls}`}>
      {style.icon}
      {STATUS_LABEL_KEYS[status] ? t(STATUS_LABEL_KEYS[status]) : status}
    </span>
  );
};

const RiskBar = ({ score }: { score: number }) => {
  const color = score >= 80 ? 'bg-error-text' : score >= 60 ? 'bg-orange-500' : score >= 40 ? 'bg-warning-text' : 'bg-success-text';
  return (
    <div className="flex items-center gap-2">
      <div className="w-16 h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${score}%` }} />
      </div>
      <span className="text-[10px] text-[var(--text-muted)]">{score}</span>
    </div>
  );
};

export default function ActiveOrchestrations({
  data,
  onRowClick,
}: {
  data?: Orchestration[];
  onActionComplete?: () => void;
  onRowClick?: (run: Orchestration) => void;
}) {
  const t = useTranslations('agentWorkflows');
  if (!data) {
    return <div className="h-64 animate-pulse bg-[var(--surface)] rounded-2xl" />;
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-5 border-b border-[var(--border)] flex items-center justify-between bg-[var(--surface)]">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-info-text/10 rounded-xl">
            <GitMerge className="w-5 h-5 text-info-text" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">{t('activeWorkflowsTitle')}</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {t('activeWorkflowsSubtitle')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-success-text font-medium">
            <span className="w-2 h-2 bg-success-text rounded-full animate-pulse" />
            {t('live')}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto overflow-y-auto max-h-[380px]">
        <table className="w-full text-sm text-left">
          <thead className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] border-b border-[var(--border)] bg-[var(--surface-hover)]/20 sticky top-0 z-10">
            <tr>
              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colName')}</th>
              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colStatus')}</th>
              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colNextStep')}</th>
              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colRiskScore')}</th>

              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colPrompt')}</th>
              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colKnowledgeBaseSource')}</th>
              <th className="px-5 py-3 font-medium bg-[var(--surface)]">{t('colTime')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {data.length === 0 && (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-sm text-[var(--text-muted)]">
                  {t('noActiveInstances')}
                </td>
              </tr>
            )}
            {data.map((orch) => (
              <tr
                key={orch.id}
                onClick={() => onRowClick?.(orch)}
                className={`cursor-pointer hover:bg-[var(--surface-hover)] transition-colors ${
                  orch.status === 'Blocked' ? 'bg-error-text/5' : ''
                }`}
              >
                <td className="px-5 py-4">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="font-semibold text-sm text-(--text-primary) font-mono whitespace-nowrap">{orch.post?.id || orch.id}</p>
                    <CopyBtn text={orch.post?.id || orch.id} />
                  </div>
                  {orch.post?.platform && (
                    <span className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded-md bg-info-text/10 text-info-text border border-info-border/20 text-[9px] font-bold uppercase tracking-wide">
                      {orch.post.platform}
                    </span>
                  )}
                </td>
                <td className="px-5 py-4">
                  <StatusBadge status={orch.status} />
                </td>
                <td className="px-5 py-4">
                  <span className="text-xs text-[var(--text-secondary)] font-medium">
                    {orch.nextStep || (NEXT_STEP_MAP[orch.status] && NEXT_STEP_MAP[orch.status] !== '—' ? t(NEXT_STEP_MAP[orch.status]) : NEXT_STEP_MAP[orch.status]) || '—'}
                  </span>
                </td>
                <td className="px-5 py-4">
                  {orch.riskScore != null ? (
                    <RiskBar score={orch.riskScore} />
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">—</span>
                  )}
                </td>
                <td className="px-5 py-4">
                  <span className="text-xs text-[var(--text-secondary)] max-w-[140px] block truncate">
                    {orch.prompt || '—'}
                  </span>
                </td>
                <td className="px-5 py-4">
                  <span className="text-xs text-[var(--text-secondary)] max-w-[140px] block truncate">
                    {orch.knowledgeBaseSource
                      || (isKbAgentOff(orch.validationAgents)
                        ? <span className="italic text-warning-text">{t('kbAgentOff')}</span>
                        : '—')}
                  </span>
                </td>
                <td className="px-5 py-4">
                  <span className="flex items-center gap-1.5 text-[var(--text-secondary)] text-xs whitespace-nowrap">
                    <Clock className="w-3 h-3" />
                    {orch.timeInStep}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
