import type { Metadata } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { Providers } from "./providers";
import CacheBuster from "@/components/CacheBuster";
import Navbar from "@/components/Navbar";
import "./globals.css";

// Self-hosted (latin, variable) so production builds never depend on
// reaching fonts.googleapis.com at build time. Weight ranges mirror the
// weights previously requested from next/font/google.
const jakarta = localFont({
  variable: "--font-jakarta",
  display: "swap",
  src: [
    { path: "./fonts/PlusJakartaSans-latin.woff2", weight: "200 800", style: "normal" },
    { path: "./fonts/PlusJakartaSans-latin-italic.woff2", weight: "200 800", style: "italic" },
  ],
});

const bricolage = localFont({
  variable: "--font-bricolage",
  display: "swap",
  src: [
    { path: "./fonts/BricolageGrotesque-latin.woff2", weight: "200 800", style: "normal" },
  ],
});

const jetbrains = localFont({
  variable: "--font-jetbrains",
  display: "swap",
  src: [
    { path: "./fonts/JetBrainsMono-latin.woff2", weight: "400 700", style: "normal" },
  ],
});

export const metadata: Metadata = {
  title: "ZoikoVertex | Enterprise Agentic Governance",
  description: "The world's first Governed Autonomous Intelligence network. Sovereign evidence, predictive risk management, and scaleable execution.",
  keywords: ["AI Governance", "Autonomous Agents", "Enterprise AI", "Social Media Automation", "Brand Integrity"],
  authors: [{ name: "Zoiko Group" }],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`dark ${jakarta.variable} ${bricolage.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <body className="flex flex-col h-screen" suppressHydrationWarning>
        <Script id="theme-init" strategy="beforeInteractive">{`try{var t=localStorage.getItem('theme');if(t==='light'){document.documentElement.classList.remove('dark');document.documentElement.classList.add('light')}else{document.documentElement.classList.add('dark')}}catch(e){}`}</Script>
        <Providers>
          <CacheBuster />
          <Navbar />
          <main className="flex-1">
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}