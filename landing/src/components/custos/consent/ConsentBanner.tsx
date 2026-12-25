"use client";

import { useConsent } from "./ConsentContext";

// First-layer consent notice. Rendered inside the Custos panel (which is a
// fixed, overflow-hidden container), so it stays scoped to the widget and never
// covers the rest of the website.
export default function ConsentBanner({ privacyUrl }: { privacyUrl: string }) {
  const { needsChoice, prefsOpen, acceptAll, rejectAll, openPreferences, gpc } =
    useConsent();

  // No consent is inferred from dismiss/scroll/timeout: the notice persists
  // until an explicit choice is made. While the preferences modal is open the
  // notice steps aside to avoid stacking.
  if (!needsChoice || prefsOpen) return null;

  // Reject and Accept carry equal visual prominence/effort (section 2).
  const equalButton =
    "flex-1 rounded-xl border border-[#D6E2F3] bg-[#F1F6FD] px-4 py-2.5 text-[13px] font-bold text-[#0B1B3F] transition-colors hover:border-[#2563EB] hover:bg-[#E3EDFB] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]";
  const linkClass =
    "underline decoration-dotted underline-offset-2 text-[#1D4ED8] hover:text-[#1E40AF]";

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Cookie consent"
      className="absolute inset-x-0 bottom-0 z-[60] px-3 pb-3 pt-2"
    >
      <div
        className="mx-auto w-full rounded-2xl border border-[#E5EAF2] bg-white/98 p-4 text-[#0B1B3F] shadow-[0_-8px_28px_rgba(15,35,80,0.18)] backdrop-blur"
        style={{ animation: "ztPopUp 0.18s ease both" }}
      >
        <p className="text-[0.68rem] font-black uppercase tracking-widest text-[#2563EB]">
          Your privacy matters
        </p>

        <p className="mt-2 text-[13px] leading-6 text-[#4B5563]">
          Custos uses <strong className="text-[#0B1B3F]">essential</strong> browser
          storage to keep this chat working. With your permission it also uses{" "}
          <strong className="text-[#0B1B3F]">optional</strong> storage to remember
          your conversation in this tab. You can accept or reject optional storage,
          choose your preferences, or change your choice any time from{" "}
          <strong className="text-[#0B1B3F]">Cookie Settings</strong>.
        </p>

        {gpc ? (
          <p className="mt-2 rounded-lg bg-[#F1F6FD] px-2.5 py-1.5 text-[11.5px] text-[#1D4ED8]">
            A Global Privacy Control signal was detected, so optional storage stays
            off unless you turn it on.
          </p>
        ) : null}

        <div className="mt-2 flex flex-wrap gap-3 text-[11.5px]">
          <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
            Privacy Policy
          </a>
        </div>

        {/* Reject and Accept carry equal prominence; Manage is a neutral third
            option — none pre-selected, none emphasised over refusal. */}
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={rejectAll} className={equalButton}>
            Reject All Optional
          </button>
          <button type="button" onClick={acceptAll} className={equalButton}>
            Accept All Optional
          </button>
        </div>
        <button
          type="button"
          onClick={openPreferences}
          className="mt-2 w-full rounded-xl px-4 py-2 text-[12.5px] font-semibold text-[#1D4ED8] transition-colors hover:bg-[#F1F6FD] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563EB]"
        >
          Manage Preferences
        </button>
      </div>
    </div>
  );
}
