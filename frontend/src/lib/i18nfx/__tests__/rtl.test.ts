import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { UI_LOCALES } from "@/i18n/locales";

const ROOT = join(__dirname, "../../../..");
const css = readFileSync(join(ROOT, "src/i18n/rtl.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// First strong bidi character of the text users see. ICU arguments ({count, number}) render as
// values (no strong direction); every plural/select branch is checked as its own variant.
const STRONG = /[\p{Script=Latin}\p{Script=Devanagari}]|[\p{Script=Arabic}\p{Script=Hebrew}]/u;
function rendered(els: MessageFormatElement[]): string[] {
  let out = [""];
  for (const el of els) {
    if (el.type === TYPE.literal) out = out.map((s) => s + el.value);
    else if (el.type === TYPE.plural || el.type === TYPE.select) {
      const branches = Object.values(el.options).flatMap((o) => rendered(o.value));
      out = out.flatMap((s) => branches.map((b) => s + b));
    } else if (el.type === TYPE.tag) out = out.flatMap((s) => rendered(el.children).map((b) => s + b));
    // arguments, numbers, dates and '#' render as values: no strong direction
  }
  return out;
}
function firstStrongIsRtl(s: string): boolean | null {
  const dirs = rendered(parse(s)).map((v) => v.match(STRONG)?.[0]).filter((c): c is string => !!c)
    .map((c) => /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(c));
  if (!dirs.length) return null;
  return dirs.every(Boolean);
}

describe("RTL presentation", () => {
  it("the root layout loads the RTL stylesheet", () => {
    expect(readFileSync(join(ROOT, "src/app/layout.tsx"), "utf8")).toMatch(/import\s+["']@\/i18n\/rtl\.css["']/);
  });

  it("every rule is scoped to html[dir=\"rtl\"], so LTR locales are unaffected", () => {
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());
    expect(selectors.length).toBeGreaterThan(0);
    for (const sel of selectors) expect(sel.startsWith('html[dir="rtl"]')).toBe(true);
  });

  it("uses first-strong direction for text and mirrors logical icons only", () => {
    expect(css).toMatch(/unicode-bidi:\s*plaintext/);
    for (const icon of ["arrow-right", "arrow-left", "chevron-right", "chevron-left", "send"]) {
      expect(css).toContain(`svg.lucide-${icon}`);
    }
    for (const icon of ["chevron-down", "chevron-up", "arrow-up,", "arrow-down,"]) {
      expect(css).not.toContain(`svg.lucide-${icon}`);
    }
    expect(css).toContain(":not(.rtl-no-flip)");
  });

  const rtlCatalogues = UI_LOCALES.filter((l) => l.direction === "rtl" && existsSync(join(ROOT, "messages", `${l.tag}.json`))).map((l) => l.tag);
  it("at least one RTL catalogue is checked", () => expect(rtlCatalogues).toContain("ar-SA"));

  it.each(rtlCatalogues)(
    "%s catalogue strings do not start with a Latin word (they would be laid out LTR)",
    (locale) => {
      const cat = JSON.parse(readFileSync(join(ROOT, "messages", `${locale}.json`), "utf8")) as Record<string, Record<string, unknown>>;
      const bad: string[] = [];
      for (const [ns, msgs] of Object.entries(cat)) {
        if (ns === "_meta") continue;
        const visit = (o: Record<string, unknown>, pre: string) => {
          for (const [k, v] of Object.entries(o)) {
            if (typeof v === "string") { if (firstStrongIsRtl(v) === false) bad.push(`${pre}${k}: ${v}`); }
            else if (v && typeof v === "object") visit(v as Record<string, unknown>, `${pre}${k}.`);
          }
        };
        visit(msgs, `${ns}.`);
      }
      expect(bad).toEqual([]);
    },
  );
});
