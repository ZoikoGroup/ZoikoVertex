import { getRequestConfig } from "next-intl/server";
import { catalogOf, DEFAULT_LOCALE, i18nUiEnabled, LOCALE_COOKIE, resolveLocale } from "./locales";
import enUS from "../../messages/en-US.json";

type Messages = typeof enUS;

/**
 * Locale is cookie/preference based — there is no locale segment in URLs, so
 * existing routes, links and bookmarks are unchanged.
 *
 * When the UI flag is off we never call cookies(), so pages keep their current
 * static/dynamic rendering behaviour.
 */
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** en-US as the base; translated strings override; nested groups merge recursively. */
export function deepMerge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : (typeof over === typeof base ? over : base);
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (UNSAFE_KEYS.has(k)) continue;
    out[k] = Object.prototype.hasOwnProperty.call(base, k) ? deepMerge(base[k], v) : v;
  }
  return out;
}

type Catalogue = Record<string, unknown> & { _meta?: { parent_excluded?: string[] } };

async function importCatalogue(tag: string): Promise<Catalogue | null> {
  try {
    return ((await import(`../../messages/${tag}.json`)) as { default: Catalogue }).default ?? null;
  } catch {
    return null; // no catalogue (yet)
  }
}

/** Remove "ns.key" / "ns.group.key" entries from a catalogue tree (a copy; the import is shared). */
export function withoutKeys(cat: Catalogue, keys: readonly string[]): Catalogue {
  if (!keys.length) return cat;
  const out = structuredClone(cat) as Record<string, unknown>;
  for (const full of keys) {
    const path = full.split(".");
    if (path.some((seg) => UNSAFE_KEYS.has(seg))) continue;
    let node: unknown = out;
    for (const part of path.slice(0, -1)) node = isObj(node) && Object.prototype.hasOwnProperty.call(node, part) ? node[part] : undefined;
    if (isObj(node)) delete node[path[path.length - 1]];
  }
  return out as Catalogue;
}

export async function loadMessages(locale: string): Promise<Messages> {
  // A regional variant (e.g. es-MX) reads its parent's catalogue (es-ES), minus the strings its
  // overlay (messages/es-MX.json) excludes as another region's vocabulary, plus any strings of the
  // overlay itself. Formatting still uses the variant's own locale (next-intl receives `locale`).
  const catalog = catalogOf(locale);
  if (catalog === DEFAULT_LOCALE && locale === DEFAULT_LOCALE) return enUS;
  const overlay = catalog !== locale ? await importCatalogue(locale) : null;
  const parent = catalog === DEFAULT_LOCALE ? null : await importCatalogue(catalog);
  if (!parent && !overlay) return enUS; // no catalog yet → English
  // Missing keys fall back to en-US at every nesting level (a partly translated nested group
  // such as adminBilling.plans keeps English for the keys it lacks).
  const out: Record<string, unknown> = { ...enUS };
  for (const layer of [parent && withoutKeys(parent, overlay?._meta?.parent_excluded ?? []), overlay]) {
    if (!layer) continue;
    for (const [ns, v] of Object.entries(layer)) {
      if (ns.startsWith("_") || UNSAFE_KEYS.has(ns)) continue; // metadata such as _meta
      out[ns] = deepMerge(out[ns], v);
    }
  }
  return out as Messages;
}

export default getRequestConfig(async () => {
  let locale = DEFAULT_LOCALE;
  if (i18nUiEnabled()) {
    const { cookies } = await import("next/headers");
    locale = resolveLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  }
  return { locale, messages: await loadMessages(locale) };
});
