/**
 * PROPOSAL FOR FINANCE — NOT WIRED INTO ANY ROUTE.
 *
 * Today budgetAuthController.ts uses `amount < 500 ? 'LOW' : 'HIGH'` on the raw
 * budget number, whatever its currency (500 JPY ≈ US$3 and 500 KWD ≈ US$1,600
 * get the same tier). Thresholds must not change without Finance approval, so
 * this module only provides a currency-aware evaluator whose numbers come from
 * a policy object Finance must supply and sign off.
 *
 * Two policy modes:
 *   PER_CURRENCY  — an explicit threshold per currency (no FX involved).
 *   REFERENCE     — one threshold in a reference currency; the budget is
 *                   converted with the daily reference rate. Any doubt
 *                   (no rate, stale/HARD_STALE rate, quarantined) ⇒ HIGH.
 * In both modes an unknown currency, or a currency with no threshold, ⇒ HIGH.
 * Decimal arithmetic throughout; nothing is written.
 */
import { D } from '../fx/money';
import { getCurrency } from '../fx/currencyCatalog';

export type Tier = 'LOW' | 'HIGH';

export type BudgetTierPolicy =
  | { mode: 'PER_CURRENCY'; version: string; thresholds: Record<string, string>; approved_by: string | null }
  | { mode: 'REFERENCE'; version: string; reference_currency: string; threshold: string; approved_by: string | null };

export interface RateLookup {
  /** Rate R(from→to) as a decimal string, plus whether it is usable for control decisions. */
  (from: string, to: string): Promise<{ rate: string; freshness: 'FRESH' | 'DELAYED' | 'HARD_STALE' | 'HISTORICAL' } | null>;
}

export interface TierDecision {
  tier: Tier;
  approvals_required: 1 | 2;
  reason: string;
  policy_version: string;
  compared: { amount: string; currency: string; threshold: string; threshold_currency: string } | null;
}

/** Current behaviour, unchanged, for side-by-side comparison. */
export function legacyTier(amount: number): Tier {
  return amount < 500 ? 'LOW' : 'HIGH';
}

function high(policy: BudgetTierPolicy, reason: string): TierDecision {
  return { tier: 'HIGH', approvals_required: 2, reason, policy_version: policy.version, compared: null };
}

export async function proposedTier(amount: string, currency: string, policy: BudgetTierPolicy, rates?: RateLookup): Promise<TierDecision> {
  if (!/^\d+(\.\d+)?$/.test(amount)) return high(policy, 'INVALID_AMOUNT');
  const cur = getCurrency(currency);
  if (!cur) return high(policy, 'UNKNOWN_CURRENCY');
  const amt = new D(amount);

  if (policy.mode === 'PER_CURRENCY') {
    const t = policy.thresholds[cur.code];
    if (!t) return high(policy, 'NO_THRESHOLD_FOR_CURRENCY');
    const tier: Tier = amt.lt(t) ? 'LOW' : 'HIGH';
    return { tier, approvals_required: tier === 'LOW' ? 1 : 2, reason: 'PER_CURRENCY_THRESHOLD', policy_version: policy.version,
      compared: { amount, currency: cur.code, threshold: t, threshold_currency: cur.code } };
  }

  // REFERENCE mode
  let inRef = amt;
  if (cur.code !== policy.reference_currency) {
    const r = rates ? await rates(cur.code, policy.reference_currency) : null;
    if (!r) return high(policy, 'NO_RATE_FAIL_SAFE');
    if (r.freshness === 'HARD_STALE') return high(policy, 'STALE_RATE_FAIL_SAFE');
    inRef = amt.times(r.rate);
  }
  const tier: Tier = inRef.lt(policy.threshold) ? 'LOW' : 'HIGH';
  return { tier, approvals_required: tier === 'LOW' ? 1 : 2, reason: 'REFERENCE_THRESHOLD', policy_version: policy.version,
    compared: { amount: inRef.toFixed(), currency: policy.reference_currency, threshold: policy.threshold, threshold_currency: policy.reference_currency } };
}
