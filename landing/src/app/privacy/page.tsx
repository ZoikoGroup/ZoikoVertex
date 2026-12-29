"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Database,
  Settings,
  Users,
  Bot,
  ShieldCheck,
  FileKey,
  Lock,
  Globe,
  Cookie,
  FileText,
  Shield,
  ChevronRight,
} from "lucide-react";

const TOC = [
  { id: "scope", title: "Scope and who we are" },
  { id: "information-collect", title: "Personal information we collect" },
  { id: "customer-content", title: "Customer content and administrator access" },
  { id: "ai-workflow", title: "AI-assisted workflow data and automated execution" },
  { id: "how-we-use", title: "How we use personal information" },
  { id: "legal-bases", title: "Legal bases for processing (EEA and UK)" },
  { id: "cookies", title: "Cookies and similar technologies" },
  { id: "how-we-share", title: "When we disclose personal information" },
  { id: "international", title: "International processing and data transfers" },
  { id: "retention", title: "How long we retain information" },
  { id: "security", title: "How we protect information" },
  { id: "your-rights", title: "Your privacy rights and choices" },
  { id: "ccpa", title: "California and other U.S. state privacy rights" },
  { id: "children", title: "Children’s privacy" },
  { id: "enterprise-dpa", title: "Enterprise customers and DPA" },
  { id: "changes", title: "Changes to this Privacy Policy" },
  { id: "contact", title: "Contact us" },
];

const GLANCE = [
  {
    icon: Database,
    label: "WHAT WE COLLECT",
    iconBg: "bg-blue-100 text-blue-600",
    text: "Contact and account details, device and usage information, support inquiries, subscription records, and information you submit. Customer workspaces may also contain campaigns, creative assets, AI prompts and outputs, integration data, and audit records.",
  },
  {
    icon: Settings,
    label: "HOW WE USE IT",
    iconBg: "bg-green-100 text-green-600",
    text: "We use information to operate and secure ZoikoVertex, manage accounts and billing, support governed marketing workflows, provide assistance, maintain evidence records, and meet legal obligations. Optional analytics and marketing uses are subject to applicable choices.",
  },
  {
    icon: Users,
    label: "CUSTOMER CONTROL",
    iconBg: "bg-orange-100 text-orange-600",
    text: "Your organization controls its workspace content and may configure users, roles, permissions, approvals, integrations, and available retention settings. Authorized administrators can access relevant workspace records under their organization’s policies.",
  },
  {
    icon: Bot,
    label: "AI-ASSISTED WORKFLOWS",
    iconBg: "bg-purple-100 text-purple-600",
    text: "When enabled, AI features process the prompts, assets, campaign instructions, and business context needed for the requested task. Actions and approvals may be recorded for governance. Provider, training, and retention terms are explained in the policy and applicable DPA.",
  },
  {
    icon: ShieldCheck,
    label: "YOUR PRIVACY RIGHTS",
    iconBg: "bg-amber-100 text-amber-600",
    text: "Depending on the law that applies, you may ask to access, correct, delete, or receive personal information, or object to or limit certain uses. Contact our privacy team; if your data is controlled by a customer, we will help identify the appropriate request route.",
  },
  {
    icon: FileKey,
    label: "ENTERPRISE CUSTOMERS",
    iconBg: "bg-emerald-100 text-emerald-600",
    text: "ZoikoVertex generally acts as a processor or service provider for personal information supplied by business customers. Customer instructions, security commitments, subprocessors, transfers, and deletion obligations are addressed through the agreement and DPA.",
  },
];

/* ── Sub-components ─────────────────────────────────────────────── */
function Badge({ label, variant }: { label: string; variant: string }) {
  const styles: Record<string, string> = {
    gray: "border-gray-300 text-gray-500 bg-gray-50",
    amber: "border-amber-300 text-amber-700 bg-amber-50",
    purple: "border-purple-300 text-purple-700 bg-purple-50",
    blue: "border-blue-300 text-blue-700 bg-blue-50",
    indigo: "border-indigo-300 text-indigo-700 bg-indigo-50",
    green: "border-green-300 text-green-700 bg-green-50",
    orange: "border-orange-300 text-orange-700 bg-orange-50",
  };
  return (
    <span
      className={`sm:ml-2.5 inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border tracking-wide ${styles[variant] ?? styles.gray}`}
    >
      {label}
    </span>
  );
}

function SectionLabel({ num }: { num: number }) {
  return (
    <p className="text-[9px] font-mono font-bold uppercase tracking-[0.22em] text-gray-400 mb-2">
      Section {String(num).padStart(2, "0")}
    </p>
  );
}

function SectionHeading({
  id,
  title,
  badge,
}: {
  id: string;
  title: string;
  badge?: { label: string; variant: string };
}) {
  return (
    <h2
      id={id}
      className="text-[19px] sm:text-[22px] font-black text-gray-900 tracking-tight flex items-center flex-wrap gap-2 sm:gap-1 scroll-mt-24"
    >
      {title}
      {badge && <Badge label={badge.label} variant={badge.variant} />}
    </h2>
  );
}

function DataTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: (string | React.ReactNode)[][];
}) {
  return (
    <>
      {/* Phones: cards */}
      <div className="mt-4 space-y-3 md:hidden">
        {rows.map((row, i) => (
          <dl
            key={i}
            className="rounded-xl border border-gray-100 p-4 space-y-3"
          >
            {row.map((cell, j) => (
              <div key={j}>
                <dt className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1">
                  {headers[j]}
                </dt>
                <dd
                  className={`text-[13px] leading-relaxed ${j === 0 ? "font-semibold text-gray-900" : "text-gray-700"}`}
                >
                  {cell}
                </dd>
              </div>
            ))}
          </dl>
        ))}
      </div>

      {/* Tablets and up: table */}
      <div className="mt-4 hidden md:block overflow-x-auto rounded-xl border border-gray-100">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[#0d1424]">
              {headers.map((h) => (
                <th
                  key={h}
                  className="px-3 xl:px-4 py-3.5 text-left text-[10px] font-bold uppercase tracking-widest text-white/50"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={i}
                className="border-t border-gray-100 hover:bg-gray-50/50 transition-colors"
              >
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className={`px-3 xl:px-4 py-3.5 text-[13px] leading-relaxed align-top ${j === 0 ? "font-medium text-gray-800" : "text-gray-700"}`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const PRIVACY_EMAIL = "privacy@zoikovertex.com";
const PRIVACY_REQUEST_HREF = `mailto:${PRIVACY_EMAIL}?subject=Privacy%20Rights%20Request`;
const LINK_CLASS =
  "font-medium text-[#0b7480] underline underline-offset-2 break-words";

function PrivacyEmail() {
  return (
    <a href={`mailto:${PRIVACY_EMAIL}`} className={LINK_CLASS}>
      {PRIVACY_EMAIL}
    </a>
  );
}

/* Shows the canonical public URL while navigating within the site */
function PageLink({ href }: { href: string }) {
  return (
    <Link href={href} className={LINK_CLASS}>
      https://www.zoikovertex.com{href}
    </Link>
  );
}

function Divider() {
  return <hr className="my-8 sm:my-10 border-gray-100" />;
}
function Body({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-3 text-[14px] sm:text-[14.5px] text-gray-700 leading-[1.75]">
      {children}
    </p>
  );
}

const FAQ_ITEMS = [
  {
    q: "What personal information does ZoikoVertex collect?",
    a: "Depending on how you use ZoikoVertex, we collect account and contact details, workspace and campaign content, integration data, technical and security data, transaction and support records, and website and candidate information. See Section 2 for the full category table.",
  },
  {
    q: "How does ZoikoVertex use personal information?",
    a: "To provide, administer, protect, troubleshoot, and improve ZoikoVertex; manage accounts, permissions, subscriptions, and payments; carry out customer-authorized workflows and integrations; provide support; prevent fraud and security incidents; and meet legal obligations. See Section 5.",
  },
  {
    q: "Does ZoikoVertex use AI with customer content?",
    a: "When you or your organization enable AI-assisted features, relevant instructions, prompts, uploaded assets, context, and generated outputs may be processed to provide the requested function. Approved third-party AI model providers may be used for particular features. See Section 4, including our policy on model training.",
  },
  {
    q: "Does ZoikoVertex sell or share personal information?",
    a: "We do not exchange personal information for money as a standalone data-broker activity. Certain marketing or advertising disclosures may nonetheless be considered a “sale,” “sharing,” or targeted advertising under particular U.S. state laws. See Sections 8 and 13 for your rights and opt-out choices.",
  },
  {
    q: "Can users manage cookies?",
    a: "Yes. You can review or change your preferences for Analytics, Personalization, Marketing, and Integrations on the Cookie Preferences page. Strictly Necessary cookies support essential service operations. See Section 7.",
  },
  {
    q: "How long does ZoikoVertex retain personal information?",
    a: "Retention varies by data type, contract, and legal requirements. Baselines include the account or subscription term for active account records, generally at least 12 months for governance records, typically up to 3 years for support correspondence, and generally 7 years for billing records. See Section 10.",
  },
  {
    q: "Can users request access, deletion, or correction?",
    a: `Yes. Depending on your location and the law that applies, you may have rights to access, correct, delete, or receive your personal information, or to restrict or object to processing. Submit requests to ${PRIVACY_EMAIL}. We respond within the period required by applicable law. See Section 12.`,
  },
  {
    q: "How does the Privacy Policy relate to the Data Processing Addendum?",
    a: "This Privacy Policy describes how we handle personal information, including for our own website, sales, account administration, security, and billing. Where Zoiko Tech processes personal information in a customer’s workspace on that customer’s behalf, the customer agreement and DPA apply. See Section 15.",
  },
];

function FaqSection() {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  return (
    <div className="mt-2">
      <p className="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-1">
        FAQ
      </p>
      <h3 className="text-[18px] sm:text-[20px] font-black text-gray-900 mb-1">
        Frequently Asked Privacy Questions
      </h3>
      <p className="text-[13.5px] text-gray-500 mb-5">
        Quick answers for the most common questions about ZoikoVertex data
        privacy.
      </p>
      <div className="border border-gray-100 rounded-xl overflow-hidden">
        {FAQ_ITEMS.map(({ q, a }, i) => (
          <div key={q} className="border-b border-gray-100 last:border-b-0">
            <button
              type="button"
              aria-expanded={openIdx === i}
              onClick={() => setOpenIdx(openIdx === i ? null : i)}
              className="w-full flex items-center justify-between px-4 sm:px-5 py-4 text-left hover:bg-gray-50/60 transition-colors"
            >
              <span className="text-[13.5px] font-medium text-gray-800 pr-4">
                {q}
              </span>
              <span className="text-gray-400 shrink-0 text-lg leading-none">
                {openIdx === i ? "−" : "+"}
              </span>
            </button>
            {openIdx === i && (
              <div className="px-4 sm:px-5 pb-4">
                <p className="text-[13px] text-gray-500 leading-relaxed">{a}</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PrivacyPage() {
  const [activeId, setActiveId] = useState(TOC[0].id);
  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    observerRef.current = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
            break;
          }
        }
      },
      { rootMargin: "-20% 0px -70% 0px" },
    );
    TOC.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observerRef.current!.observe(el);
    });
    return () => observerRef.current?.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-[#f5f6f8]">
      {/* ── HERO ─────────────────────────────────────────────────── */}
      <section className="bg-[#080d1a]">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-12 lg:px-12">
          <nav
            aria-label="Breadcrumb"
            className="mb-5 flex flex-wrap items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-white/25 font-[family-name:var(--font-jetbrains)]"
          >
            <span>ZoikoVertex</span>
            <ChevronRight className="h-3 w-3 shrink-0" />
            <span>Trust &amp; Legal</span>
            <ChevronRight className="h-3 w-3 shrink-0" />
            <span aria-current="page" className="text-white/60">
              Privacy Policy
            </span>
          </nav>

          <h1 className="break-words text-[clamp(1.75rem,7vw,2.75rem)] font-extrabold leading-[1.12] tracking-tight text-white font-[family-name:var(--font-bricolage)]">
            Privacy Policy
          </h1>

          <p className="mt-3 max-w-[560px] text-[13.5px] font-light leading-[1.75] text-white/40 sm:text-[14px]">
            How ZoikoVertex collects, uses, shares, and protects personal
            information — and the choices available to you.
          </p>

          <dl className="mt-8 flex flex-col gap-3 border-y border-white/[0.07] py-3 font-[family-name:var(--font-jetbrains)] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-0">
            {[
              { label: "Effective", value: "December 29, 2026" },
              { label: "Last updated", value: "December 29, 2026" },
              {
                label: "Entity",
                value: "Zoiko Tech Inc. (a Zoiko Group company)",
              },
              {
                label: "Privacy contact",
                value: (
                  <a
                    href={`mailto:${PRIVACY_EMAIL}`}
                    className="hover:text-white hover:underline"
                  >
                    {PRIVACY_EMAIL}
                  </a>
                ),
              },
            ].map((m) => (
              <div
                key={m.label}
                className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:border-l sm:border-white/10 sm:px-6 sm:first:border-l-0 sm:first:pl-0"
              >
                <dt className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-white/25">
                  {m.label}
                </dt>
                <dd className="min-w-0 break-words text-[11.5px] font-medium text-white/60">
                  {m.value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-5 flex flex-col items-stretch gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <a
              href={PRIVACY_REQUEST_HREF}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[#20E7F2] px-6 py-2.5 text-[13px] font-bold text-[#06090F] transition-colors hover:bg-[#1CD0DA]"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
              Submit a Privacy Request
            </a>
            <Link
              href="/cookie-preferences"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-white/10 px-6 py-2.5 text-[13px] font-medium text-white/55 transition-colors hover:bg-[#142036]"
            >
              <Cookie className="h-3.5 w-3.5 shrink-0" />
              Manage Cookie Preferences
            </Link>
          </div>
        </div>

        {/* Public trust statement */}
        <div role="note" className="bg-[#0b1a26]">
          <div className="mx-auto flex max-w-7xl items-start gap-3 px-4 py-4 sm:px-6 lg:px-12">
            <ShieldCheck
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-[#20E7F2]"
            />
            <p className="min-w-0 text-[13px] leading-[1.7] text-white/70">
              <strong className="font-bold text-[#20E7F2]">
                Privacy, with clarity.
              </strong>{" "}
              Your privacy matters. This policy explains what personal
              information we process, why we use it, when it may be shared, and
              how you can exercise your privacy rights.
            </p>
          </div>
        </div>
      </section>

      {/* ── PRIVACY AT A GLANCE ──────────────────────────────────── */}
      <section className="bg-[#eef0f4] py-10 sm:py-14 px-4 sm:px-6 lg:px-12">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-start justify-between mb-3">
            <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#20E7F2]">
              Privacy at a Glance
            </p>
            <div className="w-9 h-9 rounded-xl bg-[#0d1424] border border-white/10 flex items-center justify-center shrink-0 ml-4">
              <Shield className="w-4 h-4 text-[#20E7F2]" />
            </div>
          </div>
          <h2 className="text-[clamp(1.8rem,4vw,2.6rem)] font-black text-gray-900 tracking-tight leading-tight mb-2">
            Plain English, first.
          </h2>
          <p className="text-[14px] text-gray-500 max-w-[560px] mb-8 sm:mb-10 leading-relaxed">
            Six things you should know about how ZoikoVertex handles your
            information — before reading the full policy.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {GLANCE.map(({ icon: Icon, label, iconBg, text }) => (
              <div
                key={label}
                className="bg-white rounded-2xl p-4 sm:p-5 shadow-sm border border-white/80 flex items-start gap-3 sm:gap-4"
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-1.5">
                    {label}
                  </p>
                  <p className="text-[13px] text-gray-600 leading-relaxed">
                    {text}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── MAIN: SIDEBAR + CONTENT ──────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-12 py-6 sm:py-12">
        <div className="flex gap-8 xl:gap-12 items-start">
          {/* LEFT — sticky TOC (desktop only) */}
          <aside className="hidden lg:block w-52 shrink-0 sticky top-[88px] max-h-[calc(100vh-104px)] overflow-y-auto">
            <p className="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-4">
              Contents
            </p>
            <nav className="space-y-0.5">
              {TOC.map((item, i) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className={`flex items-start gap-2.5 px-2.5 py-1.5 rounded-lg text-[11.5px] transition-colors leading-snug ${activeId === item.id ? "text-[#0d8d9a] font-semibold bg-[#20E7F2]/10" : "text-gray-400 hover:text-gray-700 hover:bg-gray-100"}`}
                >
                  <span
                    className={`text-[10px] font-mono shrink-0 mt-0.5 ${activeId === item.id ? "text-[#20E7F2]" : "text-gray-300"}`}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  {item.title}
                </a>
              ))}
            </nav>
          </aside>

          {/* RIGHT — content */}
          <main className="flex-1 min-w-0 break-words bg-white rounded-2xl shadow-sm border border-gray-100 px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
            {/* Mobile and tablet TOC */}
            <details className="lg:hidden mb-8 rounded-xl border border-gray-200 bg-gray-50">
              <summary className="cursor-pointer px-4 py-3 text-[13px] font-bold text-gray-800">
                Contents
              </summary>
              <nav className="grid sm:grid-cols-2 gap-1 px-2 pb-3">
                {TOC.map((item, i) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    onClick={(e) =>
                      e.currentTarget
                        .closest("details")
                        ?.removeAttribute("open")
                    }
                    className={`flex gap-2.5 px-2.5 py-2 rounded-lg text-[13px] ${activeId === item.id ? "text-[#0d8d9a] font-semibold bg-[#20E7F2]/10" : "text-gray-600"}`}
                  >
                    <span className="font-mono text-[11px] text-gray-400">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    {item.title}
                  </a>
                ))}
              </nav>
            </details>

            {/* 1 */}
            <SectionLabel num={1} />
            <SectionHeading
              id="scope"
              title="Scope of this Privacy Policy and who we are"
              badge={{ label: "All users", variant: "gray" }}
            />
            <Body>
              ZoikoVertex is a governed, AI-assisted marketing operations
              platform operated by Zoiko Tech Inc. (“Zoiko Tech,” “ZoikoVertex,”
              “we,” “us,” or “our”), a Zoiko Group company. This Privacy Policy
              applies to personal information we process when you visit our
              website, request a demonstration, communicate with our sales or
              support teams, create or use a ZoikoVertex account, interact with
              an integration, or participate in our business and recruiting
              activities.
            </Body>
            <Body>
              Zoiko Tech Inc. is headquartered at 1401 21st Street, Suite R,
              Sacramento, CA 95811, United States. The Zoiko Group European
              headquarters is at 167–169 Great Portland Street, 5th Floor,
              London W1W 5PF, United Kingdom. The London office is not
              identified in this policy as an appointed representative in the
              European Union.
            </Body>
            <Body>
              We generally determine the purposes and means of processing for
              our own website, sales, account administration, security, billing,
              and corporate activities. Where an organization controls content
              and personal information in its ZoikoVertex workspace, the
              organization generally acts as controller or business, and Zoiko
              Tech acts as processor or service provider under the applicable
              customer agreement and Data Processing Addendum (DPA). Specific
              roles depend on the activity and contract.
            </Body>

            <Divider />

            {/* 2 */}
            <SectionLabel num={2} />
            <SectionHeading
              id="information-collect"
              title="Personal information we collect"
              badge={{ label: "Data categories", variant: "blue" }}
            />
            <Body>
              Depending on how you use ZoikoVertex, we collect information from
              you, the organization that invites you, your device or browser,
              and customer-authorized integrations. We do not collect every
              category from every person.
            </Body>
            <DataTable
              headers={["CATEGORY", "EXAMPLES AND SOURCE"]}
              rows={[
                [
                  "Accounts and contact",
                  "Name, work email, company, job title, user role, account credentials or authentication records, support and demo contact details; from you or your organization.",
                ],
                [
                  "Workspace and campaigns",
                  "Posts, drafts, creative assets, brand guidance, campaign plans, comments, approvals, publishing instructions, metrics, AI prompts and outputs; from authorized users.",
                ],
                [
                  "Integrations",
                  "Social channel identifiers, connection scope and permission records, publishing references, external object IDs, authorization and sync metadata; through authorized connections.",
                ],
                [
                  "Technical and security",
                  "IP address, browser/device, session data, approximate location inferred from IP, event timestamps, access logs, diagnostic and security events; collected through service operation.",
                ],
                [
                  "Transactions and support",
                  "Plan, billing contact, invoices and payment status; support tickets, correspondence, diagnostic attachments and customer communications.",
                ],
                [
                  "Website and candidates",
                  "Cookie choices, referral data and browsing interactions; resumes and interview information when you apply for a position.",
                ],
              ]}
            />
            <Body>
              Do not include sensitive personal information, regulated health
              information, payment card numbers, children’s information, or
              other special-category data in prompts or campaign material unless
              the relevant service and customer agreement expressly support it
              and lawful safeguards are in place. Customer-controlled content
              may nonetheless contain personal information provided by the
              customer.
            </Body>

            <Divider />

            {/* 3 */}
            <SectionLabel num={3} />
            <SectionHeading
              id="customer-content"
              title="Customer content and administrator access"
              badge={{ label: "Enterprise", variant: "amber" }}
            />
            <Body>
              Authorized customer users may create, review, approve, schedule,
              publish, monitor, or audit marketing workflows. This can generate
              drafts, version history, campaign evidence, approval records,
              activity logs, integration events, and performance data. Your
              organization may control which users have access, how approvals
              work, which integrations are enabled, and which retention settings
              are available.
            </Body>
            <Body>
              Workspace administrators and authorized reviewers may be able to
              view user activity and customer content within the boundaries of
              their assigned roles. Individuals whose information appears in
              customer-managed content should ordinarily contact the
              organization that controls that content first. We assist that
              organization as required by its agreement and applicable law.
            </Body>

            <Divider />

            {/* 4 */}
            <SectionLabel num={4} />
            <SectionHeading
              id="ai-workflow"
              title="AI-assisted workflow data and automated execution"
              badge={{ label: "AI", variant: "purple" }}
            />
            <Body>
              ZoikoVertex offers AI-assisted features for planning, copywriting,
              images, video and reel workflows, campaign analysis, optimization,
              and governed execution. When you or your organization enable such
              features, relevant instructions, prompts, uploaded assets,
              context, and generated outputs may be processed to provide the
              requested function. Some of this material, together with model,
              action, approval, and policy-check metadata, may form part of the
              workspace’s audit and evidence records.
            </Body>
            <Body>
              Our platform may use approved third-party AI model providers to
              process data for particular features. The relevant providers,
              processing locations, purposes, and safeguards are governed by the
              current subprocessor information and customer terms. Customer
              content and prompts must not be used to train general-purpose AI
              models except where a customer has expressly authorized that
              separate use and it is lawful; this is the ZoikoVertex operating
              policy to be enforced by the applicable provider terms and
              technical configuration.
            </Body>
            <Body>
              Governed automation may run within limits an authorized person has
              approved in advance. Activities requiring approval or escalation
              under the customer’s rules are routed for human decision.
              Model-generated recommendations are not, by themselves, authority
              to bypass policy, financial limits, or applicable law. The
              services and controls actually available depend on your plan,
              workspace configuration, and release status.
            </Body>

            <Divider />

            {/* 5 */}
            <SectionLabel num={5} />
            <SectionHeading
              id="how-we-use"
              title="How we use personal information"
              badge={{ label: "Purposes", variant: "blue" }}
            />
            <Body>
              We use personal information to provide, administer, protect,
              troubleshoot, and improve ZoikoVertex; create accounts and manage
              permissions; carry out customer-authorized campaign workflows and
              integrations; deliver sales, support, and service communications;
              manage subscriptions, payments, and records; measure service
              performance; prevent fraud and security incidents; investigate
              misuse; enforce our agreements; meet legal and regulatory
              requirements; and, where applicable, manage job applications.
            </Body>
            <Body>
              Where optional analytics, personalization, or direct marketing
              technologies are used, we respect applicable consent, opt-out, and
              communication preferences. We do not use an organization’s
              workspace content for unrelated advertising purposes merely
              because it is processed through the platform.
            </Body>

            <Divider />

            {/* 6 */}
            <SectionLabel num={6} />
            <SectionHeading
              id="legal-bases"
              title="Legal bases for processing (EEA and UK)"
              badge={{ label: "GDPR", variant: "gray" }}
            />
            <Body>
              Where EU or UK data protection law applies, our legal bases depend
              on the activity: contract performance or steps requested before
              entering a contract (account management and service delivery);
              legitimate interests, balanced against individual rights
              (security, service integrity, business communications, and
              appropriate improvement); legal obligation (tax, compliance,
              regulatory requirements); and consent where required (certain
              cookies, electronic marketing, and optional processing). Some
              processing may involve establishing, exercising, or defending
              legal claims. You can request further information about the
              relevant basis for a particular activity.
            </Body>

            <Divider />

            {/* 7 */}
            <SectionLabel num={7} />
            <SectionHeading
              id="cookies"
              title="Cookies and similar technologies"
              badge={{ label: "Manage anytime", variant: "amber" }}
            />
            <Body>
              We use cookies and similar storage or access technologies to
              enable essential service operations and, where configured and
              permitted, to analyze usage, remember preferences, support
              marketing measurement, and provide embedded integrations. The
              published Cookie Preferences center describes five categories:
              Strictly Necessary, Analytics, Personalization, Marketing, and
              Integrations. Except for strictly necessary functions, your
              choices should be available through the consent center where
              required by law.
            </Body>
            <Body>
              You can review or change your preferences at{" "}
              <PageLink href="/cookie-preferences" />. Marketing and other
              nonessential technologies must not be deployed before legally
              required consent is obtained. Where applicable, opt-outs and
              recognized browser preference signals must also be honored. The
              separate cookie disclosure should identify the actual technology,
              provider, purpose, and retention period for each implemented
              cookie or similar technology.
            </Body>
            <div className="mt-5">
              <Link
                href="/cookie-preferences"
                className="flex sm:inline-flex w-full sm:w-auto items-center justify-center gap-2 bg-[#20E7F2] text-[#080d1a] font-bold px-6 py-3 rounded-full text-[13px] hover:bg-[#20E7F2]/90 transition-colors cursor-pointer"
              >
                <Cookie className="w-4 h-4 shrink-0" />
                Manage Cookie Preferences
              </Link>
            </div>

            <Divider />

            {/* 8 */}
            <SectionLabel num={8} />
            <SectionHeading
              id="how-we-share"
              title="When we disclose personal information"
              badge={{ label: "Disclosure", variant: "indigo" }}
            />
            <Body>
              We may disclose information to vendors who provide hosting,
              database, security, authentication, analytics, communications,
              billing, customer support, integration, and AI processing
              services; to customer-approved social media channels and connected
              applications; to authorized administrators within your
              organization; to Zoiko Group companies for legitimate, disclosed
              operational purposes; and to professional advisors, regulators,
              law enforcement, or transaction counterparties where lawfully
              required or appropriate. Service providers must be subject to
              applicable confidentiality, security, and data protection
              obligations.
            </Body>
            <Body>
              We do not exchange personal information for money as a standalone
              data-broker activity. Certain marketing or advertising disclosures
              may nonetheless be considered a “sale,” “sharing,” or targeted
              advertising under particular U.S. state laws. Where these laws
              apply, the corresponding rights and opt-out mechanisms must be
              honored, regardless of whether money changes hands.
            </Body>

            <Divider />

            {/* 9 */}
            <SectionLabel num={9} />
            <SectionHeading
              id="international"
              title="International processing and data transfers"
              badge={{ label: "Cross-border", variant: "blue" }}
            />
            <Body>
              Zoiko Tech operates from the United States and serves customers in
              multiple regions. Information may be processed in the United
              States and in other countries where authorized providers or
              support operations are located. Processing locations depend on the
              service, configuration, and contractual commitments. A regional
              headquarters address does not itself establish the location of
              customer data storage.
            </Body>
            <Body>
              Where restricted international transfers occur, we apply a lawful
              transfer mechanism and appropriate safeguards, which may include
              recognized adequacy decisions, EU Standard Contractual Clauses,
              and UK transfer instruments, depending on the origin and
              destination. Enterprise customers may request transfer
              documentation and permitted regional configurations through the
              privacy team and their DPA.
            </Body>

            <Divider />

            {/* 10 */}
            <SectionLabel num={10} />
            <SectionHeading
              id="retention"
              title="How long we retain information"
            />
            <Body>
              We retain information for the purpose for which it was collected
              and as needed to provide the service, comply with legal duties,
              protect security, resolve disputes, and honor customer contracts.
              Customer-configured retention, audit evidence, backups, legal
              holds, and payment or tax records may have different retention
              requirements. The following describes the intended baseline
              schedule reflected in the existing website, subject to contract
              and verified system configuration.
            </Body>
            <DataTable
              headers={["INFORMATION", "INTENDED BASELINE / EXCEPTION"]}
              rows={[
                [
                  "Active account records",
                  "For the account or subscription term, followed by the applicable account closure, deletion, backup, and legal retention workflow.",
                ],
                [
                  "Governance / audit evidence",
                  "Generally at least 12 months for platform governance records, or the period specified in the customer agreement and retention configuration.",
                ],
                [
                  "Support correspondence",
                  "Typically up to 3 years after the last interaction, unless a longer or shorter legal, operational, or contractual period applies.",
                ],
                [
                  "Billing and transaction records",
                  "Generally 7 years or another period required by applicable tax, accounting, or financial recordkeeping law.",
                ],
                [
                  "Marketing and cookie-related records",
                  "According to consent and the specific technology; generally not more than 24 months under the website’s current proposed schedule.",
                ],
                [
                  "Recruiting and candidate information",
                  "Typically up to 12 months following the last interaction unless a lawful longer period or separate notice applies.",
                ],
                [
                  "Backups, logs and legal holds",
                  "Subject to defined backup expiry and security/contractual obligations; data under legal hold is preserved while the hold applies.",
                ],
              ]}
            />
            <Body>
              You can request information about retention that applies to your
              account or data category. A deletion request may not immediately
              remove copies from backups or information we must preserve by law
              or contract. Retained information will be restricted to the
              appropriate purpose and removed when the applicable retention
              period or hold ends.
            </Body>

            <Divider />

            {/* 11 */}
            <SectionLabel num={11} />
            <SectionHeading id="security" title="How we protect information" />
            <Body>
              We use organizational and technical controls designed to protect
              information against unauthorized access, loss, misuse, and
              alteration. These include encrypted connections and storage
              protections, access controls, role-based permissions, security
              event monitoring, tenant segregation, audit logs, vendor review,
              and incident response processes, as appropriate to the
              environment. No service can guarantee absolute security. We review
              and update safeguards as risks and technologies change.
            </Body>
            <Body>
              Details of available controls and contractual assurances are
              provided in the ZoikoVertex Security materials and applicable DPA.
              References to standards or certification programs should be read
              according to their expressly stated status; pursuing a
              certification is not equivalent to being certified.
            </Body>

            <Divider />

            {/* 12 */}
            <SectionLabel num={12} />
            <SectionHeading
              id="your-rights"
              title="Your privacy rights and choices"
              badge={{ label: "Rights", variant: "green" }}
            />
            <Body>
              Depending on your location and the law that applies, you may have
              rights to access or obtain a copy of personal information; correct
              inaccurate information; request deletion; receive data
              portability; restrict or object to processing; withdraw consent;
              opt out of certain marketing uses; and lodge a complaint with a
              competent data protection authority. Some rights have exceptions,
              and certain requests require identity or authority verification.
            </Body>
            <Body>
              To exercise rights in relation to information for which Zoiko Tech
              determines the purposes of processing, email <PrivacyEmail /> or
              use the operational “
              <a href={PRIVACY_REQUEST_HREF} className={LINK_CLASS}>
                Submit a Privacy Request
              </a>
              ” route. Describe the right you wish to exercise and your
              preferred contact method. Please do not email passwords,
              government IDs, or sensitive personal information unless requested
              through a secure verification channel. We respond within the
              period required by applicable law and explain any lawful extension
              or refusal.
            </Body>
            <Body>
              For information controlled by a business customer within its
              ZoikoVertex workspace, please contact that organization first. If
              you contact us directly, we will route or support the request
              where permitted by the agreement and law. EEA residents may
              complain to their competent supervisory authority, and UK
              residents may complain to the Information Commissioner’s Office (
              <a
                href="https://ico.org.uk"
                target="_blank"
                rel="noopener noreferrer"
                className={LINK_CLASS}
              >
                ico.org.uk
              </a>
              ).
            </Body>

            <Divider />

            {/* 13 */}
            <SectionLabel num={13} />
            <SectionHeading
              id="ccpa"
              title="California and other U.S. state privacy rights"
              badge={{ label: "U.S. states", variant: "orange" }}
            />
            <Body>
              Residents of California and other states with applicable
              comprehensive privacy laws may have additional rights to know what
              personal information is collected and disclosed, access, correct,
              delete, obtain a portable copy, opt out of the sale or sharing of
              personal information or certain targeted advertising, and limit
              certain sensitive-information uses, subject to the applicable law
              and exceptions. We will not unlawfully discriminate against you
              for exercising a statutory right.
            </Body>
            <Body>
              ZoikoVertex may use analytics and advertising technologies that
              involve disclosures treated as “sharing” for cross-context
              behavioral advertising under California law or “targeted
              advertising” elsewhere. Where applicable, use the Cookie
              Preferences page to decline Marketing technologies and any
              available “Do Not Sell or Share My Personal Information” control.
              We also honor legally recognized opt-out preference signals where
              required. A request can be submitted through <PrivacyEmail />,
              including by an authorized agent where permitted and appropriately
              verified.
            </Body>
            <Body>
              The applicable U.S. state notice at collection should provide the
              specific categories of information collected, sources, purposes,
              recipients, retention criteria, sensitive-information practices,
              and applicable sale/sharing or targeted-advertising disclosures.
              If a practice is not used, the corresponding disclosure and
              control should clearly say so rather than suggesting a fictitious
              practice.
            </Body>

            <Divider />

            {/* 14 */}
            <SectionLabel num={14} />
            <SectionHeading id="children" title="Children’s privacy" />
            <Body>
              ZoikoVertex is designed for business use and is not directed to
              children under 16. We do not knowingly solicit personal
              information from children under 16. If you believe a child has
              provided information to us without appropriate authorization,
              contact <PrivacyEmail /> so we can investigate and take action
              required by law. Customers are responsible for ensuring their own
              campaigns and connected services respect applicable requirements
              for audiences that include minors.
            </Body>

            <Divider />

            {/* 15 */}
            <SectionLabel num={15} />
            <SectionHeading
              id="enterprise-dpa"
              title="Enterprise customers and Data Processing Addendum"
              badge={{ label: "DPA", variant: "indigo" }}
            />
            <Body>
              An organization using ZoikoVertex may be the controller or
              business for personal information contained in its customer
              workspace. Zoiko Tech generally processes that information as a
              processor or service provider in accordance with the customer’s
              instructions, the customer agreement, and the DPA. The DPA
              addresses processing instructions, security measures,
              subprocessors, international transfers, data rights assistance,
              security incident cooperation, and deletion and return.
            </Body>
            <Body>
              The Data Processing Addendum and enterprise privacy contact route
              are available at <PageLink href="/dpa" />. A website summary does
              not replace an executed agreement or create obligations beyond the
              legally applicable and signed documents.
            </Body>

            <Divider />

            {/* 16 */}
            <SectionLabel num={16} />
            <SectionHeading
              id="changes"
              title="Changes to this Privacy Policy"
            />
            <Body>
              We may update this Privacy Policy when our services, data
              practices, legal obligations, or customer offerings change. The
              “Last updated” date identifies the revision shown on the site. We
              will provide additional notice, and obtain consent where required,
              before implementing a material change in how personal information
              is used. Earlier published versions may be requested from the
              privacy team where available and appropriate.
            </Body>

            <Divider />

            {/* 17 */}
            <SectionLabel num={17} />
            <SectionHeading id="contact" title="Contact us" />
            <Body>
              For privacy inquiries, rights requests, data processing questions,
              or complaints, please use the following official ZoikoVertex
              contact details:
            </Body>
            <dl className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                {
                  label: "Privacy inquiries and rights requests",
                  value: <PrivacyEmail />,
                },
                {
                  label: "Legal operator",
                  value: "Zoiko Tech Inc., a Zoiko Group company",
                },
                {
                  label: "United States headquarters",
                  value:
                    "1401 21st Street, Suite R, Sacramento, CA 95811, United States",
                },
                {
                  label: "European headquarters (United Kingdom)",
                  value:
                    "167–169 Great Portland Street, 5th Floor, London W1W 5PF, United Kingdom",
                },
                {
                  label: "Privacy Policy",
                  value: <PageLink href="/privacy" />,
                },
                {
                  label: "Cookie Preferences",
                  value: <PageLink href="/cookie-preferences" />,
                },
                { label: "Enterprise DPA", value: <PageLink href="/dpa" /> },
              ].map(({ label, value }) => (
                <div
                  key={label}
                  className="min-w-0 bg-gray-50 border border-gray-100 rounded-xl p-4 sm:p-5"
                >
                  <dt className="text-[10px] font-bold uppercase tracking-[0.18em] text-gray-500 mb-2">
                    {label}
                  </dt>
                  <dd className="text-[13.5px] text-gray-700 leading-relaxed">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <Body>
              For EU/EEA-specific representative or data protection officer
              inquiries, please contact the privacy team. Any legally required
              named EU representative or DPO contact must be identified through
              the company’s formally appointed arrangements; a UK office address
              is not an EU representative by itself.
            </Body>

            <Divider />
            <FaqSection />
            <Divider />

            {/* Related Trust Pages */}
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-1">
                Related
              </p>
              <h3 className="text-[18px] sm:text-[20px] font-black text-gray-900 mb-6">
                Related Trust Pages
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {[
                  {
                    icon: Lock,
                    title: "Security",
                    desc: "Access controls, audit logs, data protection, and enterprise security review.",
                    href: "/security",
                  },
                  {
                    icon: Cookie,
                    title: "Cookie Preferences",
                    desc: "Manage cookie categories and non-essential tracking preferences.",
                    href: "/cookie-preferences",
                  },
                  {
                    icon: FileText,
                    title: "Data Processing Addendum",
                    desc: "Enterprise data processing terms for customer personal information.",
                    href: "/dpa",
                  },
                  {
                    icon: Globe,
                    title: "Responsible AI",
                    desc: "AI-assisted workflows, human oversight, and governance posture.",
                    href: "/responsible-ai",
                  },
                ].map(({ icon: Icon, title, desc, href }) => (
                  <Link
                    key={title}
                    href={href}
                    className="flex flex-col gap-3 p-4 rounded-xl border border-gray-100 sm:border-transparent hover:bg-[#20E7F2]/5 transition-colors group"
                  >
                    <div className="w-8 h-8 rounded-lg bg-[#20E7F2]/10 border border-[#20E7F2]/20 flex items-center justify-center">
                      <Icon className="w-3.5 h-3.5 text-[#0d8d9a]" />
                    </div>
                    <div>
                      <p className="text-[13px] font-bold text-gray-800 group-hover:text-[#0d8d9a] transition-colors">
                        {title}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-gray-500 leading-relaxed">
                        {desc}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
