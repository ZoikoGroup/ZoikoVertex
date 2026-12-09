import Link from "next/link";
import type { Post } from "./posts";
import BlogTableOfContents from "./BlogTableOfContents";
import BlogContentBlock from "./BlogContentBlock";
import BlogFaqSection from "./BlogFaqSection";
import BlogCtaSection from "./BlogCtaSection";

export default function BlogArticleSection({ post }: { post: Post }) {
  return (
    <section className="w-full bg-[#08101F] text-white">
      <div className="max-w-[1200px] mx-auto px-6 md:px-12 py-14 grid lg:grid-cols-[260px_minmax(0,1fr)] gap-12">
        <aside className="hidden lg:block">
          <BlogTableOfContents post={post} />
        </aside>

        <article className="min-w-0 max-w-3xl text-[16px] sm:text-[17px]">
          <div
            id="quick-summary"
            className="scroll-mt-24 rounded-2xl border border-cyan-900/60 bg-cyan-950/20 p-6 sm:p-8 mb-14"
          >
            <h2 className="text-[11px] font-mono font-bold tracking-[0.2em] text-cyan-400 uppercase mb-4">
              Quick Summary
            </h2>
            {post.summary.map((para, i) => (
              <p
                key={i}
                className="text-slate-200 leading-[1.8] mb-4 last:mb-0"
              >
                {para}
              </p>
            ))}
          </div>

          {post.sections.map((s) => (
            <div key={s.id} id={s.id} className="scroll-mt-24 mb-14">
              <h2 className="text-2xl sm:text-[28px] font-bold leading-tight tracking-tight mb-5">
                {s.heading}
              </h2>
              {s.answer && (
                <p className="border-l-2 border-cyan-400 pl-5 text-slate-100 font-medium leading-[1.8] mb-6">
                  {s.answer}
                </p>
              )}
              {s.blocks.map((b, i) => (
                <BlogContentBlock key={i} block={b} />
              ))}
            </div>
          ))}

          <BlogFaqSection faqs={post.faqs} />
          <BlogCtaSection />

          <div className="mt-10">
            <Link
              href="/blog"
              className="text-sm font-mono font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              &larr; Back to all posts
            </Link>
          </div>
        </article>
      </div>
    </section>
  );
}
