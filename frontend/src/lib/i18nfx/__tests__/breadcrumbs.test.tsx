/**
 * Breadcrumbs follow the selected language for every top-level dashboard route.
 * Regression: /dashboard, /campaigns, /inbox, /translations … used to fall through to the
 * raw path segment ("Campaigns"), so they stayed English in every language.
 */
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import de from "../../../../messages/de-DE.json";
import Breadcrumbs from "@/components/Breadcrumbs";

let path = "/campaigns";
vi.mock("next/navigation", () => ({ usePathname: () => path }));
vi.mock("@/lib/context/DraftGuardContext", () => ({ useDraftGuard: () => ({ isDirty: false, requestNavigation: vi.fn() }) }));

type Msgs = Record<string, Record<string, string>>;
// Same fallback rule as src/i18n/request.ts: missing keys come from en-US.
const merged = (m: Msgs): Msgs => Object.fromEntries(Object.entries(en as unknown as Msgs).map(([ns, v]) => [ns, { ...v, ...(m[ns] ?? {}) }]));

const crumb = (p: string, locale: string, messages: Msgs) => {
  path = p;
  const { container, unmount } = render(
    <NextIntlClientProvider locale={locale} messages={messages}><Breadcrumbs /></NextIntlClientProvider>);
  const text = container.querySelector('[aria-current="page"]')?.textContent;
  unmount();
  return text;
};

describe("Breadcrumbs", () => {
  const shell = (en as unknown as Msgs).shell;
  it.each([
    ["/dashboard", "crumbDashboard"], ["/campaigns", "navCampaigns"], ["/inbox", "navInboxEngagement"],
    ["/drafts", "navDrafts"], ["/returned", "navReturnedItems"], ["/translations", "navTranslationDrafts"],
    ["/validation", "navValidationDesk"], ["/review-queue", "crumbReviewQueue"],
  ])("labels %s from the shell catalogue", (p, key) => {
    expect(crumb(p, "en-US", en as unknown as Msgs)).toBe(shell[key]);
  });

  it("uses the active language's catalogue (with English fallback for missing keys)", () => {
    const m = merged(de as unknown as Msgs);
    expect(crumb("/campaigns", "de-DE", m)).toBe(m.shell.navCampaigns);
    expect(crumb("/profile", "de-DE", m)).toBe(m.shell.crumbProfileSettings);
  });
});
