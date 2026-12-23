"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import {
  ChevronDown,
  CircleCheck,
  Globe,
  Headphones,
  LayoutGrid,
  Menu,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";

type MenuItem = { label: string; desc: string; href: string };

const PLATFORM_ITEMS = [
  {
    label: "Overview",
    desc: "Platform architecture\nand capabilities",
    href: "/platform",
  },
  {
    label: "Architecture",
    desc: "Governed execution\ninfrastructure layers",
    href: "/agentic-architecture",
  },
  {
    label: "Command Center",
    desc: "Executive performance\ndashboard",
    href: "/executive-command-center",
  },
  {
    label: "AI Workflow\nOrchestration",
    desc: "Cross-channel\nexecution control",
    href: "/ai-workflow-orchestration",
  },
  {
    label: "Approval\nWorkflows",
    desc: "Role-based, evidence-\nlinked approvals",
    href: "/approval-workflows",
  },
  {
    label: "Audit Engine",
    desc: "Immutable decision\nledger",
    href: "/audit-engine",
  },
  {
    label: "Integrations",
    desc: "Connect your existing\nstack",
    href: "/integrations",
  },
  {
    label: "Platform Security",
    desc: "SOC 2, ISO 27001, zero-\ntrust",
    href: "/security",
  },
];

const SOLUTION_ITEMS = [
  { label: "Overview", desc: "All solutions\nat a glance", href: "/solution" },
  {
    label: "Enterprise\nGovernance",
    desc: "Controlled AI\nfor large teams",
    href: "/governance",
  },
  {
    label: "Brand\nCompliance",
    desc: "Policy-bound\ncontent execution",
    href: "/brand-compliance",
  },
  {
    label: "Agency\nWorkflows",
    desc: "Multi-client\nisolation & control",
    href: "/agency-workflows",
  },
  {
    label: "Regulated\nIndustries",
    desc: "Audit-ready\nfor finance & legal",
    href: "/regulated-industries",
  },
  {
    label: "Marketing\nOps Teams",
    desc: "Approval gates\nand evidence trails",
    href: "/marketing-ops",
  },
  {
    label: "B2B SaaS",
    desc: "Governed marketing\nfor SaaS teams",
    href: "/b2b-saas",
  },
  {
    label: "FinTech",
    desc: "Compliant marketing\nfor financial services",
    href: "/fintech",
  },
  {
    label: "Healthcare",
    desc: "Clinical review\nfor health marketing",
    href: "/healthcare",
  },
  {
    label: "Logistics",
    desc: "Precision governance\nfor logistics ops",
    href: "/logistics",
  },
  {
    label: "Telecom",
    desc: "Governed marketing\nfrom brief to broadcast",
    href: "/telecom",
  },
  {
    label: "Agencies &\nMulti-Brand Teams",
    desc: "Client-isolated\napproval workflows",
    href: "/agencies",
  },
];

const COMPANY_ITEMS = [
  {
    label: "About\nZoikoVertex",
    desc: "Our mission\nand product story",
    href: "/about",
  },
  {
    label: "About\nZoiko Group",
    desc: "The company\nbehind ZoikoVertex",
    href: "/zoiko-group",
  },
  {
    label: "Leadership",
    desc: "Meet the team\nbehind the platform",
    href: "/leadership",
  },
  {
    label: "Vision &\nMission",
    desc: "Where we're\ntaking governed AI",
    href: "/vision-and-mission",
  },
  {
    label: "Press &\nMedia",
    desc: "News, coverage,\nand press resources",
    href: "/press",
  },
  {
    label: "Careers",
    desc: "Join the team\nbuilding governed AI",
    href: "/careers",
  },
  {
    label: "Partnerships",
    desc: "Work with\nZoikoVertex",
    href: "/partnerships",
  },
  {
    label: "Contact Sales",
    desc: "Talk to\nour team",
    href: "/contact-sales",
  },
];

const AGENT_ITEMS: MenuItem[] = [
  { label: "Overview", desc: "Meet the governed\nAI agents", href: "/ai-agents" },
  {
    label: "Agentic\nArchitecture",
    desc: "How agents run\nwithin policy",
    href: "/agentic-architecture",
  },
  {
    label: "AI Workflow\nOrchestration",
    desc: "Cross-channel\nexecution control",
    href: "/ai-workflow-orchestration",
  },
  {
    label: "Responsible AI",
    desc: "Human oversight\nand safeguards",
    href: "/responsible-ai",
  },
];

