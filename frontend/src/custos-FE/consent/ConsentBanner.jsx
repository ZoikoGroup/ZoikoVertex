import { useStore } from "../store/useStore";
import { useConsent } from "./ConsentContext";

// Linked second-layer policy documents. Point these at the published pages
// when available; defaults use the existing privacy route to avoid dead links.
const COOKIE_POLICY_URL = "/privacy";
const PRIVACY_POLICY_URL = "/privacy";

export default function ConsentBanner() {
  const theme = useStore((s) => s.theme);
  const isDark = theme !== "light";
  const { needsChoice, prefsOpen, acceptAll, rejectAll, openPreferences, gpc } =
    useConsent();

  // No consent is inferred from dismiss/scroll/timeout: the banner persists
  // until an explicit choice is made. While the preferences modal is open the
  // banner steps aside to avoid stacking.
  if (!needsChoice || prefsOpen) return null;

  // Equal visual prominence/effort for approval and refusal (section 2).
  const equalButton = `flex-1 rounded-xl px-4 py-2.5 text-sm font-bold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
    isDark
      ? "bg-[rgba(23,51,124,0.6)] text-[#d8eeff] ring-offset-[#0a1628] hover:bg-[rgba(23,51,124,0.85)] focus-visible:ring-[#4db8ff] border border-[rgba(77,184,255,0.35)]"
      : "bg-[rgba(43,154,217,0.12)] text-[#17337c] ring-offset-white hover:bg-[rgba(43,154,217,0.2)] focus-visible:ring-[#2b9ad9] border border-[rgba(43,154,217,0.35)]"
  }`;

  const linkClass = isDark
    ? "underline decoration-dotted underline-offset-2 text-[#8ccdff] hover:text-[#bfe3ff]"
    : "underline decoration-dotted underline-offset-2 text-[#1a5fa8] hover:text-[#17337c]";

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Cookie consent"
      className="absolute inset-x-0 bottom-0 z-[60] px-3 pb-3 pt-2"
    >
      <div
        className={`mx-auto w-full max-w-2xl rounded-2xl border p-4 shadow-2xl backdrop-blur ${
          isDark
            ? "border-[rgba(77,184,255,0.25)] bg-[rgba(10,22,40,0.98)] text-[#c8dafc]"
            : "border-[rgba(43,154,217,0.3)] bg-white/98 text-[#17337c]"
        }`}
        style={{ animation: "panelIn 0.18s ease both" }}
      >
        <p
          className={`text-[0.72rem] font-black uppercase tracking-widest ${
            isDark ? "text-[#4db8ff]" : "text-[#2b9ad9]"
          }`}
        >
          Your privacy matters
        </p>

        <p className="mt-2 text-[0.82rem] leading-6">
          We use <strong>essential cookies</strong> and similar technologies to
          keep Custos secure and functioning correctly. With your permission, we
          also use <strong>optional</strong> technologies to remember your
          preferences. You can accept or reject optional cookies, choose your
          preferences, or change your choices at any time through{" "}
          <strong>Cookie Settings</strong>.
        </p>

        {gpc ? (
          <p
            className={`mt-2 rounded-lg px-2.5 py-1.5 text-[0.7rem] ${
              isDark
                ? "bg-[rgba(77,184,255,0.08)] text-[#8ccdff]"
                : "bg-[rgba(43,154,217,0.08)] text-[#1a5fa8]"
            }`}
          >
            A Global Privacy Control signal was detected, so optional
            technologies stay off unless you turn them on.
          </p>
        ) : null}

        <div className="mt-2 flex flex-wrap gap-3 text-[0.72rem]">
          <a
            href={COOKIE_POLICY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            Cookie Policy
          </a>
          <a
            href={PRIVACY_POLICY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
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
          className={`mt-2 w-full rounded-xl px-4 py-2 text-[0.78rem] font-semibold transition-all focus:outline-none focus-visible:ring-2 ${
            isDark
              ? "text-[#8ccdff] hover:bg-[rgba(43,154,217,0.1)] focus-visible:ring-[#4db8ff]"
              : "text-[#1a5fa8] hover:bg-[rgba(43,154,217,0.08)] focus-visible:ring-[#2b9ad9]"
          }`}
        >
          Manage Preferences
        </button>
      </div>
    </div>
  );
}
