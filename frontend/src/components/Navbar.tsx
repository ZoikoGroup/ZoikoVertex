"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";

const LANDING = "https://zoikovertex.com";

const PLATFORM_ITEMS = [
  { label: "Overview", labelKey: "platformOverviewLabel", desc: "Platform architecture\nand capabilities", descKey: "platformOverviewDesc", href: `${LANDING}/platform` },
  { label: "Architecture", labelKey: "platformArchitectureLabel", desc: "Governed execution\ninfrastructure layers", descKey: "platformArchitectureDesc", href: `${LANDING}/platform#architecture` },
  { label: "Command Center", labelKey: "platformCommandCenterLabel", desc: "Executive performance\ndashboard", descKey: "platformCommandCenterDesc", href: `${LANDING}/platform#command-center` },
  { label: "AI Workflow\nOrchestration", labelKey: "platformAIWorkflowOrchestrationLabel", desc: "Cross-channel\nexecution control", descKey: "platformAIWorkflowOrchestrationDesc", href: `${LANDING}/platform#ai-workflow` },
  { label: "Audit Engine", labelKey: "platformAuditEngineLabel", desc: "Immutable decision\nledger", descKey: "platformAuditEngineDesc", href: `${LANDING}/platform#audit-engine` },
  { label: "Integrations", labelKey: "platformIntegrationsLabel", desc: "Connect your existing\nstack", descKey: "platformIntegrationsDesc", href: `${LANDING}/platform#integrations` },
  { label: "Platform Security", labelKey: "platformPlatformSecurityLabel", desc: "SOC 2, ISO 27001, zero-\ntrust", descKey: "platformPlatformSecurityDesc", href: `${LANDING}/platform#security` },
];

const SOLUTION_ITEMS = [
  { label: "Overview", labelKey: "solutionOverviewLabel", desc: "All solutions\nat a glance", descKey: "solutionOverviewDesc", href: `${LANDING}/solution` },
  { label: "Enterprise\nGovernance", labelKey: "solutionEnterpriseGovernanceLabel", desc: "Controlled AI\nfor large teams", descKey: "solutionEnterpriseGovernanceDesc", href: `${LANDING}/solution#governance` },
  { label: "Brand\nCompliance", labelKey: "solutionBrandComplianceLabel", desc: "Policy-bound\ncontent execution", descKey: "solutionBrandComplianceDesc", href: `${LANDING}/solution#brand` },
  { label: "Agency\nWorkflows", labelKey: "solutionAgencyWorkflowsLabel", desc: "Multi-client\nisolation & control", descKey: "solutionAgencyWorkflowsDesc", href: `${LANDING}/solution#agency` },
  { label: "Regulated\nIndustries", labelKey: "solutionRegulatedIndustriesLabel", desc: "Audit-ready\nfor finance & legal", descKey: "solutionRegulatedIndustriesDesc", href: `${LANDING}/solution#regulated` },
  { label: "Marketing\nOps Teams", labelKey: "solutionMarketingOpsTeamsLabel", desc: "Approval gates\nand evidence trails", descKey: "solutionMarketingOpsTeamsDesc", href: `${LANDING}/solution#marketing-ops` },
];

const NAV_ITEMS = [
  { label: "Platform", labelKey: "navPlatform", hasDropdown: true, href: `${LANDING}/platform` },
  { label: "AI Agents", labelKey: "navAIAgents", hasDropdown: false, href: `${LANDING}/ai-agents` },
  { label: "Solutions", labelKey: "navSolutions", hasDropdown: true, href: `${LANDING}/solution` },
  { label: "Resources", labelKey: "navResources", hasDropdown: false, href: `${LANDING}/resources-hub` },
  { label: "About Us", labelKey: "navAboutUs", hasDropdown: false, href: `${LANDING}/about` },
  { label: "Pricing", labelKey: "navPricing", hasDropdown: false, href: `${LANDING}/pricing` },
];

function IconBox({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ width: 30, height: 30, borderRadius: 7, background: "rgba(32,231,242,0.08)", border: "1px solid rgba(32,231,242,0.15)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      {children}
    </div>
  );
}

function PlaceholderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <rect x="1.75" y="1.75" width="4.08" height="4.08" rx="1" fill="rgba(32,231,242,0.6)" />
      <rect x="8.17" y="1.75" width="4.08" height="4.08" rx="1" fill="rgba(32,231,242,0.6)" />
      <rect x="8.17" y="8.17" width="4.08" height="4.08" rx="1" fill="rgba(32,231,242,0.6)" />
      <rect x="1.75" y="8.17" width="4.08" height="4.08" rx="1" fill="rgba(32,231,242,0.6)" />
    </svg>
  );
}

