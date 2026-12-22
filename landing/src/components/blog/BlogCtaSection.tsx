import Link from "next/link";

export default function BlogCtaSection() {
  return (
    <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0B1626] to-[#070E18] p-8 sm:p-10">
      <h2 className="text-2xl font-bold mb-3">
        See governed AI marketing automation in action.
      </h2>
      <p className="text-slate-400 leading-relaxed mb-6 max-w-xl">
        Walk through a governed workflow from brief to approval to evidence,
        configured around your brands and approval model.
      </p>
      <div className="flex flex-col sm:flex-row gap-3">
        <Link
          href="/request-demo"
          className="px-6 py-3.5 rounded-xl bg-gradient-to-r from-[#20E7F2] to-[#00C8F0] text-slate-950 font-bold text-sm text-center shadow-[0_0_25px_rgba(0,229,255,0.35)] hover:opacity-95 transition-opacity"
        >
          Request a Demo
        </Link>
        <Link
          href="/platform"
          className="px-6 py-3.5 rounded-xl border border-slate-700 bg-[#070E18]/80 text-slate-200 font-bold text-sm text-center hover:bg-[#131C2B] transition-colors"
        >
          Explore the Platform
        </Link>
      </div>
    </section>
  );
}
