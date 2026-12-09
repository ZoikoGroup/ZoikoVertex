import Image from "next/image";
import Link from "next/link";
import type { Block, Rich } from "./posts";

export function RichText({ value }: { value: Rich }) {
  if (typeof value === "string") return <>{value}</>;
  return (
    <>
      {value.map((part, i) =>
        typeof part === "string" ? (
          <span key={i}>{part}</span>
        ) : (
          <Link
            key={i}
            href={part.href}
            className="text-cyan-400 underline decoration-cyan-400/40 underline-offset-4 hover:text-cyan-300 hover:decoration-cyan-300"
          >
            {part.text}
          </Link>
        ),
      )}
    </>
  );
}

export default function BlogContentBlock({ block }: { block: Block }) {
  switch (block.type) {
    case "p":
      return (
        <p className="text-slate-300 leading-[1.8] mb-5">
          <RichText value={block.text} />
        </p>
      );
    case "ul":
      return (
        <ul className="mb-6 space-y-2.5">
          {block.items.map((item, i) => (
            <li key={i} className="flex gap-3 text-slate-300 leading-relaxed">
              <span className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400" />
              <span>
                <RichText value={item} />
              </span>
            </li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol className="mb-6 space-y-3">
          {block.items.map((item, i) => (
            <li key={i} className="flex gap-3 text-slate-300 leading-relaxed">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-cyan-800/60 bg-cyan-950/40 text-[11px] font-mono font-bold text-cyan-400">
                {i + 1}
              </span>
              <span>
                <RichText value={item} />
              </span>
            </li>
          ))}
        </ol>
      );
    case "defs":
      return (
        <dl className="mb-6 grid gap-3">
          {block.items.map((d) => (
            <div
              key={d.term}
              className="rounded-xl border border-slate-800 bg-[#070E18]/70 px-5 py-4"
            >
              <dt className="font-semibold text-white mb-1">{d.term}</dt>
              <dd className="text-slate-400 text-sm leading-relaxed">
                {d.text}
              </dd>
            </div>
          ))}
        </dl>
      );
    case "table":
      return (
        <div className="mb-6 overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="bg-[#0B1626]">
              <tr>
                {block.head.map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="px-4 py-3 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-cyan-400"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, ri) => (
                <tr
                  key={ri}
                  className="border-t border-slate-800 even:bg-[#070E18]/60"
                >
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className={`px-4 py-3 align-top leading-relaxed ${
                        ci === 0 ? "font-semibold text-white" : "text-slate-300"
                      }`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "image":
      return (
        <figure className="mb-6 overflow-hidden rounded-xl border border-slate-800">
          <Image
            src={block.src}
            alt={block.alt}
            width={block.width}
            height={block.height}
            sizes="(min-width: 1024px) 760px, 100vw"
            className="h-auto w-full"
          />
        </figure>
      );
  }
}
