"use client";

import { useState, useEffect, Suspense } from "react";
import { Eye, EyeOff, Loader2, ArrowRight, ChevronRight, Users, BarChart3, CalendarDays, ShieldCheck, Building2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase, isSupabaseReady } from "@/lib/supabase";
import { api } from "@/lib/api";

function GoogleIcon() {
  return (
    <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg className="h-[18px] w-[18px]" viewBox="0 0 21 21">
      <path fill="#f25022" d="M1 1h9v9H1z"/>
      <path fill="#00a4ef" d="M1 11h9v9H1z"/>
      <path fill="#7fba00" d="M11 1h9v9h-9z"/>
      <path fill="#ffb900" d="M11 11h9v9h-9z"/>
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="#000">
      <path d="M16.37 12.64c.02 2.6 2.28 3.46 2.3 3.47-.02.06-.36 1.23-1.19 2.45-.72 1.05-1.46 2.09-2.63 2.11-1.15.02-1.52-.68-2.84-.68-1.31 0-1.73.66-2.82.7-1.13.04-1.99-1.13-2.71-2.18-1.48-2.14-2.61-6.03-1.09-8.67.75-1.31 2.10-2.14 3.56-2.16 1.11-.02 2.16.75 2.84.75.68 0 1.95-.92 3.29-.79.56.02 2.14.23 3.15 1.71-.08.05-1.88 1.1-1.86 3.29zM14.21 4.86c.60-.73 1.01-1.74.89-2.75-.87.03-1.92.58-2.54 1.31-.56.64-1.05 1.67-.92 2.66.97.07 1.96-.49 2.57-1.22z"/>
    </svg>
  );
}

const FEATURES = [
  { icon: Users,        title: "Unified\nSocial Management", text: "All your channels\nin one place." },
  { icon: BarChart3,    title: "AI-Powered\nInsights",       text: "Turn data into\ngrowth." },
  { icon: CalendarDays, title: "Plan & Publish\nwith Confidence", text: "Save time,\nmaximize impact." },
  { icon: ShieldCheck,  title: "Governed\nand Secure",       text: "Enterprise-grade\ncontrol." },
];

const TABS = [
  { label: "Login", href: "/login" },
  { label: "Register", href: "/signup" },
  { label: "Reset Password", href: "/reset-password" },
];

// Pages that don't exist yet have no href and show the "coming soon" notice.
const FOOTER_LINKS: { label: string; href?: string }[] = [
  { label: "Privacy", href: "/privacy" },
  { label: "Terms", href: "/terms" },
  { label: "Security", href: "https://zoikovertex.com/platform#security" },
  { label: "Accessibility" },
  { label: "Help" },
];

// globals.css sets border and placeholder colours from these variables (dark by
// default), so this light page overrides them locally.
const lightVars = { "--border": "#e2e8f0", "--placeholder": "#94a3b8", colorScheme: "light" } as React.CSSProperties;

const inputCls =
  "h-12 w-full rounded-lg border bg-white px-4 text-base min-[68.75rem]:h-[38px] min-[68.75rem]:text-sm text-slate-900 outline-none transition focus:ring-2 focus:ring-[#1d5fe0]/30";

const providerCls =
  "flex h-11 w-full items-center gap-3 whitespace-nowrap rounded-lg border bg-white px-3 text-[13px] sm:gap-5 sm:text-sm sm:px-5 min-[68.75rem]:h-[37px] min-[68.75rem]:text-[13px] font-medium text-slate-800 transition hover:bg-slate-50 disabled:opacity-60";

