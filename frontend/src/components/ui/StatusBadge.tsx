import React from 'react';
import { Clock, Archive, ShieldAlert, CheckCircle } from 'lucide-react';
import { useTranslations } from "next-intl";

interface StatusBadgeProps {
  status: string;
  size?: 'sm' | 'md' | 'lg';
}

const AGENT_STATUS_MAP: Record<string, { color: string; label: string }> = {
  // Agent lifecycle states
  INCOMPLETE_SETUP:       { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]',    label: 'Incomplete Setup' },
  READY_FOR_SANDBOX:      { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Ready for Sandbox' },
  PENDING_CERTIFICATION:  { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Pending Cert' },
  APPROVED_SHADOW:        { color: 'bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-text)]', label: 'Shadow Mode' },
  APPROVED_ASSISTED:      { color: 'bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-text)]', label: 'Assisted' },
  APPROVED_LIMITED_AUTONOMY: { color: 'bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-text)]', label: 'Limited Autonomy' },
  ACTIVE:                 { color: 'bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-text)]', label: 'Active' },
  PAUSED:                 { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]',  label: 'Paused' },
  SUSPENDED:              { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]',     label: 'Suspended' },
  DEAUTHORIZED:           { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]',     label: 'Deauthorized' },
  DISABLED:               { color: 'bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]', label: 'Disabled' },
  DRAFT:                  { color: 'bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]', label: 'Draft' },
  BLOCKED:                { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]',     label: 'Blocked' },
  DEPRECATED:             { color: 'bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]', label: 'Deprecated' },
  RETIRED:                { color: 'bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]', label: 'Retired' },
  // Generic workflow states
  PENDING:                { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Pending' },
  PENDING_ADMIN:          { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Pending Admin' },
  PENDING_MANAGER:        { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Pending Manager' },
  APPROVED:               { color: 'bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-text)]', label: 'Approved' },
  REJECTED:               { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]', label: 'Rejected' },
  NEEDS_REVISION:         { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)] font-black', label: 'Needs Revision' },
  RETURNED:               { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)] font-black', label: 'Returned' },
  BLOCK:                  { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]', label: 'Block' },
  WARNING:                { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Warning' },
  CRITICAL:               { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]', label: 'Critical' },
  ESCALATED:              { color: 'bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]', label: 'Escalated' },
  EVIDENCE_INCOMPLETE:    { color: 'bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--accent)]', label: 'Evidence Incomplete' },
  OVERRIDE_ACTIVE:        { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Override Active' },
  EXPIRED:                { color: 'bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]', label: 'Expired' },
  RESTRICTED:             { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'Restricted' },
  IN_REVIEW:              { color: 'bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-text)]', label: 'In Review' },
};

const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'sm' }) => {
  const t = useTranslations("uiKit");
  const upper = status.toUpperCase().replace(/\s+/g, '_');
  const mapped = AGENT_STATUS_MAP[upper];
  const colorClass = mapped?.color || 'bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]';
  const label = mapped ? t(`statusLabels.${upper}`) : status.replace(/_/g, ' ');

  const sizeClass = size === 'lg'
    ? 'px-3 py-1.5 text-xs font-black uppercase tracking-widest'
    : size === 'md'
    ? 'px-2.5 py-1 text-[10px] font-black uppercase tracking-widest'
    : 'px-2 py-0.5 text-[9px] font-black uppercase tracking-widest';

  return (
    <div className={`inline-flex items-center rounded border ${colorClass} ${sizeClass}`}>
      {label}
    </div>
  );
};

export default StatusBadge;