function DropdownMenu({ items, viewAllLabel, viewAllHref, title }: { items: typeof PLATFORM_ITEMS; viewAllLabel: string; viewAllHref: string; title: string }) {
  const t = useTranslations("widgets");
  return (
    <div style={{ position: "absolute", left: -120, top: 45, width: items.length > 5 ? 680 : 620, background: "#152238", border: "1px solid rgba(32,231,242,0.12)", borderRadius: 14, boxShadow: "0px 0px 0px 1px rgba(32,231,242,0.05), 0px 20px 60px 0px rgba(0,0,0,0.55)", zIndex: 100, overflow: "hidden" }}>
      <div style={{ height: 44, background: "rgba(32,231,242,0.04)", borderBottom: "0.8px solid rgba(32,231,242,0.12)", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px" }}>
        <span style={{ fontFamily: "var(--font-jetbrains), 'JetBrains Mono', monospace", fontWeight: 500, fontSize: 10.4, letterSpacing: "12%", textTransform: "uppercase" as const, color: "#20E7F2" }}>{title}</span>
        <Link href={viewAllHref} style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 600, fontSize: 12.5, color: "#20E7F2", display: "flex", alignItems: "center", gap: 4, textDecoration: "none" }}>
          {viewAllLabel}
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M2.29 5.5h6.42M6.42 2.29l3.21 3.21-3.21 3.21" stroke="#20E7F2" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </Link>
      </div>
      <div style={{ padding: "24px 28.8px 28px", display: "grid", gridTemplateColumns: `repeat(${items.length > 5 ? 4 : 3}, 1fr)`, rowGap: 28, columnGap: 16 }}>
        {items.map((item) => (
          <Link key={item.label} href={item.href} style={{ textDecoration: "none" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 10.8 }}>
              <IconBox><PlaceholderIcon /></IconBox>
              <span style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 600, fontSize: 13, lineHeight: "15.6px", color: "#FFFFFF", whiteSpace: "pre-line" }}>{t(item.labelKey)}</span>
              <span style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 300, fontSize: 11.8, lineHeight: "17.17px", color: "#5E7A92", whiteSpace: "pre-line" }}>{t(item.descKey)}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

// ponytail: inlined NavbarWrapper — Navbar shows on public non-auth pages only.
// Pass forceShow={true} (e.g. from AuthLayout) to bypass the route guard.
const _SHOW_ROUTES = ['/privacy', '/terms'];
const _AUTH_ROUTES = ['/login', '/signup', '/signin', '/reset-password', '/auth/update-password'];
export default function Navbar({ forceShow = false }: { forceShow?: boolean }) {
  const t = useTranslations("widgets");
  const pathname = usePathname();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen]);

  const isShow = _SHOW_ROUTES.some(r => pathname === r || pathname.startsWith(r + '/'));
  const isAuth = _AUTH_ROUTES.some(r => pathname === r || pathname.startsWith(r + '/'));
  if (!forceShow && (!isShow || isAuth)) return null;

  return (
    <nav
      ref={navRef}
      style={{ position: "sticky", top: 0, left: 0, right: 0, zIndex: 50, background: "rgba(4,10,23,0.95)", backdropFilter: "blur(12px)", borderBottom: "1px solid rgba(255,255,255,0.05)" }}
    >
      <div style={{ maxWidth: 1280, margin: "0 auto", padding: "0 20px", height: 68, display: "flex", alignItems: "center", justifyContent: "space-between" }}>

        {/* Logo */}
        <Link href={LANDING} style={{ display: "flex", alignItems: "center" }}>
          <Image src="/images/logos/logo-wordmark.svg" alt="ZoikoVertex" width={180} height={28} priority />
        </Link>

        {/* Nav links — desktop only */}
        <div className="hidden lg:flex" style={{ alignItems: "center", gap: 0 }}>
          {NAV_ITEMS.map((item) => {
            const hasPanel = item.hasDropdown;
            const chevron = (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" style={{ transform: openMenu === item.label ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s", opacity: 0.6 }}>
                <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            );
            const linkStyle = { fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 400, fontSize: 13.4, letterSpacing: "0.01em", color: "#A9B8C7", textDecoration: "none", padding: "25.6px 14px", display: "flex", alignItems: "center", gap: 4, height: 68, transition: "color 0.15s" };
            return (
              <div
                key={item.label}
                style={{ position: "relative" }}
                onMouseEnter={() => item.hasDropdown && setOpenMenu(item.label)}
                onMouseLeave={() => item.hasDropdown && setOpenMenu(null)}
              >
                {item.hasDropdown && hasPanel ? (
                  <button
                    onClick={() => setOpenMenu(openMenu === item.label ? null : item.label)}
                    style={{ ...linkStyle, background: "none", border: "none", cursor: "pointer", color: openMenu === item.label ? "#FFFFFF" : "#A9B8C7" }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = "#FFFFFF")}
                    onMouseLeave={(e) => (e.currentTarget.style.color = openMenu === item.label ? "#FFFFFF" : "#A9B8C7")}
                  >
                    {t(item.labelKey)}{chevron}
                  </button>
                ) : (
                  <Link
                    href={item.href}
                    style={linkStyle}
                    onMouseEnter={(e) => (e.currentTarget.style.color = "#FFFFFF")}
                    onMouseLeave={(e) => (e.currentTarget.style.color = "#A9B8C7")}
                  >
                    {t(item.labelKey)}{item.hasDropdown && chevron}
                  </Link>
                )}

                {openMenu === item.label && item.label === "Platform" && (
                  <DropdownMenu items={PLATFORM_ITEMS} title={t("navPlatform")} viewAllLabel={t("navPlatformOverview")} viewAllHref={`${LANDING}/platform`} />
                )}
                {openMenu === item.label && item.label === "Solutions" && (
                  <DropdownMenu items={SOLUTION_ITEMS} title={t("navSolutions")} viewAllLabel={t("navViewAllSolutions")} viewAllHref={`${LANDING}/solution`} />
                )}
              </div>
            );
          })}
        </div>

        {/* CTA buttons — desktop only */}
        <div className="hidden lg:flex" style={{ alignItems: "center", gap: 20 }}>
          <Link
            href="/login"
            style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 400, fontSize: 13.4, letterSpacing: "0.01em", color: "#A9B8C7", textDecoration: "none", transition: "color 0.15s" }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#FFFFFF")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "#A9B8C7")}
          >
            {t("navSignIn")}
          </Link>
          <Link
            href={`${LANDING}/request-demo`}
            style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 600, fontSize: 13.4, color: "#FFFFFF", background: "transparent", padding: "9px 22px", borderRadius: 24, border: "1.5px solid rgba(255,255,255,0.3)", textDecoration: "none", transition: "border-color 0.15s", whiteSpace: "nowrap" }}
            onMouseEnter={(e) => (e.currentTarget.style.borderColor = "rgba(255,255,255,0.6)")}
            onMouseLeave={(e) => (e.currentTarget.style.borderColor = "rgba(255,255,255,0.3)")}
          >
            {t("navRequestDemo")}
          </Link>
          <Link
            href="/signup"
            style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 700, fontSize: 13.4, color: "#000000", background: "#20E7F2", padding: "9px 22px", borderRadius: 24, textDecoration: "none", transition: "background 0.15s", whiteSpace: "nowrap" }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "#4AECF5")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "#20E7F2")}
          >
            {t("navGetStarted")}
          </Link>
        </div>

        {/* Mobile: Get Started pill + hamburger */}
        <div className="flex lg:hidden items-center gap-3">
          <Link
            href="/signup"
            style={{ fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontWeight: 700, fontSize: 13, color: "#000000", background: "#20E7F2", padding: "8px 18px", borderRadius: 24, textDecoration: "none", whiteSpace: "nowrap" }}
          >
            {t("navGetStarted")}
          </Link>
          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? t("navCloseMenu") : t("navOpenMenu")}
            style={{ padding: 6, background: "none", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 8, cursor: "pointer", color: "#ffffff", display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            {mobileOpen ? (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M1 1l16 16M17 1L1 17" stroke="white" strokeWidth="1.8" strokeLinecap="round" /></svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M1 4h16M1 9h16M1 14h16" stroke="white" strokeWidth="1.8" strokeLinecap="round" /></svg>
            )}
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="lg:hidden" style={{ background: "#040A17", borderTop: "1px solid rgba(255,255,255,0.08)", padding: "8px 20px 24px", maxHeight: "calc(100vh - 68px)", overflowY: "auto" }}>
          {NAV_ITEMS.map((item, i) => (
            <Link
              key={item.label}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 0", fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", fontSize: 15, fontWeight: 500, color: "#A9B8C7", textDecoration: "none", borderBottom: i < NAV_ITEMS.length - 1 ? "1px solid rgba(255,255,255,0.06)" : "none" }}
            >
              {t(item.labelKey)}
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3 7h8M7 3l4 4-4 4" stroke="#A9B8C7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </Link>
          ))}
          <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 10 }}>
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              style={{ display: "block", textAlign: "center", padding: "12px 24px", fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", color: "#A9B8C7", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 24, fontSize: 14, textDecoration: "none" }}
            >
              {t("navSignIn")}
            </Link>
            <Link
              href="/signup"
              onClick={() => setMobileOpen(false)}
              style={{ display: "block", textAlign: "center", padding: "12px 24px", fontFamily: "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif", color: "#000", background: "#20E7F2", borderRadius: 24, fontSize: 14, fontWeight: 700, textDecoration: "none" }}
            >
              {t("navGetStarted")}
            </Link>
          </div>
        </div>
      )}
    </nav>
  );
}
