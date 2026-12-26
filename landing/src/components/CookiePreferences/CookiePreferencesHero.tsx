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
      <div className={`${CONTAINER} py-10 sm:py-14 lg:py-16`}>
        <h1 className="text-[clamp(1.75rem,7vw,3rem)] font-extrabold leading-[1.12] tracking-tight text-white break-words font-[family-name:var(--font-bricolage)]">
          Cookie Preferences
        </h1>

        <p className="mt-4 sm:mt-5 max-w-[560px] text-[13.5px] sm:text-[14px] font-light leading-[1.75] text-white/40">
          Control how ZoikoVertex uses cookies and similar technologies for
          essential site operation, analytics, personalization, marketing, and
          integrations. Your choices are saved and can be changed at any time.
        </p>

        <div className="mt-8 sm:mt-10 grid grid-cols-1 gap-3 border-t border-white/5 pt-5 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center lg:gap-x-10">
          {META.map((m) => (
            <div
              key={m.label}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
            >
              <span className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-white/25 font-[family-name:var(--font-jetbrains)]">
                {m.label}
              </span>
              <span className="min-w-0 break-words text-[11.5px] font-medium text-white/60 font-[family-name:var(--font-jetbrains)]">
                {m.value}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-5 min-w-0 border-t border-white/5 pt-5 sm:pt-6">
          <ConsentActions theme="dark" />
        </div>
      </div>
    </section>
  );
}
