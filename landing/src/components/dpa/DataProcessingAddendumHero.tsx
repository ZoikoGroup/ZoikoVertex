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
  { label: "DOCUMENT", value: "ZV-DPA-001" },
  { label: "VERSION", value: "v1.0 • [TBC — legal review]" },
  { label: "EFFECTIVE", value: "[Date — TBC by legal]" },
  { label: "ENTITY", value: "Zoiko Tech Inc. • Zoiko Group" },
];

export default function DataProcessingAddendumHero() {
  return (
    <section className="w-full bg-[#080E1A] py-12 sm:py-16 lg:py-20 px-4 sm:px-8 md:px-12 lg:px-20 font-sans text-white border-b border-[#FFFFFF14]">
      <motion.div
        className="max-w-6xl w-full mx-auto"
        variants={containerVariants}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, margin: "-50px" }}
      >
        {/* Main Title */}
        <motion.h1
          variants={itemVariants}
          className="text-3xl min-[400px]:text-4xl sm:text-5xl md:text-6xl font-bold tracking-tight text-white leading-tight mb-4 sm:mb-6"
        >
          Data Processing Addendum
        </motion.h1>

        {/* Subtitle / Description */}
        <motion.p
          variants={itemVariants}
          className="text-sm sm:text-base text-[#FFFFFF66] font-normal leading-relaxed max-w-[600px] mb-8 sm:mb-12"
        >
          Enterprise data processing terms for accountable AI workflows. Review
          how ZoikoVertex structures customer data processing, subprocessors,
          security commitments, international transfer support, deletion and
          return, audit assistance, and privacy-rights cooperation for
          enterprise deployments.
        </motion.p>

        {/* Legal Metadata Strip */}
        <motion.div
          variants={itemVariants}
          className="w-full border-t border-b border-[#FFFFFF12] py-4 mb-8 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-6 gap-y-3 font-mono text-xs"
        >
          {META.map(({ label, value }) => (
            <div
              key={label}
              className="flex xl:flex-col gap-2 xl:gap-1 min-w-0"
            >
              <span className="w-24 xl:w-auto shrink-0 uppercase font-medium tracking-[1px] text-[#FFFFFF40]">
                {label}
              </span>
              <span className="min-w-0 break-words tracking-[1px] text-[#FFFFFF8C]">
                {value}
              </span>
            </div>
          ))}
        </motion.div>

        {/* Action Buttons */}
        <motion.div
          variants={itemVariants}
          className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 sm:gap-4"
        >
          <button
            type="button"
            className="w-full sm:w-auto justify-center bg-[#20E7F2] hover:bg-[#1CD0DA] text-[#06090F] font-bold text-xs sm:text-sm px-6 sm:px-10 py-3.5 rounded-full inline-flex items-center gap-2 transition-all duration-150 shadow-lg shadow-[#20E7F2]/10 cursor-pointer"
          >
            <Download className="w-4 h-4 shrink-0 stroke-[2.5]" />
            <span>Download DPA</span>
          </button>

          <Link
            href="/privacy"
            className="w-full sm:w-auto justify-center text-center hover:bg-[#142036] border border-[#FFFFFF14] text-[#FFFFFF8C] font-medium text-xs sm:text-sm px-6 sm:px-10 py-3.5 rounded-full inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer"
          >
            <Mail className="w-4 h-4 shrink-0 text-[#FFFFFF8C]" />
            <span>Contact Privacy & Security Team</span>
          </Link>
        </motion.div>
      </motion.div>
    </section>
  );
}
