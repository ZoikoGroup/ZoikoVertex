/**
 * captionCompliance.ts — makes every generated caption meet its platform's rules.
 *
 *   enforce (automatic fixes) → one AI rewrite of ONLY the failing platforms
 *   → enforce again → finalize (guaranteed) for anything still failing.
 *
 * The rewrite is injected (`repair`) so this logic is testable without a model,
 * and the caller controls its time budget. Whatever the models return, the output
 * of applyCaptionRules() always satisfies RULES for every requested platform.
 */

import {
  CaptionItem, PlatformRule, ruleFor, enforcePlatform, finalizePlatform, enforceUniversal, isCompliant,
} from './platformRules';

export type RepairFn = (
  failing: Array<{ rule: PlatformRule; current: CaptionItem; problems: string[] }>,
) => Promise<Record<string, Partial<CaptionItem>> | null>;

export interface ComplianceReport {
  /** Platform → automatic fixes applied. */
  fixed: Record<string, string[]>;
  /** Platforms the AI rewrote after failing the rules. */
  rewritten: string[];
  /** Platforms that needed the guaranteed final step. */
  finalized: string[];
}

export async function applyCaptionRules(
  parsed: { universal?: Partial<CaptionItem>; platforms?: Record<string, Partial<CaptionItem>> },
  ctx: { platforms: string[]; topic: string; category?: string; emojis: boolean; repair?: RepairFn },
): Promise<{ universal: CaptionItem; platforms: Record<string, CaptionItem>; report: ComplianceReport }> {
  const opts = { emojis: ctx.emojis };
  const report: ComplianceReport = { fixed: {}, rewritten: [], finalized: [] };
  const raw = parsed.platforms || {};
  // Look platforms up case-insensitively ("x", "X", "Twitter").
  const rawFor = (rule: PlatformRule) => {
    const hit = Object.keys(raw).find(k => ruleFor(k)?.name === rule.name);
    return hit ? raw[hit] : undefined;
  };

  const rules = [...new Map(ctx.platforms.map(p => ruleFor(p)).filter((r): r is PlatformRule => !!r).map(r => [r.name, r])).values()];
  const out: Record<string, CaptionItem> = {};
  let failing: Array<{ rule: PlatformRule; current: CaptionItem; problems: string[] }> = [];

  for (const rule of rules) {
    const r = enforcePlatform(rule, rawFor(rule), opts);
    out[rule.name] = r.item;
    if (r.fixes.length) report.fixed[rule.name] = r.fixes;
    if (r.violations.length) failing.push({ rule, current: r.item, problems: r.violations });
  }

  // One targeted AI rewrite of only the failing platforms.
  if (failing.length && ctx.repair) {
    let fixedByAi: Record<string, Partial<CaptionItem>> | null = null;
    try { fixedByAi = await ctx.repair(failing); } catch { fixedByAi = null; }
    if (fixedByAi) {
      const still: typeof failing = [];
      for (const f of failing) {
        const key = Object.keys(fixedByAi).find(k => ruleFor(k)?.name === f.rule.name);
        if (!key) { still.push(f); continue; }
        const r = enforcePlatform(f.rule, fixedByAi[key], opts);
        if (!r.violations.length) {
          out[f.rule.name] = r.item;
          report.rewritten.push(f.rule.name);
        } else {
          still.push({ rule: f.rule, current: r.item, problems: r.violations });
        }
      }
      failing = still;
    }
  }

  // Guaranteed final step, using material from this same generation.
  if (failing.length) {
    const universalRaw = parsed.universal;
    const pool = {
      captions: [String(universalRaw?.caption ?? ''), ...rules.map(r => out[r.name].caption)].filter(Boolean),
      hashtags: [...(universalRaw?.hashtags || []), ...rules.flatMap(r => out[r.name].hashtags)],
      topic: ctx.topic,
      category: ctx.category,
    };
    for (const f of failing) {
      out[f.rule.name] = finalizePlatform(f.rule, f.current, pool, opts);
      report.finalized.push(f.rule.name);
    }
  }

  // Invariant: every requested platform is compliant here.
  for (const rule of rules) {
    if (!isCompliant(rule, out[rule.name])) {
      throw new Error(`[captionCompliance] ${rule.name} still violates its rules after finalize: ${JSON.stringify(out[rule.name])}`);
    }
  }

  return { universal: enforceUniversal(parsed.universal, opts), platforms: out, report };
}
