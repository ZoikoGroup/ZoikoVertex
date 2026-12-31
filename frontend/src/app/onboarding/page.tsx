"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  Building2, Layers, ArrowRight, Loader2,
  LogOut, ShieldCheck, Users, Zap,
  Globe, Rocket, TrendingUp, Crown, CheckCircle2, ArrowUpRight,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { api } from "@/lib/api";
import { useRoleContext } from "@/lib/context/RoleContext";
import WorkspaceSetupScreen from "@/components/WorkspaceSetupScreen";
import { useTranslations } from "next-intl";
import { localizeServerError } from "@/lib/i18nfx/serverErrors";

/* ─── Perks (onboarding form) ────────────────────────────────────────────── */
const PERKS = [
  { icon: ShieldCheck, text: "You become Workspace Owner with full control", textKey: "perkOwner" },
  { icon: Users,       text: "Invite your team after setup — any size", textKey: "perkInvite" },
  { icon: Zap,         text: "Free plan to start — upgrade any time", textKey: "perkFree" },
];

/* ─── Plans (matches billing page exactly) ───────────────────────────────── */
const WELCOME_PLANS = [
  {
    id:         "starter",
    name:       "Vertex Starter",
    price:      "$0",
    period:     "",
    annualNote: "",
    desc:       "Connect channels and understand your social governance posture.",
    icon:       Globe,
    features:   ["2 users · 2 social profiles", "1 workspace & 1 brand", "Analytics snapshot + basic activity log", "Email & help center support"],
    limits:     "No publishing or approval workflows",
    cta:        "Continue Free",
    kind:       "free" as const,
    highlight:  false,
  },
  {
    id:         "growth",
    name:       "Vertex Growth",
    price:      "$299",
    period:     "/mo",
    annualNote: "14-day free trial available",
    desc:       "Run governed campaigns with AI, approvals, and audit-ready execution.",
    icon:       Rocket,
    features:   ["7 users · 8 social profiles", "5 AI agents (standard governed)", "Full Campaigns, Review Queue & Approvals", "Immutable audit trail · Priority support"],
    limits:     "",
    cta:        "Select Growth",
    kind:       "upgrade" as const,
    highlight:  true,
    badge:      "Popular",
  },
  {
    id:         "scale",
    name:       "Vertex Scale",
    price:      "$799",
    period:     "/mo",
    annualNote: "",
    desc:       "Coordinate multi-brand teams with advanced governance intelligence.",
    icon:       TrendingUp,
    features:   ["20 users · 25 social profiles", "Up to 5 brands/workspaces", "Crisis Console + Full Brand Library", "Named Customer Success Manager"],
    limits:     "",
    cta:        "Select Scale",
    kind:       "upgrade" as const,
    highlight:  false,
  },
  {
    id:         "corporate",
    name:       "Vertex Corporate",
    price:      "Custom",
    period:     "",
    annualNote: "Annual or multi-year contract",
    desc:       "Custom governance architecture for regulated enterprise deployment.",
    icon:       Crown,
    features:   ["Custom users & profiles", "Three-key approval protocol", "Evidence Vault + legal hold", "TAM + AE + agreed SLA"],
    limits:     "",
    cta:        "Contact Sales",
    kind:       "contact" as const,
    highlight:  false,
  },
] as const;

type PlanKind = typeof WELCOME_PLANS[number]["kind"];

/* ─── Particle positions (fixed to avoid hydration mismatch) ────────────── */
const DOTS = [
  { l:"4%",  t:"30%", d:"0s",   dur:"8s"   },
  { l:"12%", t:"65%", d:"1.6s", dur:"6.5s" },
  { l:"24%", t:"45%", d:"0.8s", dur:"9s"   },
  { l:"38%", t:"80%", d:"2.4s", dur:"7s"   },
  { l:"55%", t:"25%", d:"0.3s", dur:"8.5s" },
  { l:"68%", t:"70%", d:"1.9s", dur:"6s"   },
  { l:"80%", t:"40%", d:"3.2s", dur:"7.5s" },
  { l:"91%", t:"60%", d:"0.6s", dur:"8s"   },
];

/* ─────────────────────────────────────────────────────────────────────────── *
 *  WelcomeScreen — shown once, immediately after workspace creation           *
 * ─────────────────────────────────────────────────────────────────────────── */
