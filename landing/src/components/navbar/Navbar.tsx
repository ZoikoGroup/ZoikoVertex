"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useRef, useEffect, type Ref } from "react";
import { AnimatePresence, MotionConfig, motion, type Variants } from "framer-motion";
import {
  ArrowRight,
  BriefcaseBusiness,
  Building,
  Building2,
  ChevronDown,
  CircleCheck,
  CircleDollarSign,
  CircleQuestionMark,
  ClipboardCheck,
  Cloud,
  Cog,
  Compass,
  Eye,
  FileBadge,
  Gauge,
  Globe,
  Headphones,
  HeartHandshake,
  HeartPulse,
  History,
  Info,
  LayoutGrid,
  LibraryBig,
  Menu,
  MessageCircle,
  Mic,
  Newspaper,
  Palette,
  Play,
  RadioTower,
  ReceiptText,
  Route,
  Scale,
  Search,
  ShieldCheck,
  ShieldUser,
  Sparkles,
  Target,
  Truck,
  Unplug,
  UserRoundCheck,
  UserStar,
  UsersRound,
  Waypoints,
  X,
  type LucideIcon,
} from "lucide-react";

type MenuItem = { label: string; desc: string; href: string; icon: LucideIcon };

/** Photo card on the right-hand side of a dropdown. */
type Promo = {
  image: string;
  badge: string;
  title: string;
  desc: string;
  cta: string;
  href: string;
};

type MegaMenu = {
  items: MenuItem[];
  viewAll: string;
  promo: Promo;
  /** Solutions has 12 links, so it uses three columns instead of two. */
  threeColumns?: boolean;
};

const PLATFORM_ITEMS: MenuItem[] = [
  {
    label: "Overview",
    desc: "Platform architecture and capabilities",
    href: "/platform",
    icon: LayoutGrid,
  },
  {
    label: "Architecture",
    desc: "Governed execution infrastructure layers",
    href: "/agentic-architecture",
    icon: Waypoints,
  },
  {
    label: "Command Center",
    desc: "Executive performance dashboard",
    href: "/executive-command-center",
    icon: Gauge,
  },
  {
    label: "AI Workflow Orchestration",
    desc: "Cross-channel execution control",
    href: "/ai-workflow-orchestration",
    icon: Route,
  },
  {
    label: "Approval Workflows",
    desc: "Role-based, evidence-linked approvals",
    href: "/approval-workflows",
    icon: ClipboardCheck,
  },
  {
    label: "Audit Engine",
    desc: "Immutable decision ledger",
    href: "/audit-engine",
    icon: FileBadge,
  },
  {
    label: "Integrations",
    desc: "Connect your existing stack",
    href: "/integrations",
    icon: Unplug,
  },
  {
    label: "Platform Security",
    desc: "SOC 2, ISO 27001, zero-trust",
    href: "/security",
    icon: ShieldUser,
  },
];

const SOLUTION_ITEMS: MenuItem[] = [
  {
    label: "Overview",
    desc: "All solutions at a glance",
    href: "/solution",
    icon: LayoutGrid,
  },
  {
    label: "Enterprise Governance",
    desc: "Controlled AI for large teams",
    href: "/governance",
    icon: Building2,
  },
  {
    label: "Brand Compliance",
    desc: "Policy-bound content execution",
    href: "/brand-compliance",
    icon: Palette,
  },
  {
    label: "Agency Workflows",
    desc: "Multi-client isolation & control",
    href: "/agency-workflows",
    icon: UsersRound,
  },
  {
    label: "Regulated Industries",
    desc: "Audit-ready for finance & legal",
    href: "/regulated-industries",
    icon: Scale,
  },
  {
    label: "Marketing Ops Teams",
    desc: "Approval gates and evidence trails",
    href: "/marketing-ops",
    icon: Cog,
  },
  {
    label: "B2B SaaS",
    desc: "Governed marketing for SaaS teams",
    href: "/b2b-saas",
    icon: Cloud,
  },
  {
    label: "FinTech",
    desc: "Compliant marketing for financial services",
    href: "/fintech",
    icon: CircleDollarSign,
  },
  {
    label: "Healthcare",
    desc: "Clinical review for health marketing",
    href: "/healthcare",
    icon: HeartPulse,
  },
  {
    label: "Logistics",
    desc: "Precision governance for logistics ops",
    href: "/logistics",
    icon: Truck,
  },
  {
    label: "Telecom",
    desc: "Governed marketing from brief to broadcast",
    href: "/telecom",
    icon: RadioTower,
  },
  {
    label: "Agencies & Multi-Brand Teams",
    desc: "Client-isolated approval workflows",
    href: "/agencies",
    icon: BriefcaseBusiness,
  },
];

