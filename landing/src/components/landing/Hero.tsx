import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  ChartNoAxesColumnIncreasing,
  CircleCheck,
  ClipboardCheck,
  Database,
  Play,
  ShieldCheck,
} from "lucide-react";

const CAPABILITIES = [
  { lines: ["AI Agent", "Workflows"], icon: Bot },
  { lines: ["Approval", "Controls"], icon: ShieldCheck },
  { lines: ["Budget", "Authority"], icon: Database },
  { lines: ["ROI", "Evidence"], icon: ChartNoAxesColumnIncreasing },
  { lines: ["Audit-Ready", "Governance"], icon: ClipboardCheck },
];

const TRUST_POINTS = [
  ["AI with", "Human Oversight"],
  ["Policy-Bound", "Execution"],
  ["Financial", "Accountability"],
  ["Measurable", "ROI"],
  ["Audit-Ready", "Evidence"],
];

export default function Hero() {
  return (
    <section className="relative isolate overflow-hidden bg-[#06173d] bg-[radial-gradient(ellipse_at_22%_45%,#0b2a6e_0%,transparent_50%),radial-gradient(ellipse_at_90%_55%,#0b2c65_0%,transparent_50%)] font-[family-name:var(--font-jakarta)] text-white">
      <div className="mx-auto w-full max-w-[1536px] px-5 pt-12 pb-32 sm:px-8 sm:pb-36 lg:px-12 lg:pt-16 xl:pb-6">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,43fr)_minmax(0,55fr)] lg:gap-10 xl:gap-16">
          <div>
            <p className="mb-6 inline-flex rounded-full border border-[#22d3ee]/70 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#22d3ee] sm:text-xs xl:text-[13px]">
              Governed Agentic Marketing Operating System
            </p>

            <h1 className="mb-5 max-w-[600px] text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl xl:text-[55px]">
              Run marketing with AI speed. Keep{" "}
              <span className="text-[#22d3ee]">financial control.</span>
            </h1>

            <p className="mb-6 max-w-[600px] text-base font-light leading-relaxed text-slate-200 xl:text-lg xl:leading-snug">
              Plan, execute, approve, and optimize campaigns in one governed
              operating system—with policy-bound AI agents, clear budget
              oversight, and audit-ready ROI evidence.
            </p>

            <div className="mb-7 flex flex-wrap gap-3 sm:gap-5">
              <Link
                href="/request-demo"
                className="inline-flex items-center gap-3 rounded-full bg-[#22d3ee] px-5 py-3 font-medium text-[#06142f] shadow-[0_0_18px_rgba(34,211,238,0.4)] transition-colors hover:bg-[#67e8f9]"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden />
                Request a Demo
              </Link>
              <Link
                href="/platform"
                className="inline-flex items-center gap-3 rounded-full border border-white/80 px-5 py-3 font-medium transition-colors hover:bg-white/10"
              >
                Explore the Platform
                <ArrowRight className="h-5 w-5" aria-hidden />
              </Link>
            </div>

            <ul className="grid max-w-[540px] grid-cols-3 gap-y-5 sm:grid-cols-5">
              {CAPABILITIES.map(({ lines, icon: Icon }, i) => (
                <li
                  key={lines.join(" ")}
                  className={`flex flex-col items-center gap-2 px-1 text-center text-xs leading-tight sm:border-white/20 xl:text-[13px] ${
                    i > 0 ? "sm:border-l" : ""
                  }`}
                >
                  <Icon className="h-6 w-6 text-[#22d3ee]" aria-hidden />
                  <span>
                    {lines[0]} <br />
                    {lines[1]}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <Image
            src="/images/home/executive-command-center-dashboard.webp"
            alt="ZoikoVertex Executive Command Center dashboard showing campaigns, spend, ROI, approval rate, and governance controls"
            width={762}
            height={442}
            sizes="(min-width: 1536px) 780px, (min-width: 1024px) 53vw, 92vw"
            quality={75}
            className="mx-auto h-auto w-full max-w-[780px] drop-shadow-[0_0_22px_rgba(20,130,230,0.6)]"
            priority
          />
        </div>

        <div className="relative z-10 mt-12 flex flex-col gap-6 lg:mt-14 xl:flex-row xl:items-center xl:pr-[395px]">
          <p className="shrink-0 border-l-4 border-[#22d3ee] pl-5 text-xs font-semibold uppercase leading-relaxed tracking-[0.15em] xl:text-[13px]">
            Trusted by <br />
            growing brands <br />
            and enterprises
          </p>
          <ul className="grid flex-1 grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 xl:flex xl:justify-between xl:gap-2">
            {TRUST_POINTS.map((lines) => (
              <li
                key={lines.join(" ")}
                className="flex items-center gap-2.5 text-xs leading-tight xl:border-l xl:border-white/20 xl:pl-3 2xl:text-[13px]"
              >
                <CircleCheck
                  className="h-6 w-6 shrink-0 stroke-[1.5] text-[#22d3ee]"
                  aria-hidden
                />
                <span>
                  {lines[0]} <br />
                  {lines[1]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <Image
        src="/images/home/global-network-globe.webp"
        alt=""
        width={447}
        height={155}
        className="pointer-events-none absolute bottom-0 right-0 -z-10 h-auto w-[300px] sm:w-[360px] lg:w-[300px] xl:w-[447px]"
      />
    </section>
  );
}
