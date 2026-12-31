"use client";

import { useState } from "react";
import { ArrowLeft, Send, Loader2, Mail } from "lucide-react";
import SplitAuthLayout, {
  CardTitle, ErrorBox, inputCls, labelCls, primaryCls, secondaryCls,
} from "@/components/auth/SplitAuthLayout";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { localizeServerError } from "@/lib/i18nfx/serverErrors";

export default function ResetPasswordPage() {
  const t = useTranslations("authReset");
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
      if (!res.ok) throw new Error(localizeServerError(json.error) || t("sendLinkFailed"));
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || t("genericError"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SplitAuthLayout active="/reset-password">
      <div className="min-[68.75rem]:pt-[26px]">
        {!success ? (
          <>
            <CardTitle title={t("title")} subtitle={t("subtitle")} />
            <ErrorBox message={error} />

            <form onSubmit={handleReset} className="mt-6 space-y-3">
              <div>
                <label htmlFor="email" className={labelCls}>{t("workEmailLabel")}</label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("emailPlaceholder")}
                  className={inputCls}
                />
              </div>

              <button type="submit" disabled={loading} className={primaryCls}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {t("sendLink")}
              </button>

              <Link href="/login" className={secondaryCls}>
                <ArrowLeft className="h-4 w-4" />
                {t("backToSignIn")}
              </Link>
            </form>
          </>
        ) : (
          <div className="flex flex-col items-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-blue-50">
              <Mail className="h-6 w-6 text-[#1d5fe0]" />
            </div>
            <CardTitle
              title={t("checkInbox")}
              subtitle={<>{t.rich("sentBody1", { email, em: (chunks) => <span className="font-medium text-slate-900">{chunks}</span> })}<br />{t("sentBody2")}</>}
            />
            <Link href="/login" className={`${secondaryCls} mt-6`}>
              <ArrowLeft className="h-4 w-4" />
              {t("backToSignIn")}
            </Link>
          </div>
        )}
      </div>
    </SplitAuthLayout>
  );
}