const COMPANY_ITEMS: MenuItem[] = [
  {
    label: "About ZoikoVertex",
    desc: "Our mission and product story",
    href: "/about",
    icon: Info,
  },
  {
    label: "About Zoiko Group",
    desc: "The company behind ZoikoVertex",
    href: "/zoiko-group",
    icon: Building,
  },
  {
    label: "Leadership",
    desc: "Meet the team behind the platform",
    href: "/leadership",
    icon: UserStar,
  },
  {
    label: "Vision & Mission",
    desc: "Where we're taking governed AI",
    href: "/vision-and-mission",
    icon: Eye,
  },
  {
    label: "Press & Media",
    desc: "News, coverage, and press resources",
    href: "/press",
    icon: Mic,
  },
  {
    label: "Careers",
    desc: "Join the team building governed AI",
    href: "/careers",
    icon: BriefcaseBusiness,
  },
  {
    label: "Partnerships",
    desc: "Work with ZoikoVertex",
    href: "/partnerships",
    icon: HeartHandshake,
  },
  {
    label: "Contact Sales",
    desc: "Talk to our team",
    href: "/contact-sales",
    icon: MessageCircle,
  },
];

const AGENT_ITEMS: MenuItem[] = [
  {
    label: "Overview",
    desc: "Meet the governed AI agents",
    href: "/ai-agents",
    icon: LayoutGrid,
  },
  {
    label: "Agentic Architecture",
    desc: "How agents run within policy",
    href: "/agentic-architecture",
    icon: Waypoints,
  },
  {
    label: "AI Workflow Orchestration",
    desc: "Cross-channel execution control",
    href: "/ai-workflow-orchestration",
    icon: Route,
  },
  {
    label: "Responsible AI",
    desc: "Human oversight and safeguards",
    href: "/responsible-ai",
    icon: UserRoundCheck,
  },
];

const GOVERNANCE_ITEMS: MenuItem[] = [
  {
    label: "Overview",
    desc: "Enterprise AI governance",
    href: "/governance",
    icon: LayoutGrid,
  },
  {
    label: "Approval Workflows",
    desc: "Role-based, evidence-linked approvals",
    href: "/approval-workflows",
    icon: ClipboardCheck,
  },
  {
    label: "Auditability",
    desc: "Traceable actions and decisions",
    href: "/auditability",
    icon: History,
  },
  {
    label: "Brand Compliance",
    desc: "Policy-bound content execution",
    href: "/brand-compliance",
    icon: Palette,
  },
  {
    label: "ROI Governance Audit",
    desc: "Review spend and ROI controls",
    href: "/roi-governance-audit",
    icon: ReceiptText,
  },
  {
    label: "Trust Center",
    desc: "Security, privacy, and evidence",
    href: "/trust",
    icon: ShieldCheck,
  },
];

const RESOURCE_ITEMS: MenuItem[] = [
  {
    label: "Resources Hub",
    desc: "Guides, toolkits, and more",
    href: "/resources-hub",
    icon: LibraryBig,
  },
  { label: "Blog", desc: "Articles and insights", href: "/blog", icon: Newspaper },
  {
    label: "Buyer Guides",
    desc: "Evaluate governed AI platforms",
    href: "/buyer-guides",
    icon: Compass,
  },
  {
    label: "Demo Library",
    desc: "See the platform in action",
    href: "/demo-library",
    icon: Play,
  },
  {
    label: "Use Cases",
    desc: "How teams use ZoikoVertex",
    href: "/use-cases",
    icon: Target,
  },
  {
    label: "Product Updates",
    desc: "What's new in ZoikoVertex",
    href: "/product-updates",
    icon: Sparkles,
  },
  {
    label: "FAQs",
    desc: "Answers to common questions",
    href: "/faqs",
    icon: CircleQuestionMark,
  },
];