function WelcomeScreen({
  userName,
  workspaceName,
  onAction,
}: {
  userName:      string;
  workspaceName: string;
  onAction:      (kind: PlanKind, planId: string) => void;
}) {
  const t = useTranslations("onboarding");
  return (
    <>
      <style>{`
        @keyframes wFadeUp {
          from { opacity:0; transform:translateY(22px); }
          to   { opacity:1; transform:translateY(0); }
        }
        @keyframes wFloat {
          0%   { opacity:0;   transform:translateY(0); }
          20%  { opacity:0.5; }
          80%  { opacity:0.2; }
          100% { opacity:0;   transform:translateY(-100px); }
        }
        @keyframes wOrb {
          0%,100% { opacity:0.5; transform:scale(1); }
          50%      { opacity:0.8; transform:scale(1.1); }
        }
        .w-enter { animation: wFadeUp 0.6s cubic-bezier(0.16,1,0.3,1) both; }
        .w-card  { transition: transform 0.2s ease, box-shadow 0.2s ease; }
        .w-card:hover { transform:translateY(-4px); box-shadow:0 16px 40px rgba(0,0,0,0.5); }
        .w-btn-white { transition: background 0.15s, color 0.15s; }
        .w-btn-white:hover { background: #e4e4e7 !important; }
        .w-btn-ghost { transition: color 0.15s, border-color 0.15s; }
        .w-btn-ghost:hover { color:#fff !important; border-color:#52525b !important; }
      `}</style>

      {/* Full-viewport; scrolls when the plans don't fit (small/zoomed screens) */}
      <div style={{
        height: "100vh",
        background: "#09090b",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        // "safe" keeps the top reachable when content is taller than the screen
        justifyContent: "safe center",
        position: "relative",
        overflowX: "hidden",
        overflowY: "auto",
        padding: "0 24px",
        gap: 20,
      }}>

        {/* Orbs */}
        <div style={{ position:"absolute", top:-240, right:-180, width:640, height:640, borderRadius:"50%", background:"radial-gradient(circle, rgba(63,63,70,0.4) 0%, transparent 65%)", animation:"wOrb 10s ease-in-out infinite", pointerEvents:"none" }} />
        <div style={{ position:"absolute", bottom:-280, left:-160, width:700, height:700, borderRadius:"50%", background:"radial-gradient(circle, rgba(39,39,42,0.5) 0%, transparent 65%)", animation:"wOrb 13s ease-in-out infinite 4s", pointerEvents:"none" }} />

        {/* Particles */}
        {DOTS.map((p, i) => (
          <div key={i} style={{ position:"absolute", left:p.l, top:p.t, width:3, height:3, borderRadius:"50%", background:"rgba(113,113,122,0.55)", animation:`wFloat ${p.dur} ease-in ${p.d} infinite`, pointerEvents:"none" }} />
        ))}

        {/* Content */}
        <div style={{ position:"relative", zIndex:10, width:"100%", maxWidth:1160, display:"flex", flexDirection:"column", alignItems:"center", gap:20 }}>

          {/* Heading */}
          <div className="w-enter" style={{ animationDelay:"70ms", textAlign:"center" }}>
            <h1 style={{ fontSize:"clamp(26px,3.5vw,38px)", fontWeight:800, color:"#fff", letterSpacing:"-0.03em", lineHeight:1.1, margin:0 }}>
              {t("welcome", { name: userName.split(" ")[0] })}
            </h1>
            <p style={{ fontSize:14, color:"#71717a", marginTop:8, marginBottom:0 }}>
              {t.rich("isLive", { name: workspaceName, ws: (chunks) => <span style={{ color:"#a1a1aa", fontWeight:600 }}>{chunks}</span> })}
            </p>
          </div>

          {/* Section label */}
          <p className="w-enter" style={{ animationDelay:"140ms", fontSize:11, color:"#52525b", fontWeight:700, textTransform:"uppercase", letterSpacing:"0.12em", margin:0 }}>
            {t("choosePlan")}
          </p>

          {/* Plan grid */}
          <div className="w-enter" style={{ animationDelay:"240ms", display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, width:"100%", alignItems:"stretch" }}>
            {WELCOME_PLANS.map(plan => {
              const Icon = plan.icon;
              return (
                <div key={plan.id} className="w-card" style={{
                  background: plan.highlight ? "#18181b" : "rgba(24,24,27,0.6)",
                  border: plan.highlight ? "1px solid #52525b" : "1px solid #27272a",
                  borderRadius: 14,
                  padding: "20px 18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 0,
                  position: "relative",
                  boxShadow: plan.highlight ? "0 0 0 1px rgba(255,255,255,0.05), inset 0 1px 0 rgba(255,255,255,0.04)" : "none",
                }}>
                  {/* Popular badge */}
                  {"badge" in plan && plan.badge && (
                    <div style={{ position:"absolute", top:-1, right:16, background:"#fff", borderRadius:"0 0 8px 8px", padding:"3px 10px" }}>
                      <span style={{ fontSize:9, fontWeight:800, color:"#09090b", letterSpacing:"0.08em" }}>{t("popularBadge")}</span>
                    </div>
                  )}

                  {/* Icon + name */}
                  <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:12 }}>
                    <div style={{ width:32, height:32, borderRadius:8, background:"#27272a", border:"1px solid #3f3f46", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
                      <Icon style={{ width:16, height:16, color:"#a1a1aa" }} />
                    </div>
                    <div>
                      <p style={{ fontSize:13, fontWeight:700, color:"#fff", margin:0, lineHeight:1.2 }}>{plan.name}</p>
                      <div style={{ display:"flex", alignItems:"baseline", gap:2, marginTop:1 }}>
                        <span style={{ fontSize:18, fontWeight:800, color:"#fff", letterSpacing:"-0.03em" }}>{plan.price}</span>
                        {plan.period && <span style={{ fontSize:11, color:"#71717a" }}>{plan.period}</span>}
                      </div>
                    </div>
                  </div>

                  {/* Annual note */}
                  {plan.annualNote && (
                    <p style={{ fontSize:10, color:"#52525b", margin:"0 0 10px 0" }}>{t(`plans.${plan.id}.annualNote`)}</p>
                  )}

                  {/* Description */}
                  <p style={{ fontSize:11, color:"#71717a", lineHeight:1.5, margin:"0 0 14px 0", flexGrow:0 }}>
                    {t(`plans.${plan.id}.desc`)}
                  </p>

                  {/* Features */}
                  <div style={{ borderTop:"1px solid #27272a", paddingTop:12, marginBottom:14, display:"flex", flexDirection:"column", gap:8, flex:1 }}>
                    {plan.features.map((f, fi) => (
                      <div key={f} style={{ display:"flex", alignItems:"flex-start", gap:7 }}>
                        <CheckCircle2 style={{ width:12, height:12, color:"#52525b", flexShrink:0, marginTop:1 }} />
                        <span style={{ fontSize:11, color:"#a1a1aa", lineHeight:1.4 }}>{t(`plans.${plan.id}.feature${fi + 1}`)}</span>
                      </div>
                    ))}
                    {plan.limits && (
                      <p style={{ fontSize:10, color:"#3f3f46", margin:"4px 0 0 0", paddingLeft:19 }}>{t(`plans.${plan.id}.limits`)}</p>
                    )}
                  </div>

                  {/* CTA */}
                  {plan.kind === "free" ? (
                    <button
                      onClick={() => onAction("free", plan.id)}
                      className="w-btn-ghost"
                      style={{ width:"100%", padding:"9px 0", borderRadius:9, border:"1px solid #3f3f46", background:"transparent", color:"#71717a", fontSize:13, fontWeight:600, cursor:"pointer" }}
                    >
                      {t(`plans.${plan.id}.cta`)}
                    </button>
                  ) : plan.kind === "contact" ? (
                    <button
                      onClick={() => onAction("contact", plan.id)}
                      className="w-btn-white"
                      style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:5, width:"100%", padding:"9px 0", borderRadius:9, border:"none", background:"#fff", color:"#09090b", fontSize:13, fontWeight:600, cursor:"pointer" }}
                    >
                      {t(`plans.${plan.id}.cta`)} <ArrowUpRight style={{ width:12, height:12 }} />
                    </button>
                  ) : (
                    <button
                      onClick={() => onAction("upgrade", plan.id)}
                      className="w-btn-white"
                      style={{ width:"100%", padding:"9px 0", borderRadius:9, border:"none", background:"#fff", color:"#09090b", fontSize:13, fontWeight:600, cursor:"pointer" }}
                    >
                      {t(`plans.${plan.id}.cta`)}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Footer */}
          <p className="w-enter" style={{ animationDelay:"360ms", fontSize:11, color:"#3f3f46", margin:0 }}>
            {t("welcomeFooter")}
          </p>
        </div>
      </div>
    </>
  );
}

/* ─────────────────────────────────────────────────────────────────────────── */

export default function OnboardingPage() {
  const t = useTranslations("onboarding");
  const router = useRouter();
  const { refresh: refreshRole } = useRoleContext();
  // Stable ref so the polling effect doesn't restart when refreshRole changes reference
  const refreshRoleRef = useRef(refreshRole);
  useEffect(() => { refreshRoleRef.current = refreshRole; }, [refreshRole]);

  const [companyName,   setCompanyName]   = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [wsEdited,      setWsEdited]      = useState(false);
  const [userName,      setUserName]      = useState("");
  const [userEmail,     setUserEmail]     = useState("");
  const [avatarUrl,     setAvatarUrl]     = useState("");

  const [loading,    setLoading]    = useState(false);
  const [checking,   setChecking]   = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [error,      setError]      = useState("");
  // "form" → "welcome" → "setting_up" → dashboard
  const [step, setStep] = useState<"form" | "welcome" | "setting_up">("form");

  /* ── Auth + workspace guard ─────────────────────────────────────────────── */
  useEffect(() => {
    const checkAuth = async () => {
      // Check if this is an OTP-only user (email in URL + verified cookie)
      const params = new URLSearchParams(window.location.search);
      const emailParam = params.get("email");
      const hasOtpCookie = document.cookie.includes("zv_otp_verified=1");

      if (emailParam && hasOtpCookie) {
        setUserName(emailParam.split("@")[0]);
        setUserEmail(emailParam);
        setChecking(false);
        return;
      }

      // Check for existing Supabase session (OAuth path)
      const { data } = await supabase.auth.getUser();
      const user = data?.user;
      if (!user) { router.replace("/login"); return; }

      setUserName(
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        user.email?.split("@")[0] ||
        "there",
      );
      setUserEmail(user.email ?? "");
      setAvatarUrl(user.user_metadata?.avatar_url ?? "");

      const res = await api.get("/api/v1/user/context").catch(() => null);
      if (res?.success && res.data?.workspace_id) {
        router.replace("/dashboard");
      } else {
        setChecking(false);
      }
    };

    checkAuth();
  }, [router]);

  /* ── Auto-suggest workspace name ────────────────────────────────────────── */
  useEffect(() => {
    if (!wsEdited && companyName.trim()) {
      setWorkspaceName(`${companyName.trim()}'s Workspace`);
    }
  }, [companyName, wsEdited]);

  /* ── Sign out ────────────────────────────────────────────────────────────── */
  const handleSignOut = async () => {
    setSigningOut(true);
    try { localStorage.removeItem("zv_role_cache"); } catch {}
    await supabase.auth.signOut();
    router.replace("/login");
  };

  /* ── Block browser back once workspace creation starts ─────────────────── */
  useEffect(() => {
    if (step === "form") return;
    window.history.pushState(null, "", window.location.href);
    const block = () => window.history.pushState(null, "", window.location.href);
    window.addEventListener("popstate", block);
    return () => window.removeEventListener("popstate", block);
  }, [step]);

  /* ── Poll while building screen is shown ────────────────────────────────── */
  // Fires immediately, retries every 2 s.
  // Refreshes RoleContext BEFORE navigating so dashboard never sees stale NO_WORKSPACE.
  useEffect(() => {
    if (step !== "setting_up") return;
    let active = true;
    let navigated = false; // separate flag — not reset by effect cleanup

    const go = async () => {
      if (navigated) return;
      navigated = true;
      try { localStorage.removeItem("zv_role_cache"); } catch {}
      await refreshRoleRef.current(); // update RoleContext with fresh workspace data
      router.replace("/dashboard"); // navigate regardless of active — we already committed
    };

    // 2-minute hard deadline
    const deadline = setTimeout(go, 120_000);

    const poll = async () => {
      if (!active || navigated) return;
      try {
        const res = await api.get("/api/v1/user/context").catch(() => null);
        if (!active || navigated) return;
        if (res?.success && res.data?.workspace_id) {
          clearTimeout(deadline);
          go(); // fire-and-forget; navigated flag prevents double-call
          return;
        }
      } catch {}
      if (active && !navigated) setTimeout(poll, 30000);
    };

    poll();
    return () => { active = false; clearTimeout(deadline); };
  }, [step, router]);

  /* ── Submit ──────────────────────────────────────────────────────────────── */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !workspaceName.trim()) return;
    setLoading(true);
    setError("");

    try {
      const isOtpUser = document.cookie.includes("zv_otp_verified=1") && !document.cookie.includes("zv_auth=1");

      if (isOtpUser) {
        // OTP-only path (OAuth users who haven't signed in yet): create org + workspace
        const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";
        const response = await fetch(`${backendUrl}/api/v1/onboarding/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: userEmail,
            fullName: userName,
            company_name: companyName.trim(),
            workspace_name: workspaceName.trim(),
          }),
        });
        const res = await response.json().catch(() => ({}));
        if (!response.ok || !res.success) {
          setError(localizeServerError(res.error || res.message) || t("setupFailed"));
          return;
        }

        // Sign in with the temp password
        const tempPwd = res.data?.temp_password;
        if (tempPwd) {
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: userEmail,
            password: tempPwd,
          });
          if (signInError) {
            setError(t("signInFailed"));
            return;
          }
          document.cookie = "zv_auth=1; path=/; SameSite=Lax; max-age=3600";
        }
      } else {
        // Authenticated path (OAuth): use existing endpoint
        const res = await api.post("/api/v1/onboarding/setup", {
          company_name:   companyName.trim(),
          workspace_name: workspaceName.trim(),
        });

        if (!res.success) {
          const errMsg = typeof res.data?.error === 'object' ? res.data.error.message : res.data?.error;
          setError(localizeServerError(errMsg) || res.error || t("genericError"));
          return;
        }
      }

      try { localStorage.removeItem("zv_role_cache"); } catch {}
      setStep("welcome");
    } catch {
      setError(t("connectionError"));
    } finally {
      setLoading(false);
    }
  };

  /* ── Handle plan selection from welcome screen ──────────────────────────── */
  const handleWelcomeAction = (kind: PlanKind, _planId: string) => {
    if (kind === "contact") {
      window.open("mailto:sales@zoikogroup.com?subject=Vertex Corporate Inquiry", "_blank");
    }
    // All plans (free, upgrade, contact) proceed to the building screen next
    setStep("setting_up");
  };

  if (checking) return <div className="min-h-screen bg-[#09090b]" />;

  /* ── Welcome + plan selection (shown immediately after API success) ─────── */
  if (step === "welcome") {
    return (
      <WelcomeScreen
        userName={userName}
        workspaceName={workspaceName}
        onAction={handleWelcomeAction}
      />
    );
  }

  /* ── Building screen — polls workspace, redirects when ready or 2 min up ── */
  if (step === "setting_up") {
    return <WorkspaceSetupScreen />;
  }

  /* ── Main onboarding form ───────────────────────────────────────────────── */
  return (
    // body is overflow:hidden app-wide (dashboard scrolls its own panel), so this
    // page must be its own scroll container or the form below the fold is unreachable.
    <div className="h-screen overflow-y-auto bg-white text-black antialiased flex flex-col">

      {/* Top bar */}
      <header className="flex items-center justify-between px-6 sm:px-10 py-5 border-b border-neutral-100">
        <Image
          src="/images/logos/zoikovertexlogo.png"
          alt="ZoikoVertex"
          width={136}
          height={28}
          className="h-7 w-auto"
        />

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full border border-neutral-200 bg-neutral-50">
            {avatarUrl ? (
              <Image src={avatarUrl} width={20} height={20} className="w-5 h-5 rounded-full object-cover" alt="" unoptimized />
            ) : (
              <div className="w-5 h-5 rounded-full bg-neutral-300 flex items-center justify-center text-[9px] font-bold text-white uppercase">
                {userName.charAt(0)}
              </div>
            )}
            <span className="text-xs font-medium text-neutral-700 max-w-[160px] truncate">
              {userEmail}
            </span>
          </div>

          <button
            onClick={handleSignOut}
            disabled={signingOut}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-neutral-200 text-xs font-semibold text-neutral-600 hover:border-neutral-400 hover:text-black transition-all disabled:opacity-50"
          >
            {signingOut
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
              : <LogOut className="w-3.5 h-3.5" />
            }
            {t("signOut")}
          </button>
        </div>
      </header>

      {/* Body */}
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-[440px]">

          {/* Step indicator */}
          <div className="flex items-center gap-2 mb-8">
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded-full bg-black flex items-center justify-center">
                <span className="text-[10px] font-bold text-white">1</span>
              </div>
              <span className="text-xs font-semibold text-black">{t("stepSetup")}</span>
            </div>
            <div className="flex-1 h-px bg-neutral-200" />
            <div className="flex items-center gap-1.5 opacity-40">
              <div className="w-6 h-6 rounded-full border border-neutral-300 flex items-center justify-center">
                <span className="text-[10px] font-semibold text-neutral-400">2</span>
              </div>
              <span className="text-xs font-semibold text-neutral-400">{t("stepDashboard")}</span>
            </div>
          </div>

          {/* Greeting */}
          <div className="mb-8">
            <h1 className="text-3xl font-extrabold tracking-tight text-black leading-tight">
              {t("welcome", { name: userName.split(" ")[0] })}
            </h1>
            <p className="mt-2 text-sm text-neutral-500 leading-relaxed">
              {t("intro")}
            </p>
          </div>

          {/* Error */}
          {error && (
            <div className="mb-5 px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-widest text-neutral-400 mb-1.5">
                {t("companyName")}
              </label>
              <div className="relative">
                <Building2 className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoFocus
                  value={companyName}
                  onChange={e => setCompanyName(e.target.value)}
                  placeholder={t("companyPlaceholder")}
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-neutral-200 bg-white text-sm text-black placeholder:text-neutral-400 outline-none transition focus:border-black focus:ring-2 focus:ring-black/10"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-widest text-neutral-400 mb-1.5">
                {t("workspaceName")}
              </label>
              <div className="relative">
                <Layers className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 pointer-events-none" />
                <input
                  type="text"
                  required
                  value={workspaceName}
                  onChange={e => { setWorkspaceName(e.target.value); setWsEdited(true); }}
                  placeholder={t("workspacePlaceholder")}
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-neutral-200 bg-white text-sm text-black placeholder:text-neutral-400 outline-none transition focus:border-black focus:ring-2 focus:ring-black/10"
                />
              </div>
              <p className="mt-1.5 text-[11px] text-neutral-400 pl-1">
                {t("renameHint")}
              </p>
            </div>

            <div className="rounded-xl border border-neutral-100 bg-neutral-50 p-4 space-y-2.5">
              {PERKS.map(({ icon: Icon, text, textKey }) => (
                <div key={text} className="flex items-center gap-3">
                  <div className="w-7 h-7 rounded-lg bg-black flex items-center justify-center shrink-0">
                    <Icon className="w-3.5 h-3.5 text-white" />
                  </div>
                  <span className="text-xs text-neutral-600">{t(textKey)}</span>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading || !companyName.trim() || !workspaceName.trim()}
              className="w-full h-12 bg-black hover:bg-neutral-800 active:scale-[0.99] text-white text-sm font-bold rounded-xl transition-all duration-150 flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t("creating")}
                </>
              ) : (
                <>
                  {t("continueToDashboard")}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

          </form>

          <p className="mt-6 text-center text-[11px] text-neutral-400">
            {t.rich("tos", {
              terms: (chunks) => <Link href="/terms" className="text-neutral-600 font-semibold hover:text-black underline underline-offset-2">{chunks}</Link>,
              privacy: (chunks) => <Link href="/privacy" className="text-neutral-600 font-semibold hover:text-black underline underline-offset-2">{chunks}</Link>,
            })}
          </p>
        </div>
      </main>

      <footer className="px-6 py-4 border-t border-neutral-100 text-center">
        <p className="text-[11px] text-neutral-400">
          {t("copyright", { year: String(new Date().getFullYear()) })}
        </p>
      </footer>
    </div>
  );
}
