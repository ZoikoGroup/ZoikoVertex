"use client";

import { usePathname } from 'next/navigation';
import { ChevronRight, Home } from 'lucide-react';
import Link from 'next/link';
import React from 'react';
import { useDraftGuard } from '@/lib/context/DraftGuardContext';
import { useTranslations } from 'next-intl';

// Map paths to readable names (values are i18n message keys in the "shell" namespace)
const routeMap: Record<string, string> = {
  '': 'crumbDashboard',
  // Top-level dashboard routes that previously fell through to the raw (English) path segment.
  // They reuse the already-translated sidebar labels.
  'dashboard': 'crumbDashboard',
  'campaigns': 'navCampaigns',
  'inbox': 'navInboxEngagement',
  'drafts': 'navDrafts',
  'returned': 'navReturnedItems',
  'translations': 'navTranslationDrafts',
  'validation': 'navValidationDesk',
  'review-queue': 'crumbReviewQueue',
  'superadmin': 'crumbGovernanceNode',
  'analytics': 'crumbAnalytics',
  'tickets': 'crumbSupportQueue',
  'operations': 'crumbOperationsFeed',
  'resources': 'crumbResourceMonitoring',
  'library': 'crumbMediaVault',
  'projects': 'crumbProjects',
  'calendar': 'crumbCalendar',
  'publish': 'crumbPublishingHub',
  'queue': 'crumbReviewQueue',
  'quality': 'crumbQualityAssurance',
  'governance': 'crumbGovernance',
  'rules': 'crumbApprovalRules',
  'exceptions': 'crumbExceptions',
  'agents': 'crumbAgents',
  'studio': 'crumbAgentStudio',
  'workflows': 'crumbWorkflows',
  'prompts': 'crumbPromptGovernance',
  'autonomy': 'crumbAutonomyControls',
  'models': 'crumbModelPerformance',
  'knowledge': 'crumbKnowledgeBases',
  'legal': 'crumbBrandStandards',
  'policy': 'crumbPolicyCenter',
  'risk': 'crumbRiskCompliance',
  'audit': 'crumbAuditTrail',
  'evidence': 'crumbEvidenceVault',
  'integrations': 'crumbIntegrations',
  'accounts': 'crumbPlatformAccounts',
  'data': 'crumbDataConnectors',
  'api': 'crumbApiWebhooks',
  'health': 'crumbIntegrationHealth',
  'access': 'crumbAccess',
  'team': 'crumbUsersAccess',
  'roles': 'crumbRolesPermissions',
  'organization': 'crumbOrganizationStructure',
  'units': 'crumbBusinessUnits',
  'admin': 'crumbAdmin',
  'settings': 'crumbWorkspaceSettings',
  'billing': 'crumbSubscriptionUsage',
  'security': 'crumbSecurity',
  'privacy': 'crumbPrivacyData',
  'notifications': 'crumbNotifications',
  'status': 'crumbSystemStatus',
  'support': 'crumbSupport',
  'profile': 'crumbProfileSettings'
};

export default function Breadcrumbs() {
  const pathname = usePathname();
  const t = useTranslations('shell');
  const { isDirty, requestNavigation } = useDraftGuard();

  const handleHomeClick = (e: React.MouseEvent) => {
    if (isDirty && pathname === '/publish') {
      e.preventDefault();
      requestNavigation('/dashboard');
    }
  };
  
  if (!pathname) return null;

  const segments = pathname.split('/').filter(Boolean);

  // If we're on the root dashboard, don't show complex breadcrumbs
  if (segments.length === 0) {
    return (
      <nav className="flex items-center text-sm font-medium">
        <div className="flex items-center text-[var(--foreground)] px-2 py-1 rounded-md bg-[var(--surface-hover)]">
          <Home className="w-4 h-4 mr-2" />
          {t('crumbDashboard')}
        </div>
      </nav>
    );
  }

  return (
    <nav className="flex items-center text-sm" aria-label={t('breadcrumbAriaLabel')}>
      <ol className="flex items-center gap-1">
        <li>
          <Link
            href="/dashboard"
            onClick={handleHomeClick}
            className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] p-1.5 rounded-md transition-colors flex items-center"
            title={t('crumbDashboard')}
          >
            <Home className="w-4 h-4" />
          </Link>
        </li>
        
        {(() => {
          const lastSegment = segments[segments.length - 1];
          const isId = /^[0-9a-fA-F-]{36}$|^\d+$/.test(lastSegment);
          const name = isId ? t('crumbDetails') : (routeMap[lastSegment] ? t(routeMap[lastSegment]) : lastSegment.charAt(0).toUpperCase() + lastSegment.slice(1));
          return (
            <React.Fragment key={lastSegment}>
              <li className="text-[var(--border)]">
                <ChevronRight className="w-4 h-4 shrink-0" />
              </li>
              <li>
                <span
                  className="text-[var(--foreground)] font-semibold px-2 py-1 bg-[var(--surface-hover)] rounded-md whitespace-nowrap"
                  aria-current="page"
                >
                  {name}
                </span>
              </li>
            </React.Fragment>
          );
        })()}
      </ol>
    </nav>
  );
}