const NAV_ITEMS: { label: string; href: string; menu?: MegaMenu }[] = [
  {
    label: "Platform",
    href: "/platform",
    menu: {
      items: PLATFORM_ITEMS,
      viewAll: "Platform Overview",
      promo: {
        image: "/images/nav/platform.webp",
        badge: "Command Center",
        title: "Executive performance, in one governed view",
        desc: "See ROI, approvals and risk in real time.",
        cta: "Explore Command Center",
        href: "/executive-command-center",
      },
    },
  },
  {
    label: "AI Agents",
    href: "/ai-agents",
    menu: {
      items: AGENT_ITEMS,
      viewAll: "View AI Agents",
      promo: {
        image: "/images/nav/ai-agents.webp",
        badge: "Governed by design",
        title: "Agents that run within policy",
        desc: "Every action approved, logged and reversible.",
        cta: "See how agents work",
        href: "/agentic-architecture",
      },
    },
  },
  {
    label: "Solutions",
    href: "/solution",
    menu: {
      items: SOLUTION_ITEMS,
      viewAll: "View All Solutions",
      threeColumns: true,
      promo: {
        image: "/images/nav/solutions.webp",
        badge: "By team & industry",
        title: "Find the fit for your team",
        desc: "Playbooks for regulated, multi-brand and agency work.",
        cta: "Browse solutions",
        href: "/solution",
      },
    },
  },
  {
    label: "Governance",
    href: "/governance",
    menu: {
      items: GOVERNANCE_ITEMS,
      viewAll: "Governance Overview",
      promo: {
        image: "/images/nav/governance.webp",
        badge: "Trust Center",
        title: "Security, privacy and evidence",
        desc: "Everything your reviewers ask for, in one place.",
        cta: "Visit Trust Center",
        href: "/trust",
      },
    },
  },
  { label: "Pricing", href: "/pricing" },
  {
    label: "Resources",
    href: "/resources-hub",
    menu: {
      items: RESOURCE_ITEMS,
      viewAll: "Resources Hub",
      promo: {
        image: "/images/nav/resources.webp",
        badge: "Editors' selection",
        title: "Start with the highest-impact guides",
        desc: "Toolkits, checklists and executive briefs.",
        cta: "Open Resources Hub",
        href: "/resources-hub",
      },
    },
  },
  {
    label: "Company",
    href: "/about",
    menu: {
      items: COMPANY_ITEMS,
      viewAll: "About ZoikoVertex",
      promo: {
        image: "/images/nav/company.webp",
        badge: "We're hiring",
        title: "Build governed AI with us",
        desc: "Join the team shaping responsible agentic execution.",
        cta: "See open roles",
        href: "/careers",
      },
    },
  },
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
        (nav.menu?.items ?? []).map((item) => ({
          label: item.label === "Overview" ? `${nav.label} Overview` : item.label,
          href: item.href,
          desc: item.desc,
        })),
      ),
    ].map((page) => [page.href, page]),
  ).values(),
);

const EASE = [0.22, 1, 0.36, 1] as const;

const PANEL_VARIANTS: Variants = {
  open: {
    opacity: 1,
    y: 0,
    scale: 1,
    height: "auto",
    transition: { duration: 0.3, ease: EASE },
  },
  // When switching menus the new panel takes over at once, so the old one just goes.
  closed: (switching: boolean) => ({
    opacity: 0,
    y: switching ? 0 : -8,
    scale: switching ? 1 : 0.985,
    pointerEvents: "none",
    transition: { duration: switching ? 0 : 0.16, ease: "easeIn" },
  }),
};

