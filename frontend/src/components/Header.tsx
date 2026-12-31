"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Bell,
  ShieldCheck,
  Settings,
  FileText,
  Menu,
} from "lucide-react";
import ThemeToggle from "@/components/ThemeToggle";
import NotificationPanel from "@/components/NotificationPanel";
import Breadcrumbs from "@/components/Breadcrumbs";
import { useRoleContext } from "@/lib/context/RoleContext";
import ToolsMenu from "@/components/tools/ToolsMenu";
import LanguageSelector from "@/components/tools/LanguageSelector";
import CurrencySelector from "@/components/tools/CurrencySelector";

export default function Header({ onMenuToggle }: { onMenuToggle?: () => void }) {
  const { fullName, role, orgName, isSuperAdmin } = useRoleContext();
  const t = useTranslations("shell");

  const formatRole = (r: string | null) => {
    if (!r) return t("roleMember");
    if (r === 'SUPERADMIN') return t("roleSuperAdmin");
    return r.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
  };

  return (
    <header className="h-14 sm:h-16 bg-[var(--header-bg)]/80 backdrop-blur-xl border-b border-[var(--border)] flex items-center gap-2 px-4 sm:px-6 md:px-8 z-20 sticky top-0 shadow-sm transition-colors">
      {/* Mobile hamburger */}
      <button
        onClick={onMenuToggle}
        className="md:hidden p-2 -ml-1 rounded-lg text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface)] transition-colors shrink-0"
        aria-label={t("toggleNavigation")}
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Left side: Breadcrumbs */}
      <div className="flex-1 min-w-0 overflow-hidden hidden md:block">
        <Breadcrumbs />
      </div>

      {/* Right-side utilities */}
      <div className="flex-1 md:flex-none flex items-center justify-end gap-1 sm:gap-3">
        {isSuperAdmin && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-[var(--info-bg)] border-[var(--info-border)] rounded-full text-[10px] font-bold text-[var(--info-text)] uppercase tracking-wider">
            <ShieldCheck className="w-3 h-3" />
            {t("superAdminBadge")}
          </div>
        )}

        {/* i18n/FX: Language and Currency (platform-wide), visible for every login. They are
            disabled (English / Original currency, no requests) unless
            NEXT_PUBLIC_FEATURE_I18N_FX_UI=true and the server enables them. Tools stays optional. */}
        <LanguageSelector />
        <CurrencySelector />
        <ToolsMenu />
        <ThemeToggle />
        <NotificationPanel />

        {/* User profile */}
        <Link
          href="/profile"
          className="flex items-center ps-2 sm:ps-4 border-s shrink-0 border-[var(--border)] hover:opacity-80 transition-opacity group"
        >
          <div className="text-end me-3 hidden xl:block">
            <p className="text-sm font-bold text-[var(--foreground)] group-hover:text-[var(--accent)] transition-colors">
              {fullName || t("userProfileFallback")}
            </p>
            <p className="text-[10px] text-[var(--foreground-muted)] font-black uppercase tracking-wider">
              {formatRole(role || (isSuperAdmin ? 'SUPERADMIN' : ''))}-{orgName || 'ZoikoGroup'}
            </p>
          </div>
          <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-[var(--accent)] to-[color-mix(in_srgb,var(--accent),black_60%)] shrink-0 border-2 border-transparent group-hover:border-[var(--accent)]/50 transition-all overflow-hidden shadow-lg flex items-center justify-center text-xs text-foreground font-bold uppercase">
            {fullName ? fullName.split(' ').map(n => n[0]).join('') : "U"}
          </div>
        </Link>
      </div>
    </header>
  );
}