// The design is drawn on a 1440x780 frame. On desktop it is scaled so the whole
// frame fits the window. The 0.8 floor keeps text readable: below it (small
// window or browser zoom) the page scrolls instead of shrinking further.
function useDesignFit() {
  const [fit, setFit] = useState<React.CSSProperties>({});
  useEffect(() => {
    const update = () => {
      const { innerWidth: w, innerHeight: h } = window;
      if (w < 1100) return setFit({});
      const zoom = Math.min(2, Math.max(0.8, Math.min(w / 1440, h / 780)));
      setFit({ zoom, minHeight: h / zoom });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return fit;
}

function LoginForm() {
  const fit = useDesignFit();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (!isSupabaseReady) { setChecking(false); return; }
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setChecking(false);
      if (session) {
        const result = await api.get('/api/v1/user/context').catch(() => ({} as any));
        if (result?.success && result.data?.is_superadmin) {
          router.replace('/superadmin/analytics');
          return;
        }
        const next = searchParams.get("next");
        router.replace(next && next.startsWith("/") ? next : "/dashboard");
      }
    }).catch(() => {
      setChecking(false);
      supabase.auth.signOut();
    });
  }, [router, searchParams]);

  useEffect(() => {
    if (searchParams.get("error") === "org_deleted") {
      setError("Your organization has been permanently deleted. Please contact support.");
    }
    const emailParam = searchParams.get("email");
    if (emailParam) setEmail(emailParam);
  }, [searchParams]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const comingSoon = (feature: string) => setNotice(`${feature} is coming soon.`);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseReady) { setError("Authentication is not configured. Check environment variables."); return; }
    setLoading(true);
    setError("");
    try {
      const { data: { session }, error: authError } = await supabase.auth.signInWithPassword({ email, password });
      if (authError) throw authError;
      if (session) {
        document.cookie = "zv_auth=1; path=/; SameSite=Strict; max-age=3600";
        const result = await api.get('/api/v1/user/context').catch(() => ({} as any));
        if (result?.success && result.data?.is_superadmin) {
          router.replace('/superadmin/analytics');
          return;
        }
      }
      const next = searchParams.get("next");
      router.replace(next && next.startsWith("/") ? next : "/dashboard");
    } catch (err: any) {
      if (err?.message === "Failed to fetch") {
        setError("Unable to reach authentication server. The Supabase project may be paused — check your Supabase dashboard or contact support.");
      } else {
        setError(err?.message || "Invalid credentials");
      }
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: "google" | "azure") => {
    if (!isSupabaseReady) { setError("Authentication is not configured. Check environment variables."); return; }
    try {
      setLoading(true);
      setError("");
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      });
      if (error) throw error;
    } catch (err: any) {
      setError(err.message || "Failed to authenticate");
      setLoading(false);
    }
  };

  if (checking) return <div className="min-h-full bg-[#eef2fa]" />;

  return (
    <div className="h-dvh overflow-auto bg-[#eef2fa] text-slate-900" style={lightVars}>
      <div className="relative flex min-h-dvh flex-col items-center px-4 py-6 sm:px-6 sm:py-8 min-[68.75rem]:flex-row min-[68.75rem]:items-stretch min-[68.75rem]:p-0" style={fit}>
        <div className="fixed inset-0 min-[68.75rem]:absolute">
          <Image
            src="/images/sign-in/background-signin.png"
            alt=""
            fill
            priority
            sizes="100vw"
            className="object-cover"
          />
          <div className="absolute inset-0 bg-white/60 min-[68.75rem]:bg-transparent min-[68.75rem]:bg-gradient-to-r min-[68.75rem]:from-white/70 min-[68.75rem]:via-white/45 min-[68.75rem]:to-transparent" />
        </div>

        {/* Left brand panel */}
        <section className="contents min-[68.75rem]:relative min-[68.75rem]:flex min-[68.75rem]:min-w-0 min-[68.75rem]:flex-1 min-[68.75rem]:flex-col min-[68.75rem]:pb-4 min-[68.75rem]:pl-[86px] min-[68.75rem]:pt-[76px]">
          <Image
            src="/images/logos/zoikovertexlogo.png"
            alt="ZoikoVertex"
            width={233}
            height={32}
            className="relative order-1 min-[68.75rem]:order-none h-7 w-auto sm:h-8 min-[68.75rem]:self-start"
            priority
          />

          <div className="contents min-[68.75rem]:mt-[36px] min-[68.75rem]:block min-[68.75rem]:w-[665px] min-[68.75rem]:max-w-full">
            <h1 className="relative order-2 min-[68.75rem]:order-none mt-5 text-center text-[clamp(26px,8.2vw,44px)] font-extrabold leading-[1.15] tracking-tight text-[#0b1540] min-[68.75rem]:mt-0 min-[68.75rem]:text-left min-[68.75rem]:text-[54px] min-[68.75rem]:leading-[58px]" style={{ fontFamily: "var(--font-jakarta), sans-serif" }}>
              Turn Conversations<br />
              Into <span className="text-[#1d5fe0]">Opportunity.</span>
            </h1>
            <p className="relative order-3 min-[68.75rem]:order-none mt-3 max-w-[527px] text-center text-sm leading-relaxed text-slate-700 sm:text-base min-[68.75rem]:mt-4 min-[68.75rem]:w-[650px] min-[68.75rem]:max-w-full min-[68.75rem]:text-left min-[68.75rem]:text-[20px] min-[68.75rem]:leading-[25px]">
              AI-powered social media management, engagement and analytics for brands, creators and enterprises.
            </p>

            <div className="relative order-5 min-[68.75rem]:order-none mt-6 grid w-full max-w-[527px] grid-cols-2 gap-3 sm:grid-cols-4 min-[68.75rem]:mt-[22px] min-[68.75rem]:max-w-none min-[68.75rem]:gap-0">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <div key={title} className="flex flex-col items-center rounded-xl bg-white/85 px-2 py-4 text-center min-[68.75rem]:rounded-none min-[68.75rem]:bg-transparent min-[68.75rem]:p-0">
                  <div className="flex h-[50px] w-[50px] items-center justify-center rounded-xl bg-gradient-to-br from-[#4f7df3] to-[#1d3fc4] shadow-lg">
                    <Icon className="h-6 w-6 text-white" />
                  </div>
                  <h2 className="mt-3 whitespace-pre-line text-[13px] font-bold leading-tight text-[#0b1540]" style={{ fontFamily: "var(--font-jakarta), sans-serif" }}>{title}</h2>
                  <p className="mt-1.5 whitespace-pre-line text-xs font-medium leading-snug text-slate-800">{text}</p>
                </div>
              ))}
            </div>

            <div className="relative order-6 min-[68.75rem]:order-none mt-6 w-full max-w-[377px] min-[68.75rem]:ml-[252px] min-[68.75rem]:mt-1 min-[68.75rem]:w-[377px] min-[68.75rem]:max-w-[calc(100%-252px)]">
              <Image src="/images/sign-in/Container.png" alt="ZoikoVertex dashboard preview" width={355} height={248} className="h-auto w-[88%]" />
              <Image src="/images/sign-in/Container (1).png" alt="" width={71} height={165} className="absolute bottom-0 right-0 h-auto w-[20%]" />
            </div>
          </div>

          <p className="relative order-7 min-[68.75rem]:order-none mt-6 rounded-lg bg-[#0b1540]/80 px-4 py-2 text-center text-[11px] font-semibold uppercase leading-relaxed tracking-[0.2em] text-white min-[68.75rem]:ml-[19px] min-[68.75rem]:mt-auto min-[68.75rem]:self-start min-[68.75rem]:rounded-none min-[68.75rem]:border-l-2 min-[68.75rem]:border-[#f59e0b] min-[68.75rem]:bg-transparent min-[68.75rem]:py-0 min-[68.75rem]:pl-3 min-[68.75rem]:pr-0 min-[68.75rem]:text-left min-[68.75rem]:text-xs min-[68.75rem]:tracking-[0.3em] min-[68.75rem]:drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
            Create. Engage. Analyse.<br />Grow. Globally.
          </p>
        </section>

        {/* Sign-in card */}
        <div className="relative order-4 min-[68.75rem]:order-none mt-5 flex w-full items-start justify-center min-[68.75rem]:mt-0 min-[68.75rem]:w-auto min-[68.75rem]:shrink-0 min-[68.75rem]:py-[24px] min-[68.75rem]:pl-6 min-[68.75rem]:pr-[72px]">
          <div className="flex w-full max-w-[527px] flex-col rounded-2xl bg-white/95 shadow-2xl backdrop-blur min-[68.75rem]:min-h-[731px] min-[68.75rem]:w-[527px]">
            <nav className="grid grid-cols-3 border-b text-center text-[13px] font-semibold">
              {TABS.map(({ label, href }) => (
                <Link
                  key={href}
                  href={href}
                  aria-current={href === "/login" ? "page" : undefined}
                  className={`relative whitespace-nowrap py-4 text-xs transition sm:text-[13px] ${href === "/login" ? "text-[#0b1540]" : "text-slate-500 hover:text-[#0b1540]"}`}
                >
                  {label}
                  {href === "/login" && <span className="absolute inset-x-3 bottom-0 sm:inset-x-6 h-0.5 bg-[#1d5fe0]" />}
                </Link>
              ))}
            </nav>

            <div className="px-4 pt-6 sm:px-[30px] min-[68.75rem]:pt-[50px]">
              <div className="text-center">
                <h2 className="text-[26px] font-extrabold leading-8 text-[#0b1540]" style={{ fontFamily: "var(--font-jakarta), sans-serif" }}>Welcome back!</h2>
                <p className="mt-1 text-[13px] text-slate-600">Sign in to your ZoikoVertex account.</p>
              </div>

              {error && (
                <div role="alert" className="mt-4 rounded-lg bg-red-50 px-4 py-2.5 text-[13px] text-red-700">
                  {error}
                </div>
              )}

              {/* Providers */}
              <div className="mt-[18px] space-y-2 min-[68.75rem]:space-y-[5px]">
                {[
                  { label: "Microsoft", icon: <MicrosoftIcon />, onClick: () => handleOAuth("azure") },
                  { label: "Google", icon: <GoogleIcon />, onClick: () => handleOAuth("google") },
                  { label: "Apple", icon: <AppleIcon />, onClick: () => comingSoon("Sign in with Apple") },
                  { label: "Company SSO", icon: <Building2 className="h-[18px] w-[18px] text-slate-700" />, onClick: () => comingSoon("Company SSO") },
                ].map(({ label, icon, onClick }) => (
                  <button key={label} type="button" onClick={onClick} disabled={loading} className={providerCls}>
                    {icon}
                    <span className="flex-1 text-left">Continue with {label}</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ))}
              </div>

              <p role="status" className={notice ? "mt-3 rounded-lg bg-blue-50 px-4 py-2 text-center text-[13px] text-[#1d3fc4]" : "sr-only"}>
                {notice}
              </p>

              {/* Divider */}
              <div className="my-2 flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-xs text-slate-500">or sign in with email</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              {/* Email + password form */}
              <form onSubmit={handleLogin} className="space-y-3 min-[68.75rem]:space-y-2.5">
                <div>
                  <label htmlFor="email" className="mb-1 block text-[13px] font-medium text-slate-800">Email address</label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label htmlFor="password" className="mb-1 block text-[13px] font-medium text-slate-800">Password</label>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className={`${inputCls} pr-12`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 transition hover:text-slate-800"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-x-3 text-[13px]">
                  <label className="flex cursor-pointer items-center gap-2 py-2 text-slate-700 min-[68.75rem]:py-0">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      className="h-4 w-4 accent-[#1d5fe0]"
                    />
                    Remember me for 30 days
                  </label>
                  <Link href="/reset-password" className="font-medium text-[#1d5fe0] hover:underline">
                    Forgot password?
                  </Link>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2.5 h-12 rounded-lg min-[68.75rem]:h-[42px] bg-gradient-to-r from-[#0a3fc4] to-[#22a7f0] text-base font-bold text-white shadow-lg transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Log in <ArrowRight className="h-4 w-4" /></>}
                </button>
              </form>

              <p className="mt-3 text-center text-[13px] text-slate-600">
                New to ZoikoVertex?{" "}
                <Link href="/signup" className="font-semibold text-[#1d5fe0] hover:underline">Register</Link>
              </p>
            </div>

            <footer className="mt-auto px-2 pb-3 pt-4 text-[11px] text-slate-500 sm:px-5 min-[68.75rem]:pt-6">
              <div className="flex flex-wrap items-center justify-center min-[68.75rem]:justify-start min-[68.75rem]:divide-x min-[68.75rem]:gap-y-1">
                {FOOTER_LINKS.map(({ label, href }) =>
                  href ? (
                    <Link key={label} href={href} className="px-2.5 py-2 hover:text-slate-800 sm:px-3 min-[68.75rem]:py-0 min-[68.75rem]:first:pl-0">{label}</Link>
                  ) : (
                    <button key={label} type="button" onClick={() => comingSoon(label)} className="px-2.5 py-2 hover:text-slate-800 sm:px-3 min-[68.75rem]:py-0">{label}</button>
                  ),
                )}
              </div>
              <p className="mt-2 text-center min-[68.75rem]:text-right">© {new Date().getFullYear()} Zoiko Tech Inc. All rights reserved.</p>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
