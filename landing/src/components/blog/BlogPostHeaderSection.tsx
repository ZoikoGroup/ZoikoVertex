import Image from "next/image";
import Link from "next/link";
import { formatDate, type Post } from "./posts";

export default function BlogPostHeaderSection({ post }: { post: Post }) {
  return (
    <section className="relative w-full bg-gradient-to-b from-[#050A17] to-[#08101F] text-white overflow-hidden">
      <div className="absolute top-0 left-1/4 -translate-x-1/2 w-[800px] h-[500px] bg-cyan-950/20 blur-[180px] pointer-events-none rounded-full" />

      <div className="relative max-w-[1200px] mx-auto px-6 md:px-12 pt-14">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 mb-8"
        >
          <Link href="/" className="hover:text-slate-300 transition-colors">
            Home
          </Link>
          <span>/</span>
          <Link href="/blog" className="hover:text-slate-300 transition-colors">
            Blog
          </Link>
          <span>/</span>
          <span className="text-slate-300">{post.category}</span>
        </nav>

        <div className="max-w-4xl">
          <div className="flex items-center gap-2 mb-5">
            <span className="w-4 h-[2px] bg-cyan-400" />
            <span className="text-[11px] font-mono font-bold tracking-[0.2em] text-cyan-400 uppercase">
              {post.category}
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.12] mb-6">
            {post.title}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-500 mb-10">
            <span className="text-slate-300">ZoikoVertex</span>
            <span>&bull;</span>
            <time dateTime={post.datePublished}>
              {formatDate(post.datePublished)}
            </time>
            <span>&bull;</span>
            <span>{post.readMinutes} min read</span>
          </div>
        </div>

        <figure className="overflow-hidden rounded-2xl border border-slate-800 shadow-[0_0_60px_rgba(0,229,255,0.08)]">
          <Image
            src={post.image.src}
            alt={post.image.alt}
            width={post.image.width}
            height={post.image.height}
            priority
            sizes="(min-width: 1200px) 1104px, 100vw"
            className="h-auto w-full"
          />
        </figure>
      </div>
    </section>
  );
}
