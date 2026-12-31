"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  ArrowRight, ArrowLeft, Loader2, Mail,
  Eye, EyeOff,
} from "lucide-react";
import SplitAuthLayout, {
  CardTitle, Divider, ErrorBox, SocialProviders,
  inputCls, labelCls, primaryCls, secondaryCls, linkCls,
} from "@/components/auth/SplitAuthLayout";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useTranslations } from "next-intl";
import { localizeServerError } from "@/lib/i18nfx/serverErrors";
// Note: supabaseAdmin is only available on the backend, for frontend we'll use a different approach
// We'll call a backend endpoint to resend verification emails

/* ΓöÇΓöÇ Password strength ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */
function calcStrength(pwd: string): number {
  let s = 0;
  if (pwd.length >= 8)            s++;
  if (/[A-Z]/.test(pwd))          s++;
  if (/[0-9]/.test(pwd))          s++;
  if (/[^A-Za-z0-9]/.test(pwd))   s++;
  return s;
}

const STRENGTH_COLORS = ["bg-rose-500", "bg-orange-400", "bg-yellow-400", "bg-emerald-400"];

/* ΓöÇΓöÇ Step dot indicator ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */
function StepDots({ current, total }: { current: number; total: number }) {
  return (
    <div className="mt-3 flex items-center justify-center gap-2">
      {Array.from({ length: total }).map((_, i) => {
        const done    = i < current - 1;
        const active  = i === current - 1;
        return (
          <div
            key={i}
            className={[
              "rounded-full transition-all duration-300",
              done   ? "w-2.5 h-2.5 bg-emerald-400" :
              active ? "w-6 h-2.5 bg-[#1d5fe0]" :
                       "w-2.5 h-2.5 bg-slate-300",
            ].join(" ")}
          />
        );
      })}
    </div>
  );
}

/* ΓöÇΓöÇ OTP input boxes ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */
function OtpInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const t = useTranslations("authSignup");
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const handleKey = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !value[idx] && idx > 0) {
      refs.current[idx - 1]?.focus();
    }
  };

  const handleChange = (idx: number, char: string) => {
    const digit = char.replace(/\D/g, "").slice(-1);
    const next = [...value];
    next[idx] = digit;
    onChange(next);
    if (digit && idx < 5) refs.current[idx + 1]?.focus();
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const digits = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6).split("");
    const next = [...value];
    digits.forEach((d, i) => { next[i] = d; });
    onChange(next);
    const lastFilled = Math.min(digits.length, 5);
    refs.current[lastFilled]?.focus();
  };

  return (
    <div className="flex gap-1 sm:gap-2 justify-center">
      {[0, 1, 2, 3, 4, 5].map((idx) => (
        <input
          key={idx}
          ref={(el) => { refs.current[idx] = el; }}
          type="text"
          inputMode="numeric"
          maxLength={1}
          value={value[idx]}
          onChange={(e) => handleChange(idx, e.target.value)}
          onKeyDown={(e) => handleKey(idx, e)}
          onPaste={idx === 0 ? handlePaste : undefined}
          aria-label={t("digitN", { n: idx + 1 })}
          className="h-12 w-9 rounded-lg border bg-white text-center text-xl font-semibold text-slate-900 outline-none transition focus:ring-2 focus:ring-[#1d5fe0]/30 sm:w-11"
          style={{ borderColor: value[idx] ? "#1d5fe0" : undefined }}
        />
      ))}
    </div>
  );
}

