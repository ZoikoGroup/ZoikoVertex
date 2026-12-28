"use client";

import { useState, useEffect, Suspense } from "react";
import { Eye, EyeOff, Loader2, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase, isSupabaseReady } from "@/lib/supabase";
import { api } from "@/lib/api";
import SplitAuthLayout, { CardTitle, Divider, ErrorBox, SocialProviders, inputCls } from "@/components/auth/SplitAuthLayout";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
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

  if (checking) return <SplitAuthLayout active="/login">{null}</SplitAuthLayout>;

  return (
    <SplitAuthLayout active="/login">
            <div className="min-[68.75rem]:pt-[26px]">
              <CardTitle title="Welcome back!" subtitle="Sign in to your ZoikoVertex account." />
              <ErrorBox message={error} />
              <SocialProviders onOAuth={handleOAuth} disabled={loading} />
              <Divider label="or sign in with email" />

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
    </SplitAuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
