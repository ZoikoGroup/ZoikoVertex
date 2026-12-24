import { useEffect, useRef, useState } from "react";
import { useStore } from "../store/useStore";
import { useConsent } from "./ConsentContext";

function Toggle({ checked, disabled, onChange, label, isDark }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
        isDark ? "ring-offset-[#0a1628]" : "ring-offset-white"
      } ${
        disabled
          ? "cursor-not-allowed opacity-60"
          : "cursor-pointer focus-visible:ring-[#4db8ff]"
      } ${
        checked
          ? "bg-[#2b9ad9]"
          : isDark
            ? "bg-[rgba(255,255,255,0.18)]"
            : "bg-[rgba(43,154,217,0.25)]"
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export default function ConsentPreferences() {
  const theme = useStore((s) => s.theme);
  const isDark = theme !== "light";
  const {
    prefsOpen,
    categories,
    purposes,
    closePreferences,
    acceptAll,
    rejectAll,
    savePreferences,
    gpc,
  } = useConsent();

  // Local, editable copy of optional toggles. Seeded from the current saved
  // purposes — for a first-time user that is all-OFF (no pre-ticked toggles).
  const [draft, setDraft] = useState(purposes);
  const panelRef = useRef(null);

  // Re-seed whenever the modal opens so it reflects the latest saved choice.
  useEffect(() => {
    if (prefsOpen) setDraft(purposes);
  }, [prefsOpen, purposes]);

  useEffect(() => {
    if (!prefsOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") closePreferences();
    };
    document.addEventListener("keydown", onKey);
    // Move focus into the dialog for screen-reader / keyboard users.
    const t = setTimeout(() => panelRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
  }, [prefsOpen, closePreferences]);

  if (!prefsOpen) return null;

  const setCat = (id, value) => setDraft((d) => ({ ...d, [id]: value }));

  const equalButton = `flex-1 rounded-xl px-4 py-2.5 text-sm font-bold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
    isDark
      ? "bg-[rgba(23,51,124,0.6)] text-[#d8eeff] ring-offset-[#0a1628] hover:bg-[rgba(23,51,124,0.85)] focus-visible:ring-[#4db8ff] border border-[rgba(77,184,255,0.35)]"
      : "bg-[rgba(43,154,217,0.12)] text-[#17337c] ring-offset-white hover:bg-[rgba(43,154,217,0.2)] focus-visible:ring-[#2b9ad9] border border-[rgba(43,154,217,0.35)]"
  }`;

  return (
    <div
      className="absolute inset-0 z-[70] flex items-end justify-center p-3 sm:items-center"
      style={{ background: "rgba(3,9,20,0.55)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closePreferences();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Privacy and Cookie Preferences"
        className={`w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl outline-none ${
          isDark
            ? "border-[rgba(77,184,255,0.25)] bg-[rgba(10,22,40,0.99)] text-[#c8dafc]"
            : "border-[rgba(43,154,217,0.3)] bg-white text-[#17337c]"
        }`}
        style={{ animation: "panelIn 0.18s ease both" }}
      >
        <div
          className={`flex items-center justify-between border-b px-4 py-3 ${
            isDark
              ? "border-[rgba(255,255,255,0.06)]"
              : "border-[rgba(43,154,217,0.14)]"
          }`}
        >
          <h2 className="text-[0.7rem] font-black uppercase tracking-widest text-[#4db8ff]">
            Privacy &amp; Cookie Preferences
          </h2>
          <button
            type="button"
            onClick={closePreferences}
            aria-label="Close preferences"
            className={`flex h-7 w-7 items-center justify-center rounded-[10px] border text-lg leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4db8ff] ${
              isDark
                ? "border-[rgba(255,255,255,0.07)] text-[#7ac8f0] hover:bg-[rgba(23,51,124,0.4)]"
                : "border-[rgba(43,154,217,0.2)] text-[#1a5fa8] hover:bg-[rgba(43,154,217,0.1)]"
            }`}
          >
            ×
          </button>
        </div>

        <div className="max-h-[52vh] overflow-y-auto px-4 py-3" style={{ scrollbarWidth: "thin" }}>
          {gpc ? (
            <p
              className={`mb-3 rounded-lg px-2.5 py-1.5 text-[0.7rem] ${
                isDark
                  ? "bg-[rgba(77,184,255,0.08)] text-[#8ccdff]"
                  : "bg-[rgba(43,154,217,0.08)] text-[#1a5fa8]"
              }`}
            >
              A Global Privacy Control signal was detected. Optional categories
              are off unless you explicitly turn them on here.
            </p>
          ) : null}

          {categories.map((cat) => {
            const checked = cat.required ? true : Boolean(draft[cat.id]);
            return (
              <div
                key={cat.id}
                className={`mb-2 rounded-xl border p-3 ${
                  isDark
                    ? "border-[rgba(255,255,255,0.06)] bg-[rgba(23,51,124,0.18)]"
                    : "border-[rgba(43,154,217,0.14)] bg-[rgba(43,154,217,0.04)]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[0.86rem] font-bold">{cat.name}</h3>
                      {cat.required ? (
                        <span
                          className={`rounded-full px-2 py-[1px] text-[0.58rem] font-black uppercase tracking-wider ${
                            isDark
                              ? "bg-[rgba(77,184,255,0.15)] text-[#4db8ff]"
                              : "bg-[rgba(43,154,217,0.12)] text-[#2b9ad9]"
                          }`}
                        >
                          Always active
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[0.72rem] leading-5 opacity-90">
                      {cat.summary}
                    </p>
                  </div>
                  <Toggle
                    checked={checked}
                    disabled={cat.required}
                    onChange={(v) => setCat(cat.id, v)}
                    label={`${cat.name} ${checked ? "enabled" : "disabled"}`}
                    isDark={isDark}
                  />
                </div>
                {cat.items?.length ? (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[0.68rem] opacity-75">
                    {cat.items.map((it) => (
                      <li key={it}>{it}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>

        <div
          className={`border-t px-4 py-3 ${
            isDark
              ? "border-[rgba(255,255,255,0.06)]"
              : "border-[rgba(43,154,217,0.14)]"
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={rejectAll} className={equalButton}>
              Reject All Optional
            </button>
            <button type="button" onClick={acceptAll} className={equalButton}>
              Accept All Optional
            </button>
          </div>
          <button
            type="button"
            onClick={() => savePreferences(draft)}
            className="mt-2 w-full rounded-xl bg-gradient-to-br from-[#4db8ff] to-[#1f6feb] px-4 py-2.5 text-sm font-bold text-white transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4db8ff] focus-visible:ring-offset-2"
          >
            Save My Preferences
          </button>
        </div>
      </div>
    </div>
  );
}