function DropdownMenu({
  label,
  href,
  menu,
  fromHeight,
  panelRef,
  onClose,
}: {
  label: string;
  href: string;
  menu: MegaMenu;
  /** Height of the menu being switched from, or null when opening fresh. */
  fromHeight: number | null;
  panelRef: Ref<HTMLDivElement>;
  onClose: () => void;
}) {
  const { items, viewAll, promo, threeColumns } = menu;
  return (
    // Centred on the page, not on the trigger. The top padding is a hover bridge:
    // it keeps the menu open while the pointer crosses the gap below the bar.
    <div className="absolute left-1/2 top-full z-[100] w-[1000px] max-w-[calc(100vw-32px)] -translate-x-1/2 pt-2.5">
      <motion.div
        ref={panelRef}
        variants={PANEL_VARIANTS}
        initial={
          fromHeight === null
            ? { opacity: 0, y: -12, scale: 0.98, height: "auto" }
            : { opacity: 1, y: 0, scale: 1, height: fromHeight }
        }
        animate="open"
        exit="closed"
        // The background continues the promo column while the height is animating.
        className="origin-top overflow-hidden rounded-[22px] border border-[#dfe7f0] bg-[linear-gradient(to_right,#fff_calc(100%-280px),#f4f7fc_0)] text-[#0a1020] shadow-[0_24px_64px_rgba(2,8,23,0.45)]"
      >
        <div className="flex max-h-[calc(100dvh-130px)] overflow-y-auto">
          <div className="min-w-0 flex-1 px-6 pt-5 pb-4">
            <div className="flex items-center justify-between px-2">
              <span className="font-[family-name:var(--font-jetbrains)] text-[11px] uppercase tracking-[0.16em] text-[#56657a]">
                {label}
              </span>
              <Link
                href={href}
                onClick={onClose}
                className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#0b7f87] hover:text-[#075e64]"
              >
                {viewAll}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
            <div
              className={`mt-3.5 grid gap-1 ${threeColumns ? "grid-cols-3" : "grid-cols-2"}`}
            >
              {items.map(({ label: itemLabel, desc, href: itemHref, icon: Icon }, i) => (
                <motion.div
                  key={itemHref}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: 0.04 + i * 0.02, ease: EASE }}
                >
                  <Link
                    href={itemHref}
                    onClick={onClose}
                    className="group flex h-full items-start gap-3 rounded-xl p-2 transition-colors hover:bg-[#f0f9fb]"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#bfe9ee] bg-gradient-to-br from-[#e6fafc] to-[#d0f3f7] text-[#0b7f87] transition-transform duration-200 group-hover:scale-105">
                      <Icon className="h-[18px] w-[18px]" aria-hidden />
                    </span>
                    <span className="flex min-h-10 flex-col justify-center">
                      <span className="text-[14.5px] font-bold leading-[1.25] group-hover:text-[#0b7f87]">
                        {itemLabel}
                      </span>
                      <span className="mt-0.5 text-[12.5px] leading-[1.35] text-[#56657a]">
                        {desc}
                      </span>
                    </span>
                  </Link>
                </motion.div>
              ))}
            </div>
          </div>

          <div className="w-[280px] shrink-0 border-l border-[#e3eaf3] bg-[#f4f7fc]">
            <motion.div
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.35, delay: 0.08, ease: EASE }}
              className="group/promo flex h-full flex-col p-4"
            >
              <div className="relative h-[150px] shrink-0 overflow-hidden rounded-[14px]">
                <Image
                  src={promo.image}
                  alt=""
                  fill
                  sizes="248px"
                  className="object-cover transition-transform duration-500 group-hover/promo:scale-105"
                />
                <span className="absolute bottom-2.5 left-2.5 rounded-full bg-white/95 px-2.5 py-1 font-[family-name:var(--font-jetbrains)] text-[10px] uppercase tracking-[0.1em] text-[#0b7f87]">
                  {promo.badge}
                </span>
              </div>
              <p className="mt-3 font-[family-name:var(--font-bricolage)] text-[16.5px] font-bold leading-[1.2]">
                {promo.title}
              </p>
              <p className="mt-1.5 mb-3 text-[12.5px] leading-[1.5] text-[#56657a]">
                {promo.desc}
              </p>
              <Link
                href={promo.href}
                onClick={onClose}
                className="mt-auto flex items-center justify-center gap-2 rounded-[10px] bg-[#0a1020] px-4 py-2.5 text-[13.5px] font-bold text-white transition-colors hover:bg-[#1b2740]"
              >
                {promo.cta}
                <ArrowRight
                  className="h-3.5 w-3.5 transition-transform group-hover/promo:translate-x-1"
                  aria-hidden
                />
              </Link>
            </motion.div>
          </div>
        </div>
      </motion.div>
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
              <li className="px-5 py-2 text-sm text-slate-300">No matching pages</li>
            )}
            {results.map((page) => (
              <li key={page.href}>
                <Link
                  href={page.href}
                  onClick={onClose}
                  className="block rounded-lg px-5 py-2 text-sm text-white hover:bg-white/10"
                >
                  {page.label}
                  {page.desc && <span className="ml-3 text-slate-400">{page.desc}</span>}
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
  const [fromHeight, setFromHeight] = useState<number | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const showMenu = (label: string) => {
    if (label === openMenu) return;
    setFromHeight(openMenu ? (panelRef.current?.offsetHeight ?? null) : null);
    setOpenMenu(label);
  };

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

  // On desktop the 36px utility bar scrolls away and the 68px main bar sticks.
  return (
    <MotionConfig reducedMotion="user">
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

        <div className="relative mx-auto flex h-[68px] max-w-[1536px] items-center justify-between px-5 xl:grid xl:grid-cols-[1fr_auto_1fr] xl:px-8">
          <Link
            href="/"
            onClick={closeAll}
            className="flex shrink-0 items-center justify-self-start rounded-xl bg-white px-2 py-2"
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

          <div className="hidden items-center xl:flex">
            {NAV_ITEMS.map((nav) => {
              const open = openMenu === nav.label;
              return (
                <div
                  key={nav.label}
                  className="flex h-[68px] items-center px-2 text-sm 2xl:px-3.5 2xl:text-[15px]"
                  onMouseEnter={() => nav.menu && showMenu(nav.label)}
                  onMouseLeave={() => nav.menu && setOpenMenu(null)}
                >
                  <Link
                    href={nav.href}
                    onClick={closeAll}
                    className="whitespace-nowrap transition-colors hover:text-[#22d3ee]"
                  >
                    {nav.label}
                  </Link>
                  {nav.menu && (
                    <button
                      type="button"
                      onClick={() => (open ? setOpenMenu(null) : showMenu(nav.label))}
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
                  <AnimatePresence custom={openMenu !== null}>
                    {open && nav.menu && (
                      <DropdownMenu
                        label={nav.label}
                        href={nav.href}
                        menu={nav.menu}
                        fromHeight={fromHeight}
                        panelRef={panelRef}
                        onClose={closeAll}
                      />
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 justify-self-end sm:gap-3">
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
              nav.menu ? (
                <details key={nav.label} className="group border-b border-white/10">
                  <summary className="flex cursor-pointer list-none items-center justify-between py-3.5 text-[15px] font-medium [&::-webkit-details-marker]:hidden">
                    {nav.label}
                    <ChevronDown
                      className="h-4 w-4 transition-transform group-open:rotate-180"
                      aria-hidden
                    />
                  </summary>
                  <div className="grid gap-1 pb-3 pl-4">
                    {nav.menu.items.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={closeAll}
                        className="py-2 text-sm text-slate-300"
                      >
                        {item.label}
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
              <Link
                href={LOGIN_URL}
                className="rounded-full border border-white/40 px-6 py-3"
              >
                Sign In
              </Link>
              <Link href={SIGNUP_URL} className="py-2 text-[#22d3ee]">
                Get Started
              </Link>
            </div>
          </div>
        )}
      </nav>
    </MotionConfig>
  );
}
