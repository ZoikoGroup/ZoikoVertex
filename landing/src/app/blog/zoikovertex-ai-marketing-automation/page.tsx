import type { Metadata } from "next";

import {
  BlogPostHeaderSection,
  BlogArticleSection,
  BlogPostSchema,
  getPost,
  SITE_URL,
} from "@/components/blog";

const post = getPost("zoikovertex-ai-marketing-automation")!;
const url = `${SITE_URL}/blog/${post.slug}`;

export const metadata: Metadata = {
  title: post.metaTitle,
  description: post.metaDescription,
  keywords: post.keywords,
  alternates: { canonical: url },
  openGraph: {
    title: post.metaTitle,
    description: post.metaDescription,
    url,
    siteName: "ZoikoVertex",
    type: "article",
    publishedTime: post.datePublished,
    modifiedTime: post.dateModified,
    images: [
      {
        url: post.image.src,
        width: post.image.width,
        height: post.image.height,
        alt: post.image.alt,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: post.metaTitle,
    description: post.metaDescription,
    images: [post.image.src],
  },
};

export default function ZoikoVertexAiMarketingAutomationPage() {
  return (
    <main>
      <BlogPostSchema post={post} />
      <BlogPostHeaderSection post={post} />
      <BlogArticleSection post={post} />
    </main>
  );
}
