import type { Metadata } from "next";

import { BlogHeroSection, BlogPostListSection } from "@/components/blog";

export const metadata: Metadata = {
  title: "Blog | Governed AI Marketing Insights | ZoikoVertex",
  description:
    "Insights on governed AI marketing automation, agentic marketing operations, AI agents, workflow automation, and measurable marketing ROI from ZoikoVertex.",
  alternates: { canonical: "https://www.zoikovertex.com/blog" },
};

export default function BlogPage() {
  return (
    <main>
      <BlogHeroSection />
      <BlogPostListSection />
    </main>
  );
}
