"use client";

import React from "react";
import { motion } from "framer-motion";
import { Download, Mail } from "lucide-react";
import Link from "next/link";

const containerVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.5,
      ease: "easeOut",
      staggerChildren: 0.1,
    },
  },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 15 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, ease: "easeOut" },
  },
} as const;

const META = [
  { label: "Document", value: "ZV-DPA-001" },
  { label: "Version", value: "v1.0 · [TBC — legal review]" },
  { label: "Effective", value: "[Date — TBC by legal]" },
  { label: "Entity", value: "Zoiko Tech Inc. · Zoiko Group" },
];

export default function DataProcessingAddendumHero() {
  return (
    <section className="w-full border-b border-white/[0.08] bg-[#080d1a] px-4 py-10 font-sans text-white sm:px-8 sm:py-12 md:px-12 lg:px-20">
      <motion.div
        className="mx-auto w-full max-w-6xl"
        variants={containerVariants}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, margin: "-50px" }}
      >
        <motion.h1
          variants={itemVariants}
          className="break-words text-[clamp(1.75rem,7vw,2.75rem)] font-extrabold leading-[1.12] tracking-tight text-white font-[family-name:var(--font-bricolage)]"
        >
          Data Processing Addendum
        </motion.h1>

        <motion.p
          variants={itemVariants}
          className="mt-3 max-w-[560px] text-[13.5px] font-light leading-[1.75] text-white/40 sm:text-[14px]"
        >
          Enterprise data processing terms for accountable AI workflows. Review
          how ZoikoVertex structures customer data processing, subprocessors,
          security commitments, international transfer support, deletion and
          return, audit assistance, and privacy-rights cooperation for
          enterprise deployments.
        </motion.p>

        {/* Meta strip: stacked on mobile, divided inline row from sm up */}
        <motion.dl
          variants={itemVariants}
          className="mt-8 flex flex-col gap-3 border-y border-white/[0.07] py-3 font-[family-name:var(--font-jetbrains)] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-0"
        >
          {META.map(({ label, value }) => (
            <div
              key={label}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:border-l sm:border-white/10 sm:px-6 sm:first:border-l-0 sm:first:pl-0"
            >
              <dt className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-white/25">
                {label}
              </dt>
              <dd className="min-w-0 break-words text-[11.5px] font-medium text-white/60">
                {value}
              </dd>
            </div>
          ))}
        </motion.dl>

        <motion.div
          variants={itemVariants}
          className="mt-5 flex flex-col items-stretch gap-2.5 sm:flex-row sm:flex-wrap sm:items-center"
        >
          <button
            type="button"
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#20E7F2] px-6 py-2.5 text-[13px] font-bold text-[#06090F] transition-colors duration-150 hover:bg-[#1CD0DA] sm:w-auto"
          >
            <Download className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
            <span>Download DPA</span>
          </button>

          <Link
            href="/privacy"
            className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/10 px-6 py-2.5 text-center text-[13px] font-medium text-white/55 transition-colors duration-150 hover:bg-[#142036] sm:w-auto"
          >
            <Mail className="h-3.5 w-3.5 shrink-0" />
            <span>Contact Privacy & Security Team</span>
          </Link>
        </motion.div>
      </motion.div>
    </section>
  );
}