const GOVERNANCE_ITEMS: MenuItem[] = [
  { label: "Overview", desc: "Enterprise AI\ngovernance", href: "/governance" },
  {
    label: "Approval\nWorkflows",
    desc: "Role-based, evidence-\nlinked approvals",
    href: "/approval-workflows",
  },
  {
    label: "Auditability",
    desc: "Traceable actions\nand decisions",
    href: "/auditability",
  },
  {
    label: "Brand\nCompliance",
    desc: "Policy-bound\ncontent execution",
    href: "/brand-compliance",
  },
  {
    label: "ROI Governance\nAudit",
    desc: "Review spend\nand ROI controls",
    href: "/roi-governance-audit",
  },
  {
    label: "Trust Center",
    desc: "Security, privacy,\nand evidence",
    href: "/trust",
  },
];

const RESOURCE_ITEMS: MenuItem[] = [
  { label: "Resources Hub", desc: "Guides, toolkits,\nand more", href: "/resources-hub" },
  { label: "Blog", desc: "Articles and\ninsights", href: "/blog" },
  { label: "Buyer Guides", desc: "Evaluate governed\nAI platforms", href: "/buyer-guides" },
  { label: "Demo Library", desc: "See the platform\nin action", href: "/demo-library" },
  { label: "Use Cases", desc: "How teams use\nZoikoVertex", href: "/use-cases" },
  { label: "Product Updates", desc: "What's new\nin ZoikoVertex", href: "/product-updates" },
  { label: "FAQs", desc: "Answers to\ncommon questions", href: "/faqs" },
];

const NAV_ITEMS: {
  label: string;
  href: string;
  items?: MenuItem[];
  viewAll?: string;
  alignRight?: boolean;
}[] = [
  { label: "Platform", href: "/platform", items: PLATFORM_ITEMS, viewAll: "Platform Overview →" },
  { label: "AI Agents", href: "/ai-agents", items: AGENT_ITEMS, viewAll: "View AI Agents →" },
  { label: "Solutions", href: "/solution", items: SOLUTION_ITEMS, viewAll: "View All Solutions →" },
  { label: "Governance", href: "/governance", items: GOVERNANCE_ITEMS, viewAll: "Governance Overview →" },
  { label: "Pricing", href: "/pricing" },
  { label: "Resources", href: "/resources-hub", items: RESOURCE_ITEMS, viewAll: "Resources Hub →", alignRight: true },
  { label: "Company", href: "/about", items: COMPANY_ITEMS, viewAll: "About ZoikoVertex →", alignRight: true },
];

const UTILITY_LINKS = [
  { label: "Security & Trust", href: "/trust", icon: ShieldCheck },
  { label: "Compliance", href: "/governance", icon: CircleCheck },
  { label: "Support", href: "/support", icon: Headphones },
];

const LOGIN_URL = "https://getzoikovertex.com/login";
const SIGNUP_URL = "https://getzoikovertex.com/signup";

/** Every page reachable from the menus, de-duplicated by URL, for search. */
const SEARCH_PAGES = Array.from(
  new Map(
    [
      ...NAV_ITEMS.map(({ label, href }) => ({ label, href, desc: "" })),
      ...UTILITY_LINKS.map(({ label, href }) => ({ label, href, desc: "" })),
      { label: "Request a Demo", href: "/request-demo", desc: "" },
      ...NAV_ITEMS.flatMap((nav) =>
        (nav.items ?? []).map((item) => ({
          label:
            item.label === "Overview"
              ? `${nav.label} Overview`
              : item.label.replace(/\n/g, " "),
          href: item.href,
          desc: item.desc.replace(/-\n/g, "-").replace(/\n/g, " "),
        })),
      ),
    ].map((page) => [page.href, page]),
  ).values(),
);

