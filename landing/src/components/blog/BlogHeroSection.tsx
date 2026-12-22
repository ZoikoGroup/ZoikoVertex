import Link from "next/link";

export default function BlogHeroSection() {
  return (
    <section className="relative w-full bg-gradient-to-b from-[#050A17] to-[#08101F] text-white overflow-hidden">
      <div className="absolute top-0 left-1/4 -translate-x-1/2 w-[800px] h-[500px] bg-cyan-950/20 blur-[180px] pointer-events-none rounded-full" />

      <div className="relative max-w-[1200px] mx-auto px-6 md:px-12 pt-14 pb-12">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 text-xs font-mono text-slate-500 mb-8"
        >
          <Link href="/" className="hover:text-slate-300 transition-colors">
            Home
          </Link>
          <span>/</span>
          <span className="text-slate-300">Blog</span>
        </nav>

        <div className="flex items-center gap-2 mb-5">
          <span className="w-4 h-[2px] bg-cyan-400" />
          <span className="text-[11px] font-mono font-bold tracking-[0.2em] text-cyan-400 uppercase">
            ZoikoVertex Blog &bull; Governed AI Marketing
          </span>
        </div>
        <h1 className="text-4xl sm:text-5xl md:text-[56px] font-bold tracking-tight leading-[1.08] mb-5">
          Insights for <span className="text-[#00E5FF]">governed</span>{" "}
          marketing operations.
        </h1>
        <p className="text-slate-400 text-base leading-relaxed max-w-2xl">
          Practical thinking on AI marketing automation, agentic workflows,
          governance, multi-brand execution, and measurable marketing ROI.
        </p>
      </div>
    </section>
  );
}
