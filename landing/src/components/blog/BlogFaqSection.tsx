import type { Faq } from "./posts";

export default function BlogFaqSection({ faqs }: { faqs: Faq[] }) {
  return (
    <section id="faq" className="scroll-mt-24 mb-14">
      <h2 className="text-2xl sm:text-[28px] font-bold leading-tight tracking-tight mb-6">
        Frequently Asked Questions
      </h2>
      <div className="space-y-3">
        {faqs.map((f, i) => (
          <details
            key={f.q}
            className="group rounded-xl border border-slate-800 bg-[#070E18]/70 open:border-cyan-900/60"
          >
            <summary className="flex cursor-pointer list-none items-start justify-between gap-4 px-5 py-4 font-semibold text-white [&::-webkit-details-marker]:hidden">
              <h3 className="text-base leading-snug">
                {i + 1}. {f.q}
              </h3>
              <span
                aria-hidden
                className="mt-0.5 text-cyan-400 text-lg leading-none transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="px-5 pb-5 text-slate-400 leading-relaxed">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
