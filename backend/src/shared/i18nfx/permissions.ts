/**
 * Permission keys for the i18n / translation / FX capabilities (spec §15),
 * mapped onto the platform's existing workspace roles.
 *
 * Tenant scope is always taken from the authenticated session
 * (req.user.workspace_id) — never from request bodies or headers.
 */
import type { AuthRequest } from '../authMiddleware';
import { ApiError } from './errors';

export type I18nFxPermission =
  | 'global.preference.write'
  | 'translation.request'
  | 'translation.variant.create'
  | 'translation.variant.view'
  | 'translation.glossary.view'
  | 'translation.agent.invoke'
  | 'fx.agent.invoke'
  | 'fx.convert'
  | 'fx.report.view'
  | 'fx.policy.view';

const ALL_MEMBERS = '*';

// Roles that create or manage content (can persist a translated draft variant).
const CONTENT_CREATORS = ['WORKSPACE_OWNER', 'ADMIN', 'MANAGER', 'CAMPAIGN_MANAGER', 'CREATOR', 'PUBLISHER', 'BRAND_REVIEWER'];
// Roles that read the Review Queue (mirrors reviewQueueReadGuard in server.ts).
const REVIEWERS = ['REVIEWER', 'VALIDATOR', 'APPROVER', 'COMPLIANCE_REVIEWER'];
// Roles that operate agents (mirrors agentOpsGuard in server.ts; SUPERADMIN via isSuperadmin).
const AGENT_OPERATORS = ['WORKSPACE_OWNER', 'ADMIN', 'AGENT_OPERATOR'];
// Roles that may see financial/reporting views (mirrors existing analytics access).
const REPORT_VIEWERS = ['WORKSPACE_OWNER', 'ADMIN', 'MANAGER', 'CAMPAIGN_MANAGER', 'ANALYST', 'BILLING_ADMIN', 'AUDITOR'];
// ZV-COM-BILL-001 §22: Billing Admin is the canonical financial role.
const FINANCE_VIEWERS = ['WORKSPACE_OWNER', 'ADMIN', 'BILLING_ADMIN', 'AUDITOR'];

const MATRIX: Record<I18nFxPermission, string[] | typeof ALL_MEMBERS> = {
  'global.preference.write':   ALL_MEMBERS,   // self only — enforced by route shape (/me)
  'translation.request':       ALL_MEMBERS,   // personal reading; source access is checked per object
  'translation.variant.create': CONTENT_CREATORS,
  // Saved drafts hold workspace content: creators and reviewers only (spec §15), not every member.
  'translation.variant.view':  [...CONTENT_CREATORS, ...REVIEWERS],
  'translation.glossary.view': ALL_MEMBERS,
  // Running an agent's tool is an agent operation. The tool also needs
  // translation.variant.create, so in effect: WORKSPACE_OWNER, ADMIN, SUPERADMIN.
  'translation.agent.invoke':  AGENT_OPERATORS,
  // An agent's currency tool is an agent operation (indicative results only).
  'fx.agent.invoke':           AGENT_OPERATORS,
  'fx.convert':                ALL_MEMBERS,   // indicative calculator — spec §15 recommends all active users
  'fx.report.view':            REPORT_VIEWERS,
  'fx.policy.view':            FINANCE_VIEWERS,
};

export interface Principal {
  userId: string;
  workspaceId: string;
  orgId: string | null;
  role: string;
  isSuperadmin: boolean;
}

/** Resolve the caller. Throws 401 without a user, 403 without a workspace. */
export function principalOf(req: AuthRequest): Principal {
  const u = req.user;
  if (!u?.id) throw new ApiError('UNAUTHENTICATED', 'Authentication required');
  if (!u.workspace_id) throw new ApiError('FORBIDDEN', 'No active workspace for this account');
  if (u.api_key_id) {
    // API keys carry no role; these capabilities are interactive-user only for now.
    throw new ApiError('FORBIDDEN', 'This endpoint is not available to API keys');
  }
  return {
    userId: u.id,
    workspaceId: u.workspace_id,
    orgId: u.org_id ?? null,
    role: String(u.role ?? '').toUpperCase(),
    isSuperadmin: !!u.is_superadmin,
  };
}

export function hasPermission(p: Principal, perm: I18nFxPermission): boolean {
  if (p.isSuperadmin) return true;
  const allowed = MATRIX[perm];
  if (allowed === ALL_MEMBERS) return p.role !== '' ;
  return allowed.includes(p.role);
}

export function requirePermission(p: Principal, perm: I18nFxPermission): void {
  if (!hasPermission(p, perm)) {
    throw new ApiError('FORBIDDEN', `Missing permission ${perm}`);
  }
}
