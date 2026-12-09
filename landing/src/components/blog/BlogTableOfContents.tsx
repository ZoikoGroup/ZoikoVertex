import type { Post } from "./posts";

const linkClass =
  "block -ml-px border-l border-transparent pl-4 text-sm leading-snug text-slate-400 hover:border-cyan-400 hover:text-white transition-colors";

export default function BlogTableOfContents({ post }: { post: Post }) {
  return (
    <nav
      aria-label="Table of contents"
      className="sticky top-24 max-h-[calc(100vh-8rem)] overflow-y-auto pr-2"
    >
      <p className="text-[11px] font-mono font-bold tracking-[0.2em] text-slate-500 uppercase mb-4">
        On this page
      </p>
      <ol className="space-y-2.5 border-l border-slate-800">
        <li>
          <a href="#quick-summary" className={linkClass}>
            Quick Summary
          </a>
        </li>
        {post.sections.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`} className={linkClass}>
              {s.heading}
            </a>
          </li>
        ))}
        <li>
          <a href="#faq" className={linkClass}>
            Frequently Asked Questions
          </a>
        </li>
      </ol>
    </nav>
  );
}
