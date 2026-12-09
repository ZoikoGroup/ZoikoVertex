import Image from "next/image";
import Link from "next/link";
import { POSTS, formatDate } from "./posts";

export default function BlogPostListSection() {
  const posts = [...POSTS].sort((a, b) =>
    b.datePublished.localeCompare(a.datePublished),
  );
  const [featured, ...rest] = posts;

  return (
    <section className="w-full bg-[#08101F] text-white">
      <div className="max-w-[1200px] mx-auto px-6 md:px-12 pb-24">
        {featured && (
          <Link
            href={`/blog/${featured.slug}`}
            className="group grid lg:grid-cols-2 gap-8 items-center rounded-2xl border border-slate-800 bg-[#070E18]/80 p-4 sm:p-6 hover:border-cyan-800/60 transition-colors mb-14"
          >
            <div className="relative aspect-[16/9] overflow-hidden rounded-xl">
              <Image
                src={featured.image.src}
                alt={featured.image.alt}
                fill
                priority
                sizes="(min-width: 1024px) 560px, 100vw"
                className="object-cover group-hover:scale-[1.02] transition-transform duration-500"
              />
            </div>
            <div>
              <span className="inline-block text-[11px] font-mono font-bold tracking-[0.15em] uppercase text-cyan-400 mb-4">
                Featured &bull; {featured.category}
              </span>
              <h2 className="text-2xl sm:text-3xl font-bold leading-tight mb-4 group-hover:text-cyan-300 transition-colors">
                {featured.title}
              </h2>
              <p className="text-slate-400 text-sm leading-relaxed mb-6">
                {featured.excerpt}
              </p>
              <div className="flex items-center gap-3 text-xs font-mono text-slate-500">
                <time dateTime={featured.datePublished}>
                  {formatDate(featured.datePublished)}
                </time>
                <span>&bull;</span>
                <span>{featured.readMinutes} min read</span>
              </div>
            </div>
          </Link>
        )}

        {rest.length > 0 && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {rest.map((post) => (
              <Link
                key={post.slug}
                href={`/blog/${post.slug}`}
                className="group flex flex-col rounded-2xl border border-slate-800 bg-[#070E18]/80 overflow-hidden hover:border-cyan-800/60 transition-colors"
              >
                <div className="relative aspect-[16/9]">
                  <Image
                    src={post.image.src}
                    alt={post.image.alt}
                    fill
                    sizes="(min-width: 1024px) 380px, (min-width: 640px) 50vw, 100vw"
                    className="object-cover"
                  />
                </div>
                <div className="p-5 flex flex-col flex-1">
                  <span className="text-[11px] font-mono font-bold tracking-[0.15em] uppercase text-cyan-400 mb-3">
                    {post.category}
                  </span>
                  <h2 className="text-lg font-bold leading-snug mb-3 group-hover:text-cyan-300 transition-colors">
                    {post.title}
                  </h2>
                  <p className="text-slate-400 text-sm leading-relaxed mb-5 line-clamp-3">
                    {post.excerpt}
                  </p>
                  <div className="mt-auto flex items-center gap-3 text-xs font-mono text-slate-500">
                    <time dateTime={post.datePublished}>
                      {formatDate(post.datePublished)}
                    </time>
                    <span>&bull;</span>
                    <span>{post.readMinutes} min read</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
