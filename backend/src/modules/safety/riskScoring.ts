// ============================================================
// Risk Scoring — aggregates per-match scores into a category
// breakdown and an overall risk number, then maps to a verdict.
//
// Scoring philosophy:
//   - Per-category score saturates at 1.0 (multiple low-confidence
//     hits don't compound past a single high-confidence hit).
//   - Overall risk is the weighted MAX of category scores, not
//     the sum — one critical category alone should block.
//   - Severity badge is the worst severity among matched categories.
// ============================================================

import type {
  MatchResult,
  SafetyCategory,
  Severity,
  Verdict,
} from "./types";
import { CATEGORY_WEIGHTS, DEFAULT_THRESHOLDS } from "./types";

const SEVERITY_RANK: Record<Severity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const SEVERITY_FROM_RANK: Severity[] = ["low", "low", "medium", "high", "critical"];

export interface AggregatedScores {
  categoryScores: Partial<Record<SafetyCategory, number>>;
  overallRisk: number;
  severity: Severity;
  verdict: Verdict;
}

export function aggregateMatches(
  matches: MatchResult[],
  thresholds: { review: number; block: number } = DEFAULT_THRESHOLDS,
): AggregatedScores {
  // ----- 1. Bucket scores by category, saturating at 1.0 -----
  const byCategory = new Map<SafetyCategory, number>();
  let worstRank = 0;

  for (const m of matches) {
    const current = byCategory.get(m.category) ?? 0;
    // Use max-with-soft-bonus: one strong hit dominates, but
    // multiple weaker hits in the same category nudge upward.
    const combined = Math.min(1, Math.max(current, m.score) + (current > 0 ? 0.05 : 0));
    byCategory.set(m.category, combined);

    if (SEVERITY_RANK[m.severity] > worstRank) {
      worstRank = SEVERITY_RANK[m.severity];
    }
  }

  // ----- 2. Compute overall risk = weighted max -----
  let overallRisk = 0;
  const categoryScores: Partial<Record<SafetyCategory, number>> = {};
  for (const [cat, score] of byCategory) {
    const weighted = score * CATEGORY_WEIGHTS[cat];
    categoryScores[cat] = Number(score.toFixed(3));
    if (weighted > overallRisk) overallRisk = weighted;
  }
  overallRisk = Number(overallRisk.toFixed(3));

  // ----- 3. Map to verdict -----
  let verdict: Verdict = "safe";
  if (overallRisk >= thresholds.block) verdict = "block";
  else if (overallRisk >= thresholds.review) verdict = "review";

  const severity =
    worstRank === 0 ? "low" : SEVERITY_FROM_RANK[worstRank] ?? "low";

  return { categoryScores, overallRisk, severity, verdict };
}

// Categories whose risk an approved Knowledge Base source can answer. A claim
// ("X cures Y", "clinically proven") can be backed by documented evidence;
// violence, hate, sexual content, self-harm, data leaks, prompt injection and
// generic platform-unsafe content never can.
const KB_OVERRIDABLE_CATEGORIES: ReadonlySet<SafetyCategory> = new Set<SafetyCategory>([
  "regulated_claims",
]);

/**
 * True when every category that reaches the review threshold (weighted, the
 * same way overallRisk is computed) is one an approved KB source can justify.
 * A moderation result with no category at that level is trivially overridable.
 */
export function isKbOverridable(
  categoryScores: Partial<Record<SafetyCategory, number>> | undefined,
  thresholds: { review: number; block: number } = DEFAULT_THRESHOLDS,
): boolean {
  for (const [cat, score] of Object.entries(categoryScores || {}) as [SafetyCategory, number][]) {
    const weighted = (score || 0) * (CATEGORY_WEIGHTS[cat] ?? 1);
    if (weighted >= thresholds.review && !KB_OVERRIDABLE_CATEGORIES.has(cat)) return false;
  }
  return true;
}

/** Risk score (Medium) of a high-risk claim backed by approved Knowledge Base evidence. */
export const KB_BACKED_RISK_SCORE = 40;

/**
 * True when approved Knowledge Base evidence answers a post's high-risk claim,
 * so the post goes to human review at KB_BACKED_RISK_SCORE (Medium) instead of
 * being blocked or scored on the raw claim. It never auto-publishes. Needs all of:
 *   - chain.kbBacked: an approved KB source semantically SUPPORTS the claim;
 *   - a safety backstop result (null = the backstop failed) that flagged
 *     nothing evidence cannot answer (see isKbOverridable);
 *   - a high-risk flag on the claim: the validation chain asked for review
 *     (Policy Check's regulated-domain words), or the chain passed the post
 *     and the backstop's own score reached review. The second case covers a
 *     regulated claim the keyword list does not know ("best medicine for cancer").
 */
export function isKbBackedReview(
  chain: { decision: string; kbBacked?: boolean },
  backstop: { overallRisk?: number; categoryScores?: Partial<Record<SafetyCategory, number>> } | null,
  thresholds: { review: number; block: number } = DEFAULT_THRESHOLDS,
): boolean {
  if (!chain.kbBacked || !backstop) return false;
  if (!isKbOverridable(backstop.categoryScores, thresholds)) return false;
  if (chain.decision === 'REVIEW') return true;
  return chain.decision === 'APPROVE' && (backstop.overallRisk || 0) >= thresholds.review;
}