/* ΓöÇΓöÇ Main component ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */
export default function SignupPage() {
  const t = useTranslations("authSignup");
  const router = useRouter();
  const [step, setStep]   = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState("");

  /* Step 1 */
  const [firstName, setFirstName]   = useState("");
  const [lastName, setLastName]     = useState("");
  const [email, setEmail]           = useState("");
  const [company, setCompany]       = useState("");

  /* Step 2 */
  const [password, setPassword]     = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [showPwd, setShowPwd]       = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [agreedToS, setAgreedToS]   = useState(false);
  const strength                    = calcStrength(password);

  /* Step 3 */
  const [otp, setOtp]               = useState(["", "", "", "", "", ""]);
  const [resendTimer, setResendTimer] = useState(0);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState("");

  /* Resend countdown */
  useEffect(() => {
    if (resendTimer <= 0) return;
    const t = setTimeout(() => setResendTimer((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendTimer]);

  /* OAuth */
  const handleOAuth = async (provider: "google") => {
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) { setError(error.message); setLoading(false); }
  };

  const handleStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setStep(2);
  };

  const handleStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) { setError(t("tooShort")); return; }
    if (password !== confirmPwd) { setError(t("mismatch")); return; }
    if (strength < 3) { setError(t("tooWeak")); return; }
    if (!agreedToS) { setError(t("mustAgree")); return; }
    setLoading(true);
    try {
      // Public endpoint ΓÇö no auth token required, use raw fetch
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";
      const response = await fetch(`${backendUrl}/api/v1/auth/otp/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (response.status === 409) {
        router.push(`/login?email=${encodeURIComponent(email.trim())}`);
        return;
      }
      const res = await response.json().catch(() => ({}));
      if (response.ok && res.success) {
        setStep(3);
        setResendTimer(60);
      } else {
        setError(localizeServerError(res.error) || t("sendFailed", { status: response.status }));
      }
    } catch (err: any) {
      setError(err.message || t("networkErrorRetry"));
    } finally {
      setLoading(false);
    }
  };

  /* Step 3 -> 4 (verify OTP, create account, sign in) */
  const handleVerifyOtp = async () => {
    const code = otp.join("");
    if (code.length !== 6) { setVerifyError(t("enterFullCode")); return; }
    setVerifying(true);
    setVerifyError("");
    setLoading(true);
    try {
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";
      const response = await fetch(`${backendUrl}/api/v1/auth/otp/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          code,
          newPassword: password,
          fullName: `${firstName} ${lastName}`.trim(),
        }),
      });
      const res = await response.json().catch(() => ({}));
      if (response.ok && res.success) {
        // Auth user was created at OTP verify — sign in with their chosen password
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) {
          // Account is created — don't dead-end on this screen. Send them to
          // login with the email prefilled so they can sign in with their password.
          router.push(`/login?email=${encodeURIComponent(email.trim())}`);
          return;
        }
        document.cookie = "zv_auth=1; path=/; SameSite=Lax; max-age=3600";
        // The email is verified: onboarding requires this cookie, without it the
        // proxy bounced the user to /auth/callback to enter a second OTP.
        document.cookie = "zv_otp_verified=1; path=/; SameSite=Lax; max-age=3600";
        window.location.href = `/onboarding`;
      } else {
        setVerifyError(res.error || t("verificationFailed"));
      }
    } catch {
      setVerifyError(t("networkError"));
    } finally {
      setVerifying(false);
      setLoading(false);
    }
  };

  const handleResend = async () => {
    try {
      setLoading(true);
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";
      const response = await fetch(`${backendUrl}/api/v1/auth/otp/resend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const res = await response.json().catch(() => ({}));
      if (response.ok && res.success) {
        setResendTimer(60);
        setOtp(["", "", "", "", "", ""]);
      } else {
        setError(localizeServerError(res.error) || t("resendFailed"));
      }
    } catch {
      setError(t("networkError"));
    } finally {
      setLoading(false);
    }
  };
  return (
    <SplitAuthLayout active="/signup">
        {/* STEP 1: Basic info */}
        {step === 1 && (
          <>
            <CardTitle title={t("step1Title")} subtitle={t("step1Subtitle")} />
            <ErrorBox message={error} />
            <SocialProviders onOAuth={handleOAuth} disabled={loading} />
            <Divider label={t("orSignUpWithEmail")} />

            <form onSubmit={handleStep1} className="space-y-3 min-[68.75rem]:space-y-2.5">
              <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="firstName" className={labelCls}>{t("firstNameLabel")}</label>
                <input id="firstName" type="text" required autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)}
                  placeholder={t("firstNamePlaceholder")} className={inputCls} />
              </div>
              <div>
                <label htmlFor="lastName" className={labelCls}>{t("lastNameLabel")}</label>
                <input id="lastName" type="text" required autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)}
                  placeholder={t("lastNamePlaceholder")} className={inputCls} />
              </div>
              </div>
              <div>
                <label htmlFor="email" className={labelCls}>{t("workEmailLabel")}</label>
                <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("emailPlaceholder")} className={inputCls} />
              </div>
              <div>
                <label htmlFor="company" className={labelCls}>{t("companyNameLabel")}</label>
                <input id="company" type="text" required autoComplete="organization" value={company} onChange={(e) => setCompany(e.target.value)}
                  placeholder={t("companyPlaceholder")} className={inputCls} />
              </div>
              <button type="submit" className={primaryCls}>
                {t("continue")} <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <p className="mt-3 text-center text-[13px] text-slate-600">
              {t("alreadyHaveAccount")}{" "}
              <Link href="/login" className={linkCls}>{t("signIn")}</Link>
            </p>
            <StepDots current={1} total={4} />
          </>
        )}

        {/* STEP 2: Password */}
        {step === 2 && (
          <form onSubmit={handleStep2} className="space-y-4">
            <div>
              <CardTitle title={t("step2Title")} subtitle={t("step2Subtitle")} />
              <ErrorBox message={error} />
            </div>

            <div>
              <label htmlFor="password" className={labelCls}>{t("password")}</label>
              <div className="relative">
                <input id="password" type={showPwd ? "text" : "password"} required autoComplete="new-password" value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t("passwordPlaceholder")}
                  className={`${inputCls} pr-12`} />
                <button type="button" onClick={() => setShowPwd(!showPwd)}
                  aria-label={showPwd ? t("hidePassword") : t("showPassword")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 transition hover:text-slate-800">
                  {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {/* Strength bar */}
              <div className="mt-1.5 flex gap-1">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                    i < strength ? STRENGTH_COLORS[strength - 1] : "bg-slate-200"
                  }`} />
                ))}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">{t("passwordHint")}</p>
            </div>
            <div>
              <label htmlFor="confirmPassword" className={labelCls}>{t("confirmPasswordLabel")}</label>
              <div className="relative">
                <input id="confirmPassword" type={showConfirm ? "text" : "password"} required autoComplete="new-password" value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder={t("confirmPlaceholder")}
                  className={`${inputCls} pr-12`} />
                <button type="button" onClick={() => setShowConfirm(!showConfirm)}
                  aria-label={showConfirm ? t("hidePassword") : t("showPassword")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 transition hover:text-slate-800">
                  {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* ToS checkbox */}
            <label className="flex cursor-pointer items-start gap-2 text-[13px] leading-relaxed text-slate-700">
              <input type="checkbox" checked={agreedToS} onChange={(e) => setAgreedToS(e.target.checked)}
                className="mt-1 h-4 w-4 shrink-0 accent-[#1d5fe0]" />
              <span>
                {t.rich("agreeTos", {
                  terms: (chunks) => <Link href="/terms" className={linkCls}>{chunks}</Link>,
                  privacy: (chunks) => <Link href="/privacy" className={linkCls}>{chunks}</Link>,
                })}
              </span>
            </label>

            <button type="submit" disabled={loading} className={primaryCls}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <>{t("createAccount")} <ArrowRight className="h-4 w-4" /></>}
            </button>

            <button type="button" onClick={() => { setStep(1); setError(""); }} className={secondaryCls}>
              <ArrowLeft className="h-4 w-4" /> {t("back")}
            </button>

            <p className="mt-3 text-center text-[13px] text-slate-600">
              {t("alreadyHaveAccount")}{" "}
              <Link href="/login" className={linkCls}>{t("signIn")}</Link>
            </p>
            <StepDots current={2} total={4} />
          </form>
        )}

        {/* STEP 3: OTP verification */}
        {step === 3 && (
          <div className="flex flex-col items-center text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-blue-50">
              <Mail className="h-6 w-6 text-[#1d5fe0]" />
            </div>

            <CardTitle
              title={t("checkInbox")}
              subtitle={<>{t("sentCodeTo")}<br /><span className="font-medium text-slate-900">{email}</span></>}
            />
            <ErrorBox message={error} />

            <div className="my-6">
              <OtpInput value={otp} onChange={setOtp} />
            </div>

            {verifyError && (
              <div className="mb-4 w-full">
                <ErrorBox message={verifyError} />
              </div>
            )}

            <button type="button" onClick={handleVerifyOtp} disabled={verifying || otp.join("").length !== 6} className={primaryCls}>
              {verifying ? <Loader2 className="h-4 w-4 animate-spin" /> : t("verifyContinue")}
            </button>

            <p className="mt-4 text-[13px] text-slate-600">
              {t("didntReceive")}{" "}
              {resendTimer > 0 ? (
                <span className="text-slate-500">{t("resendIn", { seconds: resendTimer })}</span>
              ) : (
                <button type="button" onClick={handleResend} className={linkCls}>{t("resendCode")}</button>
              )}
            </p>

            <StepDots current={3} total={4} />
            <p className="mt-3 text-center text-[13px] text-slate-600">
              {t("alreadyHaveAccount")}{" "}
              <Link href="/login" className={linkCls}>{t("signIn")}</Link>
            </p>
          </div>
        )}

        {/* STEP 4: no longer used — redirects to /onboarding */}
    </SplitAuthLayout>
  );
}
