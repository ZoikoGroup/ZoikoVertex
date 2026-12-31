import type { Metadata } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { directionOf } from "@/i18n/locales";
import { Providers } from "./providers";
import CacheBuster from "@/components/CacheBuster";
import ServerErrorLocalizer from "@/components/ServerErrorLocalizer";
import Navbar from "@/components/Navbar";
import "./globals.css";
import "@/i18n/rtl.css";
import "@/i18n/scripts.css";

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

// Arabic, Devanagari and Hebrew glyphs for the ar-SA / hi-IN / he-IL previews (machine-translated
// output). Self-hosted like the fonts above (Noto Sans variable, script subsets from Fontsource 6.0.0,
// SIL Open Font License 1.1: see ./fonts/OFL-NotoSans*.txt). Not preloaded, and limited by
// unicode-range, so a browser downloads one only when text in that script appears.
const notoArabic = localFont({
  variable: "--font-noto-arabic",
  display: "swap",
  preload: false,
  src: [{ path: "./fonts/NotoSansArabic-arabic.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0, U+D, U+20, U+A0, U+600-6FF, U+750-77F, U+870-88E, U+890-891, U+898-8E1, U+8E3-8FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FBC2, U+FBD3-FD8F, U+FD92-FDC7, U+FDCF, U+FDF0-FDFF, U+FE70-FE74, U+FE76-FEFC, U+10EFD-10EFF" }],
});

const notoDevanagari = localFont({
  variable: "--font-noto-devanagari",
  display: "swap",
  preload: false,
  src: [{ path: "./fonts/NotoSansDevanagari-devanagari.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+D, U+20, U+A0, U+2BC, U+900-97F, U+1CD0-1CF4, U+1CF8-1CF9, U+200B-200D, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B09" }],
});

const notoHebrew = localFont({
  variable: "--font-noto-hebrew",
  display: "swap",
  preload: false,
  src: [{ path: "./fonts/NotoSansHebrew-hebrew.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0, U+D, U+20, U+2D, U+A0, U+307-308, U+591-5C7, U+5D0-5EA, U+5EF-5F4, U+200C-2010, U+20AA, U+25CC, U+FB1D-FB36, U+FB38-FB3C, U+FB3E, U+FB40-FB41, U+FB43-FB44, U+FB46-FB4F" }],
});

// Bengali and Thai glyphs for the bn-BD / th-TH previews (report §30): same source, licence and
// loading rules as above (Fontsource 6.0.0 variable subsets, OFL 1.1). Urdu uses Noto Sans Arabic
// (Naskh style); whether Nastaliq is required is a reviewer decision.
const notoBengali = localFont({
  variable: "--font-noto-bengali",
  display: "swap",
  preload: false,
  src: [{ path: "./fonts/NotoSansBengali-bengali.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0, U+D, U+20, U+A0, U+2BC, U+951-952, U+964-965, U+980-983, U+985-98C, U+98F-990, U+993-9A8, U+9AA-9B0, U+9B2, U+9B6-9B9, U+9BC-9C4, U+9C7-9C8, U+9CB-9CE, U+9D7, U+9DC-9DD, U+9DF-9E3, U+9E6-9FE, U+1CD0, U+1CD2, U+1CD5-1CD6, U+1CD8, U+1CE1, U+1CEA, U+1CED, U+1CF2, U+1CF5-1CF7, U+200B-200D, U+20B9, U+25CC, U+A8F1" }],
});

const notoThai = localFont({
  variable: "--font-noto-thai",
  display: "swap",
  preload: false,
  src: [{ path: "./fonts/NotoSansThai-thai.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0, U+D, U+20, U+A0, U+2BC, U+2D7, U+303, U+331, U+E01-E3A, U+E3F-E5B, U+200B-200D, U+25CC" }],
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

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // en-US unless NEXT_PUBLIC_FEATURE_I18N_FX_UI=true and a selectable locale cookie is set.
  const locale = await getLocale();
  const messages = await getMessages();
  return (
    <html lang={locale} dir={directionOf(locale)} className={`dark ${jakarta.variable} ${bricolage.variable} ${jetbrains.variable} ${notoArabic.variable} ${notoDevanagari.variable} ${notoHebrew.variable} ${notoBengali.variable} ${notoThai.variable}`} suppressHydrationWarning>
      <body className="flex flex-col h-screen" suppressHydrationWarning>
        <Script id="theme-init" strategy="beforeInteractive">{`try{var t=localStorage.getItem('theme');if(t==='light'){document.documentElement.classList.remove('dark');document.documentElement.classList.add('light')}else{document.documentElement.classList.add('dark')}}catch(e){}`}</Script>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers>
            <CacheBuster />
            <ServerErrorLocalizer />
            <Navbar />
            <main className="flex-1">
              {children}
            </main>
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}