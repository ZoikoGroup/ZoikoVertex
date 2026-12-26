"use client";

import React from "react";
import { motion } from "framer-motion";
import { AlertTriangle } from "lucide-react";

const containerVariants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.4,
      ease: "easeOut",
    },
  },
} as const;

export default function LegalPrepublicationNotice() {
  return (
    <section
      role="note"
      className="w-full bg-[#1c1705] px-4 py-3.5 font-[family-name:var(--font-jetbrains)] sm:px-8 md:px-12 lg:px-20"
    >
      <motion.div
        className="mx-auto flex w-full max-w-6xl items-start gap-3"
        variants={containerVariants}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true }}
      >
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-[#d4a72c]"
        />

        <p className="min-w-0 text-[11px] leading-[1.7] text-[#a88a2a]">
          <strong className="font-bold text-[#d4a72c]">
            Pre-publication notice for legal and product review.
          </strong>{" "}
          This DPA page reflects intended contractual positions and must be
          reviewed by counsel for all target jurisdictions before publication.
          Processing categories, subprocessors, transfer mechanisms, retention
          periods, and security commitments must reflect implemented practices.
          No legally binding obligation arises from this public page alone — the
          executed customer agreement and DPA govern.
        </p>
      </motion.div>
    </section>
  );
}
