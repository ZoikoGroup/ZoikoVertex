/**
 * Campaign spend when live Meta data is unavailable (fallback path of
 * GET /api/v1/campaigns/:id/insights).
 *
 * Each Meta campaign's spend is counted once:
 *   - `campaigns.spend_recorded` is the campaign's own Meta campaign
 *     (written by the live write-back or by updateSpend).
 *   - A boost row whose meta_campaign_id equals the campaign's meta_campaign_id
 *     (e.g. the CAMPAIGN boost created by pushCampaignToMeta) describes the SAME
 *     Meta campaign, so it is not added again. Its figure is only used if the
 *     campaign row has no spend recorded.
 *   - Every other boost (separate Meta campaigns, Google boosts) is added.
 *
 * Previously the fallback added the campaign figure AND every boost, and the
 * live write-back copied the campaign total into every boost row, so spend
 * was counted (number of boosts + 1) times.
 *
 * Decimal arithmetic; inputs are not modified.
 */
import { D } from '../fx/money';

export interface SpendBoostRow {
  meta_campaign_id?: string | null;
  spend_recorded?: number | string | null;
}

function dec(v: unknown) {
  if (v === null || v === undefined || v === '') return new D(0);
  const s = String(v).trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? new D(s) : new D(0);
}

/**
 * `exponent` is the campaign currency's minor-unit count (ISO 4217: JPY 0,
 * USD 2, KWD 3); the default 2 keeps the historical behaviour for callers that
 * do not know it. `spend_decimal` is the exact figure; `spend` is the same
 * value as a JSON number for the existing insights response shape.
 */
export function fallbackCampaignSpend(
  campaign: { meta_campaign_id?: string | null; spend_recorded?: number | string | null },
  boosts: SpendBoostRow[],
  exponent = 2,
): { spend: number; spend_decimal: string; duplicate_boosts_excluded: number } {
  const ownId = campaign.meta_campaign_id || null;
  const same = ownId ? boosts.filter(b => b.meta_campaign_id === ownId) : [];
  const others = ownId ? boosts.filter(b => b.meta_campaign_id !== ownId) : boosts;

  const campaignSpend = dec(campaign.spend_recorded);
  // Same Meta campaign: use the campaign row's figure; fall back to the largest
  // matching boost figure (they all describe one cumulative total).
  const own = campaignSpend.gt(0)
    ? campaignSpend
    : same.reduce((m, b) => D.max(m, dec(b.spend_recorded)), new D(0));
  const total = others.reduce((s, b) => s.plus(dec(b.spend_recorded)), own);
  const exact = total.toFixed(exponent, D.ROUND_HALF_EVEN);
  return { spend: Number(exact), spend_decimal: exact, duplicate_boosts_excluded: same.length };
}
