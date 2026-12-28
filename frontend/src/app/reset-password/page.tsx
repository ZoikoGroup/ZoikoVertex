"use client";

import { useState } from "react";
import { ArrowLeft, Send, Loader2, Mail } from "lucide-react";
import SplitAuthLayout, {
  CardTitle, ErrorBox, inputCls, labelCls, primaryCls, secondaryCls,
} from "@/components/auth/SplitAuthLayout";
import Link from "next/link";

export default function ResetPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";
      const res = await fetch(`${backendUrl}/api/v1/auth/password-reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not send reset link. Please try again.");
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SplitAuthLayout active="/reset-password">
      <div className="min-[68.75rem]:pt-[26px]">
        {!success ? (
          <>
            <CardTitle title="Forgot your password?" subtitle="Enter your work email and we'll send you a secure reset link." />
            <ErrorBox message={error} />

            <form onSubmit={handleReset} className="mt-6 space-y-3">
              <div>
                <label htmlFor="email" className={labelCls}>Work email</label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sarah@company.com"
                  className={inputCls}
                />
              </div>

              <button type="submit" disabled={loading} className={primaryCls}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Send reset link
              </button>

              <Link href="/login" className={secondaryCls}>
                <ArrowLeft className="h-4 w-4" />
                Back to sign in
              </Link>
            </form>
          </>
        ) : (
          <div className="flex flex-col items-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-blue-50">
              <Mail className="h-6 w-6 text-[#1d5fe0]" />
            </div>
            <CardTitle
              title="Check your inbox"
              subtitle={<>If an account exists for <span className="font-medium text-slate-900">{email}</span>,<br />you&apos;ll receive a reset link within a few minutes.</>}
            />
            <Link href="/login" className={`${secondaryCls} mt-6`}>
              <ArrowLeft className="h-4 w-4" />
              Back to sign in
            </Link>
          </div>
        )}
      </div>
    </SplitAuthLayout>
  );
}
