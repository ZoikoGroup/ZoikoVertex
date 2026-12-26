import { CONSENT_VERSION } from "./constants";
import ConsentActions from "./ConsentActions";
import { CONTAINER } from "./CookiePreferencesShared";

const META = [
  { label: "Last Updated", value: "[Date — TBC by legal]" },
  { label: "Consent version", value: `${CONSENT_VERSION} · [placeholder]` },
  { label: "Entity", value: "Zoiko Tech Inc. · Zoiko Group" },
];

export default function CookiePreferencesHero() {
  return (
    <section className="bg-[#080d1a]">
      <div className={`${CONTAINER} pt-10 pb-10 sm:pt-12 sm:pb-14`}>
        <h1 className="text-[clamp(1.75rem,7vw,2.75rem)] font-extrabold leading-[1.12] tracking-tight text-white break-words font-[family-name:var(--font-bricolage)]">
          Cookie Preferences
        </h1>

        <p className="mt-3 max-w-[560px] text-[13.5px] sm:text-[14px] font-light leading-[1.75] text-white/40">
          Control how ZoikoVertex uses cookies and similar technologies for
          essential site operation, analytics, personalization, marketing, and
          integrations. Your choices are saved and can be changed at any time.
        </p>

        {/* Meta strip: stacked on mobile, divided inline row from sm up */}
        <dl className="mt-9 flex flex-col gap-3 border-y border-white/[0.07] py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-0">
          {META.map((m) => (
            <div
              key={m.label}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:border-l sm:border-white/10 sm:px-6 sm:first:border-l-0 sm:first:pl-0"
            >
              <dt className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-white/25 font-[family-name:var(--font-jetbrains)]">
                {m.label}
              </dt>
              <dd className="min-w-0 break-words text-[11.5px] font-medium text-white/60 font-[family-name:var(--font-jetbrains)]">
                {m.value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="min-w-0 pt-2.5">
          <ConsentActions theme="dark" />
        </div>
      </div>

      {/* Pre-publication notice: full-width band, content aligned to container */}
      <div role="note" className="bg-[#1c1705]">
        <div className={`${CONTAINER} flex items-start gap-3 py-4`}>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="mt-0.5 h-4 w-4 shrink-0 text-[#d4a72c]"
          >
            <path d="m21.73 18-8-14a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
          <p className="min-w-0 text-[11px] leading-[1.7] text-[#a88a2a] font-[family-name:var(--font-jetbrains)]">
            <strong className="font-bold text-[#d4a72c]">
              Pre-publication notice for legal and product review.
            </strong>{" "}
            Cookie categories, vendor lists, retention periods, and consent
            logic must reflect actual implemented technologies before
            publication. Review with counsel for all target jurisdictions.
            California “Do Not Sell or Share” and Global Privacy Control
            obligations require engineering confirmation before activation.
          </p>
        </div>
      </div>
    </section>
  );
}
