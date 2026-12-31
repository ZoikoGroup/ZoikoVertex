import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { RETAINED_INACTIVE_CATALOGUES, UI_LOCALES } from "@/i18n/locales";

const DIR = join(__dirname, "../../../../messages");
type Tree = { [k: string]: string | Tree };
/** Nested next-intl groups ({"plans": {"pro": {"name": …}}}) as dotted keys. */
function flat(t: Tree, pre = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) {
    if (typeof v === "string") out[pre + k] = v;
    else Object.assign(out, flat(v, `${pre}${k}.`));
  }
  return out;
}
const enTree = JSON.parse(readFileSync(join(DIR, "en-US.json"), "utf8")) as Record<string, Tree>;
const en = Object.fromEntries(Object.entries(enTree).filter(([ns]) => !ns.startsWith("_")).map(([ns, t]) => [ns, flat(t)]));

/**
 * The ICU arguments a message uses ("name:type"), sorted and de-duplicated. Parsing
 * throws on broken syntax. Every plural/select must keep an `other` branch; a
 * translation may add plural categories its language needs (e.g. Arabic few/many).
 */
function placeholders(s: string): string[] {
  const out = new Set<string>();
  const walk = (els: MessageFormatElement[]) => {
    for (const el of els) {
      if (el.type === TYPE.literal || el.type === TYPE.pound) continue;
      out.add(`${el.value}:${TYPE[el.type]}`);
      if (el.type === TYPE.plural || el.type === TYPE.select) {
        if (!("other" in el.options)) throw new Error(`"${s}": ${el.value} has no "other" branch`);
        for (const o of Object.values(el.options)) walk(o.value);
      }
      // Rich-text tags (<b>…</b>): the tag must survive and so must the arguments inside it.
      if (el.type === TYPE.tag) walk(el.children);
    }
  };
  walk(parse(s));
  return [...out].sort();
}

describe("UI message catalogs", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "en-US.json");

  it.each(files)("%s only has en-US keys and identical ICU placeholders", (file) => {
    const cat = JSON.parse(readFileSync(join(DIR, file), "utf8")) as Record<string, unknown>;
    for (const [ns, msgs] of Object.entries(cat)) {
      if (ns.startsWith("_")) continue;
      expect(en).toHaveProperty(ns);
      for (const [k, v] of Object.entries(flat(msgs as Tree))) {
        expect(Object.keys(en[ns]), `${ns}.${k}`).toContain(k);
        expect(placeholders(v)).toEqual(placeholders(en[ns][k]));
      }
    }
  });

  it.each(files)("%s keeps keys withheld by a local review, the risk policy or a source change out of the catalogue (they fall back to en-US)", (file) => {
    const cat = JSON.parse(readFileSync(join(DIR, file), "utf8")) as Record<string, Record<string, string>> & { _meta?: { withheld_keys?: { key: string; reason?: string }[] } };
    const back = (cat._meta?.withheld_keys ?? [])
      .filter((w) => /^withheld (at local|by risk policy|at source change)/.test(String(w.reason ?? "")))
      .map((w) => w.key)
      .filter((key) => { const [ns, ...rest] = key.split("."); return cat[ns] && rest.join(".") in flat(cat[ns] as unknown as Tree); });
    expect(back).toEqual([]);
  });

  it.each(files)("%s declares its review status, matching the locale registry", (file) => {
    const cat = JSON.parse(readFileSync(join(DIR, file), "utf8")) as { _meta?: { status?: string } };
    const tag = file.replace(/\.json$/, "");
    // Catalogues of locales removed on 2026-12-26 are kept as inactive resources only.
    if ((RETAINED_INACTIVE_CATALOGUES as readonly string[]).includes(tag)) return;
    const reg = UI_LOCALES.find((l) => l.tag === tag);
    expect(reg).toBeDefined();
    expect(cat._meta?.status).toBe(reg!.catalog_status);
    // A catalog may only be REVIEWED if the registry says so; drafts are never selectable by default.
    if (cat._meta?.status !== "REVIEWED") expect(reg!.catalog_status).not.toBe("REVIEWED");
    // NOT_STARTED (e.g. a rejected machine draft): no messages at all, so nothing unvetted can show.
    if (cat._meta?.status === "NOT_STARTED") expect(Object.keys(cat).filter((k) => !k.startsWith("_"))).toEqual([]);
  });
});
