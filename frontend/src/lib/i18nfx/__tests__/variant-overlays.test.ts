// Regional variants (es-MX, fr-CA, fr-SN, ar-MA) read their parent catalogue minus the strings their
// overlay excludes as another region's vocabulary; excluded keys fall back to en-US (report §30).
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

vi.mock("next-intl/server", () => ({ getRequestConfig: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const DIR = join(__dirname, "../../../../messages");
const read = (t: string) => JSON.parse(readFileSync(join(DIR, `${t}.json`), "utf8"));
const at = (o: Record<string, unknown>, key: string) => key.split(".").reduce<unknown>((n, p) => (n as Record<string, unknown>)?.[p], o);

describe("regional variant overlays", () => {
  it("fr-CA: an excluded France-French anglicism falls back to en-US; other keys keep fr-FR", async () => {
    const { loadMessages } = await import("@/i18n/request");
    const msgs = (await loadMessages("fr-CA")) as unknown as Record<string, unknown>;
    const ov = read("fr-CA"), fr = read("fr-FR"), en = read("en-US");
    expect(ov._meta.parent_excluded).toContain("profile.emailHelp");
    expect(at(msgs, "profile.emailHelp")).toBe(at(en, "profile.emailHelp"));
    expect(at(msgs, "common.close")).toBe(at(fr, "common.close"));
    expect(at(fr, "common.close")).not.toBe(at(en, "common.close"));
    for (const k of ov._meta.parent_excluded as string[]) expect(at(msgs, k), k).toBe(at(en, k));
  });

  it.each(["es-MX", "fr-SN", "ar-MA"])("%s reads its parent catalogue unchanged (no exclusions found)", async (tag) => {
    const { loadMessages } = await import("@/i18n/request");
    const parent = { "es-MX": "es-ES", "fr-SN": "fr-FR", "ar-MA": "ar-SA" }[tag]!;
    const msgs = (await loadMessages(tag)) as unknown as Record<string, unknown>;
    expect(read(tag)._meta.parent_excluded).toEqual([]);
    expect(at(read(parent), "common.close")).toBeTruthy();
    expect(at(msgs, "common.close")).toBe(at(read(parent), "common.close"));
    expect(at(msgs, "common.close")).not.toBe(at(read("en-US"), "common.close"));
  });
});
