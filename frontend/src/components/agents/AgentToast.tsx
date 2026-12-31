"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, PowerOff, X } from "lucide-react";
import { useTranslations } from "next-intl";

export type AgentToastTone = "success" | "warning" | "error";

export interface AgentToastData {
  id: number;
  title: string;
  description?: string;
  tone: AgentToastTone;
}

const TONE: Record<AgentToastTone, { icon: typeof CheckCircle2; accent: string; badge: string }> = {
  success: { icon: CheckCircle2, accent: "bg-emerald-500", badge: "bg-emerald-500/15 text-emerald-500" },
  warning: { icon: PowerOff,     accent: "bg-amber-500",   badge: "bg-amber-500/15 text-amber-500" },
  error:   { icon: AlertCircle,  accent: "bg-rose-500",    badge: "bg-rose-500/15 text-rose-500" },
};

/**
 * Agent Studio toast: a theme-aware card that drops in below the app header
 * (never over it), with a title, an optional one-line explanation, a close
 * button and a countdown bar. Hovering pauses the countdown; the bar's
 * animation end is what dismisses it, so bar and timer never drift apart.
 */
export default function AgentToast({
  toast,
  onClose,
  duration = 5000,
}: {
  toast: AgentToastData;
  onClose: () => void;
  duration?: number;
}) {
  const tCommon = useTranslations("common");
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);

  const dismiss = useCallback(() => {
    setVisible(false);
    setTimeout(onClose, 200);
  }, [onClose]);

  useEffect(() => {
    setMounted(true);
    const show = setTimeout(() => setVisible(true), 10);
    return () => clearTimeout(show);
  }, []);

  if (!mounted) return null;

  const t = TONE[toast.tone];
  const Icon = t.icon;

  return createPortal(
    <div
      className="pointer-events-none fixed right-4 z-[9999] w-[min(380px,calc(100vw-2rem))] sm:right-6"
      style={{ top: "calc(var(--app-header-height, 64px) + 16px)" }}
    >
      <div
        role={toast.tone === "error" ? "alert" : "status"}
        aria-live={toast.tone === "error" ? "assertive" : "polite"}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={`pointer-events-auto relative flex overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--surface)] shadow-2xl shadow-black/20 transition-all duration-200 ease-out ${
          visible ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"
        }`}
      >
        <span aria-hidden className={`w-1 shrink-0 ${t.accent}`} />
        <div className="flex flex-1 items-start gap-3 py-3.5 pl-3.5 pr-3">
          <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${t.badge}`}>
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-sm font-semibold leading-5 text-[var(--foreground)] break-words">{toast.title}</p>
            {toast.description && (
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--foreground-muted)] break-words">
                {toast.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label={tCommon("dismissNotification")}
            className="-mr-1 -mt-0.5 shrink-0 rounded-md p-1 text-[var(--foreground-muted)] transition hover:bg-[var(--background)] hover:text-[var(--foreground)] focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400/60"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--border)]">
          <div
            className={`h-full ${t.accent}`}
            style={{
              animation: `toast-shrink ${duration}ms linear forwards`,
              animationPlayState: hovered ? "paused" : "running",
            }}
            onAnimationEnd={dismiss}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
