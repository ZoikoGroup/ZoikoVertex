"use client";

import { useEffect, useRef, useState } from "react";
import { useConsent } from "./ConsentContext";
import type { CategoryId, Purposes } from "./consentManager";

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#2563EB] ring-offset-white ${
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
      } ${checked ? "bg-[#2563EB]" : "bg-[#CBD7E8]"}`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

// Second-layer preferences modal. Rendered inside the Custos panel so it is
// scoped to the widget (absolute within the fixed, overflow-hidden panel).
export default function ConsentPreferences() {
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
  const [draft, setDraft] = useState<Purposes>(purposes);
  const panelRef = useRef<HTMLDivElement>(null);

  // Re-seed whenever the modal opens so it reflects the latest saved choice.
  useEffect(() => {
    if (prefsOpen) setDraft(purposes);
  }, [prefsOpen, purposes]);

  useEffect(() => {
    if (!prefsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePreferences();
    };
    document.addEventListener("keydown", onKey);
    // Move focus into the dialog for screen-reader / keyboard users.
    const t = window.setTimeout(() => panelRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(t);
    };
  }, [prefsOpen, closePreferences]);

  if (!prefsOpen) return null;

  const setCat = (id: CategoryId, value: boolean) =>
    setDraft((d) => ({ ...d, [id]: value }));

  const equalButton =
    "flex-1 rounded-xl border border-[#D6E2F3] bg-[#F1F6FD] px-4 py-2.5 text-[13px] font-bold text-[#0B1B3F] transition-colors hover:border-[#2563EB] hover:bg-[#E3EDFB] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]";

  return (
    <div
      className="absolute inset-0 z-[80] flex items-end justify-center p-3 sm:items-center"
      style={{ background: "rgba(3,9,20,0.45)" }}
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
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5EAF2] bg-white text-[#0B1B3F] shadow-2xl outline-none"
        style={{ animation: "ztPopUp 0.18s ease both" }}
      >
        <div className="flex items-center justify-between border-b border-[#EEF2F7] px-4 py-3">
          <h2 className="text-[0.68rem] font-black uppercase tracking-widest text-[#2563EB]">
            Privacy &amp; Cookie Preferences
          </h2>
          <button
            type="button"
            onClick={closePreferences}
            aria-label="Close preferences"
            className="flex h-7 w-7 items-center justify-center rounded-[10px] border border-[#E1E7F0] text-lg leading-none text-[#4B5563] transition-colors hover:bg-[#F1F6FD] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563EB]"
          >
            ×
          </button>
        </div>

        <div className="max-h-[52vh] overflow-y-auto px-4 py-3" style={{ scrollbarWidth: "thin" }}>
          {gpc ? (
            <p className="mb-3 rounded-lg bg-[#F1F6FD] px-2.5 py-1.5 text-[11.5px] text-[#1D4ED8]">
              A Global Privacy Control signal was detected. Optional categories are
              off unless you explicitly turn them on here.
            </p>
          ) : null}

          {categories.map((cat) => {
            const checked = cat.required ? true : Boolean(draft[cat.id]);
            return (
              <div
                key={cat.id}
                className="mb-2 rounded-xl border border-[#E5EAF2] bg-[#F8FBFE] p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[0.86rem] font-bold text-[#0B1B3F]">{cat.name}</h3>
                      {cat.required ? (
                        <span className="rounded-full bg-[#E8F0FE] px-2 py-[1px] text-[0.56rem] font-black uppercase tracking-wider text-[#2563EB]">
                          Always active
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-5 text-[#4B5563]">{cat.summary}</p>
                  </div>
                  <Toggle
                    checked={checked}
                    disabled={cat.required}
                    onChange={(v) => setCat(cat.id, v)}
                    label={`${cat.name} ${checked ? "enabled" : "disabled"}`}
                  />
                </div>
                {cat.items?.length ? (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[11px] text-[#6B7280]">
                    {cat.items.map((it) => (
                      <li key={it}>{it}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="border-t border-[#EEF2F7] px-4 py-3">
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
            className="mt-2 w-full rounded-xl bg-gradient-to-br from-[#4db8ff] to-[#1f6feb] px-4 py-2.5 text-[13px] font-bold text-white transition-all hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            Save My Preferences
          </button>
        </div>
      </div>
    </div>
  );
}