function DropdownMenu({
  nav,
  onClose,
}: {
  nav: (typeof NAV_ITEMS)[number];
  onClose: () => void;
}) {
  return (
    <div
      className={`absolute top-full z-[100] w-[680px] overflow-hidden rounded-[14px] border border-[#20E7F2]/15 bg-[#0d1f45] shadow-[0_20px_60px_rgba(0,0,0,0.55)] ${
        nav.alignRight ? "right-0" : "left-0"
      }`}
    >
      <div className="flex h-11 items-center justify-between border-b border-[#20E7F2]/15 bg-[#20E7F2]/5 px-5">
        <span className="font-[family-name:var(--font-jetbrains)] text-[10.4px] font-medium uppercase tracking-[0.12em] text-[#20E7F2]">
          {nav.label}
        </span>
        <Link
          href={nav.href}
          onClick={onClose}
          className="text-[12.5px] font-semibold text-[#20E7F2]"
        >
          {nav.viewAll}
        </Link>
      </div>
      <div className="grid grid-cols-4 gap-x-4 gap-y-7 px-7 py-6">
        {nav.items?.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={onClose}
            className="group flex flex-col gap-2.5"
          >
            <span className="flex h-[30px] w-[30px] items-center justify-center rounded-[7px] border border-[#20E7F2]/15 bg-[#20E7F2]/10">
              <LayoutGrid className="h-3.5 w-3.5 text-[#20E7F2]/70" aria-hidden />
            </span>
            <span className="whitespace-pre-line text-[13px] font-semibold leading-tight text-white group-hover:text-[#20E7F2]">
              {item.label}
            </span>
            <span className="whitespace-pre-line text-[11.8px] font-light leading-[1.45] text-slate-400">
              {item.desc}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function SearchPanel({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const results = term
    ? SEARCH_PAGES.filter((page) =>
        `${page.label} ${page.desc}`.toLowerCase().includes(term),
      ).slice(0, 8)
    : [];

  return (
    <div className="absolute inset-x-0 top-full border-t border-white/10 bg-[#071a42] px-5 py-5 shadow-[0_20px_40px_rgba(0,0,0,0.5)]">
      <div className="mx-auto max-w-2xl">
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search pages"
          aria-label="Search pages"
          className="w-full rounded-full border border-white/25 bg-white/5 px-5 py-3 text-white outline-none focus:border-[#22d3ee]"
        />
        {term && (
          <ul className="mt-3 max-h-[50vh] overflow-y-auto" aria-live="polite">
            {results.length === 0 && (
              <li className="px-5 py-2 text-sm text-slate-300">
                No matching pages
              </li>
            )}
            {results.map((page) => (
              <li key={page.href}>
                <Link
                  href={page.href}
                  onClick={onClose}
                  className="block rounded-lg px-5 py-2 text-sm text-white hover:bg-white/10"
                >
                  {page.label}
                  {page.desc && (
                    <span className="ml-3 text-slate-400">{page.desc}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function Navbar() {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  const closeAll = () => {
    setOpenMenu(null);
    setMobileOpen(false);
    setSearchOpen(false);
  };

  useEffect(() => {
    function closePopups() {
      setOpenMenu(null);
      setSearchOpen(false);
    }
    function handleClickOutside(e: MouseEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        closePopups();
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closePopups();
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  return (
    // On desktop the 36px utility bar scrolls away and the 68px main bar sticks.
    <nav
      ref={navRef}
      aria-label="Main"
      className="sticky top-0 z-50 border-b border-white/10 bg-[#04112f] font-[family-name:var(--font-jakarta)] text-white xl:-top-9"
    >
      <div className="hidden h-9 bg-[#030b22] xl:block">
        <div className="mx-auto flex h-full max-w-[1536px] items-center justify-end gap-8 px-8 text-sm">
          {UTILITY_LINKS.map(({ label, href, icon: Icon }) => (
            <Link
              key={label}
              href={href}
              onClick={closeAll}
              className="flex items-center gap-2.5 transition-colors hover:text-[#22d3ee]"
            >
              <Icon className="h-[18px] w-[18px] text-[#22d3ee]" aria-hidden />
              {label}
            </Link>
          ))}
          <span className="flex items-center gap-2 border-l border-white/20 pl-8">
            <Globe className="h-[18px] w-[18px]" aria-hidden />
            <span aria-hidden>EN</span>
            <span className="sr-only">Language: English</span>
          </span>
        </div>
      </div>

      <div className="mx-auto flex h-[68px] max-w-[1536px] items-center justify-between px-5 xl:px-8">
        <div className="flex items-center">
          <Link
            href="/"
            onClick={closeAll}
            className="flex shrink-0 items-center rounded-xl bg-white px-2 py-2"
          >
            <Image
              src="/images/logos/zoikovertex-logo.svg"
              alt="ZoikoVertex"
              width={235}
              height={36}
              className="h-auto w-[140px] sm:w-[170px] 2xl:w-[210px]"
              priority
            />
          </Link>

          <div className="ml-4 hidden items-center border-l border-white/20 pl-2 xl:flex 2xl:ml-5 2xl:pl-4">
            {NAV_ITEMS.map((nav) => {
              const open = openMenu === nav.label;
              return (
                <div
                  key={nav.label}
                  className="relative flex h-[68px] items-center px-2 text-sm 2xl:px-3.5 2xl:text-[15px]"
                  onMouseEnter={() => nav.items && setOpenMenu(nav.label)}
                  onMouseLeave={() => nav.items && setOpenMenu(null)}
                >
                  <Link
                    href={nav.href}
                    onClick={closeAll}
                    className="whitespace-nowrap transition-colors hover:text-[#22d3ee]"
                  >
                    {nav.label}
                  </Link>
                  {nav.items && (
                    <button
                      type="button"
                      onClick={() => setOpenMenu(open ? null : nav.label)}
                      aria-label={`Toggle ${nav.label} menu`}
                      aria-expanded={open}
                      className="cursor-pointer py-2 pl-1.5"
                    >
                      <ChevronDown
                        className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
                        aria-hidden
                      />
                    </button>
                  )}
                  {open && <DropdownMenu nav={nav} onClose={closeAll} />}
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => {
              setOpenMenu(null);
              setMobileOpen(false);
              setSearchOpen(!searchOpen);
            }}
            aria-label={searchOpen ? "Close search" : "Open search"}
            aria-expanded={searchOpen}
            className="cursor-pointer p-2 hover:text-[#22d3ee]"
          >
            {searchOpen ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
          </button>
          <Link
            href={LOGIN_URL}
            className="hidden whitespace-nowrap rounded-full border border-white/70 px-4 py-2 text-sm transition-colors hover:bg-white/10 xl:block 2xl:text-[15px]"
          >
            Sign In
          </Link>
          <Link
            href="/request-demo"
            onClick={closeAll}
            className="hidden whitespace-nowrap rounded-full bg-[#22d3ee] px-4 py-2 text-sm font-medium text-[#06142f] shadow-[0_0_14px_rgba(34,211,238,0.35)] transition-colors hover:bg-[#67e8f9] sm:block 2xl:text-[15px]"
          >
            Request a Demo
          </Link>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setMobileOpen(!mobileOpen);
            }}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            className="cursor-pointer rounded-lg border border-white/20 p-1.5 xl:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {searchOpen && <SearchPanel onClose={closeAll} />}

      {mobileOpen && (
        <div className="max-h-[calc(100dvh-68px)] overflow-y-auto border-t border-white/10 px-5 pt-2 pb-6 xl:hidden">
          {NAV_ITEMS.map((nav) =>
            nav.items ? (
              <details key={nav.label} className="group border-b border-white/10">
                <summary className="flex cursor-pointer list-none items-center justify-between py-3.5 text-[15px] font-medium [&::-webkit-details-marker]:hidden">
                  {nav.label}
                  <ChevronDown
                    className="h-4 w-4 transition-transform group-open:rotate-180"
                    aria-hidden
                  />
                </summary>
                <div className="grid gap-1 pb-3 pl-4">
                  {nav.items.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={closeAll}
                      className="py-2 text-sm text-slate-300"
                    >
                      {item.label.replace(/\n/g, " ")}
                    </Link>
                  ))}
                </div>
              </details>
            ) : (
              <Link
                key={nav.label}
                href={nav.href}
                onClick={closeAll}
                className="block border-b border-white/10 py-3.5 text-[15px] font-medium"
              >
                {nav.label}
              </Link>
            ),
          )}
          <div className="flex flex-wrap gap-x-6 gap-y-3 py-5 text-sm text-slate-300">
            {UTILITY_LINKS.map(({ label, href, icon: Icon }) => (
              <Link
                key={label}
                href={href}
                onClick={closeAll}
                className="flex items-center gap-2"
              >
                <Icon className="h-4 w-4 text-[#22d3ee]" aria-hidden />
                {label}
              </Link>
            ))}
          </div>
          <div className="grid gap-2.5 text-center text-sm font-medium">
            <Link
              href="/request-demo"
              onClick={closeAll}
              className="rounded-full bg-[#22d3ee] px-6 py-3 text-[#06142f]"
            >
              Request a Demo
            </Link>
            <Link href={LOGIN_URL} className="rounded-full border border-white/40 px-6 py-3">
              Sign In
            </Link>
            <Link href={SIGNUP_URL} className="py-2 text-[#22d3ee]">
              Get Started
            </Link>
          </div>
        </div>
      )}
    </nav>
  );
}
