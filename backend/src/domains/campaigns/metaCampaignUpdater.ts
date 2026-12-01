/**
 * metaCampaignUpdater.ts
 *
 * Edits a campaign that is already published to Meta, keeping ZoikoVertex and
 * Meta in sync in both directions.
 *
 *   updatePublishedCampaignOnMeta — ZoikoVertex → Meta
 *     Diffs the edit against what was published and applies each change to the
 *     right Meta object:
 *       campaign name                          → Meta campaign
 *       budget amount, schedule, targeting      → Meta ad set
 *       ad content (text, image, video, link…)  → new ad creative swapped onto the ad
 *       ad name                                 → Meta ad
 *       added / removed ads                     → ads created / deleted in the ad set
 *     Only what Meta accepted is saved to ZoikoVertex, then every value is read
 *     back from Meta to verify both sides match.
 *
 *   refreshCampaignFromMeta — Meta → ZoikoVertex
 *     Pulls the live name, status, budget and schedule from Meta (e.g. after an
 *     edit made directly in Ads Manager) and saves them to ZoikoVertex.
 *
 * Settings Meta does not allow changing after creation are rejected up front
 * (objective, optimisation goal, budget type, ad account, pixel, …).
 */

import { supabaseAdmin } from '../../shared/supabase';
import { logger }        from '../../shared/logger';
import { resolveCampaignMetaAccount } from './resolveCampaignMetaAccount';
import {
  metaGet, metaPost, deleteMetaObject, createAdCreative, metaErrorMessage,
} from './metaGraph';
import {
  buildAdSetTargeting, buildCreativePayload, resolveAdsData,
  creativeContentKey, stableStringify, toBudgetMinorUnit, fromBudgetMinorUnit,
} from './metaCampaignSpec';

/**
 * Campaign fields whose value lives on Meta once a campaign is published. A plain
 * PATCH of these would make ZoikoVertex and Meta disagree, so for published
 * campaigns they may only change through updatePublishedCampaignOnMeta.
 */
export const META_SYNCED_FIELDS = [
  'name', 'objective', 'budget_total', 'budget_daily', 'budget_currency', 'start_at', 'end_at',
  'targeting', 'creative', 'ads_data', 'boost_settings', 'selected_meta_account_id',
  'tracking_pixel_id', 'conversion_event', 'welcome_message', 'device_type',
  'eu_targeting', 'eu_beneficiary', 'eu_payer',
] as const;

// Never written by an edit — owned by the publish/review lifecycle.
const PROTECTED_FIELDS = new Set([
  'status', 'platforms', 'campaign_type', 'meta_campaign_id', 'meta_adset_id', 'meta_ad_id',
  'meta_creative_id', 'published_at', 'three_key_status', 'workspace_id', 'id',
]);

// Settings Meta fixes at creation time. Changing them needs a new campaign.
const LOCKED_TOP_LEVEL: Array<{ field: string; label: string }> = [
  { field: 'objective',                label: 'Campaign objective' },
  { field: 'selected_meta_account_id', label: 'Meta account' },
  { field: 'tracking_pixel_id',        label: 'Meta Pixel' },
  { field: 'conversion_event',         label: 'Conversion event' },
  { field: 'eu_targeting',             label: 'EU targeting' },
  { field: 'eu_beneficiary',           label: 'EU beneficiary' },
  { field: 'eu_payer',                 label: 'EU payer' },
];
const LOCKED_BOOST_SETTINGS: Array<{ field: string; label: string }> = [
  { field: 'optimize',         label: 'Optimization goal' },
  { field: 'conv_location',    label: 'Conversion location' },
  { field: 'msg_dest',         label: 'Message destination' },
  { field: 'special_category', label: 'Special ad category' },
];

export interface LockedChange { field: string; reason: string }
export interface VerificationCheck { check: string; expected: unknown; actual: unknown; ok: boolean }

export interface UpdateOnMetaResult {
  success:       boolean;
  /** Suggested HTTP status for the controller. */
  httpStatus:    number;
  error?:        string;
  locked?:       LockedChange[];
  applied:       string[];
  failed:        Array<{ change: string; error: string }>;
  warnings:      string[];
  verification?: VerificationCheck[];
  campaign?:     Record<string, any>;
  noChanges?:    boolean;
}

const isBlank  = (v: unknown) => v === null || v === undefined || v === '';
const sameVal  = (a: unknown, b: unknown) => (isBlank(a) && isBlank(b)) || stableStringify(a) === stableStringify(b);
const toMillis = (v: unknown) => (isBlank(v) ? null : new Date(String(v)).getTime());
const fmtDate  = (v: unknown) => (isBlank(v) ? 'none' : new Date(String(v)).toISOString().slice(0, 10));

// The editor only shows dates, so it sends "YYYY-MM-DD" while the stored value is a full
// timestamp (often Meta's own start_time, with an offset). A date-only value is unchanged
// when it matches the stored value's date part — the same date the editor displayed.
// Comparing instants instead treated every untouched date as an edit.
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
function scheduleChanged(current: unknown, next: unknown): boolean {
  if (isBlank(current) && isBlank(next)) return false;
  if (isBlank(current) || isBlank(next)) return true;
  const n = String(next).trim();
  if (DATE_ONLY.test(n)) return String(current).slice(0, 10) !== n;
  return toMillis(current) !== toMillis(next);
}

function fail(httpStatus: number, error: string, extra: Partial<UpdateOnMetaResult> = {}): UpdateOnMetaResult {
  return { success: false, httpStatus, error, applied: [], failed: [], warnings: [], ...extra };
}

async function logEvent(workspaceId: string, campaignId: string, eventType: string, actorId: string | null, status: string | null, metadata: Record<string, unknown>) {
  const { error } = await supabaseAdmin.from('campaign_events').insert({
    workspace_id: workspaceId,
    campaign_id:  campaignId,
    event_type:   eventType,
    actor_id:     actorId,
    actor_role:   null,
    prev_status:  status,
    new_status:   status,
    metadata,
  });
  if (error) logger.warn({ campaignId, err: error.message }, '[MetaUpdater] Failed to log campaign event');
}

interface MetaContext {
  token:         string;
  adAccountId:   string;
  currency:      string;
  pageId:        string;
  accountHandle: string;
}

/** Resolves token, ad account, currency and the Page the ads were published on. */
async function loadMetaContext(campaign: Record<string, any>, workspaceId: string, firstAdId: string | null): Promise<MetaContext | { error: string }> {
  const resolved = await resolveCampaignMetaAccount(campaign.selected_meta_account_id, workspaceId);
  if (!resolved?.token)      return { error: 'Meta access token not found. Please reconnect your Facebook account.' };
  if (!resolved.adAccountId) return { error: 'No Meta ad account is linked to this campaign\'s Facebook account.' };

  const { data: acc } = await supabaseAdmin
    .from('connected_accounts')
    .select('page_id, account_handle')
    .eq('id', resolved.accountId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  const acct = await metaGet(`/${resolved.adAccountId}?fields=currency`, resolved.token);
  if (acct?.error) return { error: `Could not read the Meta ad account: ${metaErrorMessage(acct.error)}` };

  // Use the Page the existing ads run on, so edits never move an ad to another Page.
  let pageId = (acc as any)?.page_id || '';
  if (firstAdId) {
    const ad = await metaGet(`/${firstAdId}?fields=creative{object_story_spec}`, resolved.token);
    const livePage = ad?.creative?.object_story_spec?.page_id;
    if (livePage) pageId = String(livePage);
  }
  if (!pageId) return { error: 'Could not determine the Facebook Page this campaign\'s ads run on.' };

  return {
    token:         resolved.token,
    adAccountId:   resolved.adAccountId,
    currency:      acct?.currency || campaign.budget_currency || 'USD',
    pageId,
    accountHandle: (acc as any)?.account_handle || '',
  };
}

/** The current ads with their Meta IDs (single-ad campaigns published before IDs were stored per ad fall back to the campaign-level IDs). */
function currentAdsWithIds(campaign: Record<string, any>): Array<Record<string, any>> {
  return resolveAdsData(campaign).map((a, i) => ({
    ...a,
    _meta_ad_id:       a._meta_ad_id       || (i === 0 ? campaign.meta_ad_id       : null) || null,
    _meta_creative_id: a._meta_creative_id || (i === 0 ? campaign.meta_creative_id : null) || null,
  }));
}

// ── ZoikoVertex → Meta ────────────────────────────────────────────────────────

export async function updatePublishedCampaignOnMeta(
  campaignId:  string,
  workspaceId: string,
  edits:       Record<string, any>,
  actorId:     string | null = null,
): Promise<UpdateOnMetaResult> {
  const { data: current, error: loadErr } = await supabaseAdmin
    .from('campaigns')
    .select('*')
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .single();
  if (loadErr || !current) return fail(404, 'Campaign not found.');
  if (!current.meta_campaign_id || !current.meta_adset_id) {
    return fail(400, 'This campaign has not been published to Meta yet — publish it first.');
  }

  // Merged view of the campaign after the edit. Top-level fields are replaced
  // wholesale (the editor always sends complete targeting / boost_settings / ads).
  const next: Record<string, any> = { ...current };
  for (const [k, v] of Object.entries(edits)) {
    if (!PROTECTED_FIELDS.has(k) && v !== undefined) next[k] = v;
  }

  // ── 1. Reject changes Meta does not allow on a published campaign ──────────
  const locked: LockedChange[] = [];
  const lockMsg = (label: string) => `${label} can't be changed after a campaign is published to Meta — create a new campaign instead.`;
  for (const { field, label } of LOCKED_TOP_LEVEL) {
    if (field in edits && !isBlank(current[field]) && !sameVal(current[field], edits[field])) {
      locked.push({ field, reason: lockMsg(label) });
    }
  }
  if ('boost_settings' in edits) {
    const curBs  = (current.boost_settings || {}) as Record<string, any>;
    const nextBs = (edits.boost_settings   || {}) as Record<string, any>;
    for (const { field, label } of LOCKED_BOOST_SETTINGS) {
      if (!isBlank(curBs[field]) && !sameVal(curBs[field], nextBs[field])) {
        locked.push({ field: `boost_settings.${field}`, reason: lockMsg(label) });
      }
    }
  }
  const curIsDaily  = !!current.budget_daily;
  const nextIsDaily = !!next.budget_daily;
  if (('budget_daily' in edits || 'budget_total' in edits) && curIsDaily !== nextIsDaily) {
    locked.push({ field: 'budget_type', reason: 'Meta does not allow switching between a daily and a lifetime budget after publishing — change the amount instead.' });
  }
  if (!next.budget_daily && !next.budget_total) {
    locked.push({ field: 'budget', reason: 'A published campaign must keep a budget.' });
  }
  if (locked.length) {
    return fail(400, `These settings can't be changed on a published campaign: ${locked.map(l => l.field).join(', ')}.`, { locked });
  }

  // ── 2. Read the live Meta state ────────────────────────────────────────────
  const curAds = currentAdsWithIds(current);
  const firstLiveAd = curAds.find(a => a._meta_ad_id)?._meta_ad_id || null;
  const ctx = await loadMetaContext(current, workspaceId, firstLiveAd);
  if ('error' in ctx) return fail(400, ctx.error);
  const { token, adAccountId, currency, pageId, accountHandle } = ctx;

  const liveCampaign = await metaGet(`/${current.meta_campaign_id}?fields=id,name,status,effective_status`, token);
  if (liveCampaign?.error) return fail(502, `Could not read the campaign on Meta: ${metaErrorMessage(liveCampaign.error)}`);
  if (liveCampaign.status === 'DELETED') return fail(409, 'This campaign has been deleted in Meta Ads Manager and can no longer be edited.');

  const liveAdSet = await metaGet(`/${current.meta_adset_id}?fields=id,name,status,daily_budget,lifetime_budget,start_time,end_time`, token);
  if (liveAdSet?.error) return fail(502, `Could not read the ad set on Meta: ${metaErrorMessage(liveAdSet.error)}`);

  // ── 3. Work out the changes ────────────────────────────────────────────────
  const warnings: string[] = [];

  // Campaign
  const nameChanged = !sameVal(current.name, next.name);
  if (nameChanged && String(next.name || '').trim().length < 2) return fail(400, 'Campaign name must be at least 2 characters.');

  // Ad set
  const adSetBody: Record<string, any> = {};
  const adSetChanges: string[] = [];
  if (nameChanged) adSetBody.name = `${next.name} — Ad Set`;

  const budgetField = curIsDaily ? 'budget_daily' : 'budget_total';
  const metaBudgetField = curIsDaily ? 'daily_budget' : 'lifetime_budget';
  const newBudget = Number(next[budgetField]);
  if (!Number.isFinite(newBudget) || newBudget <= 0) return fail(400, 'Budget must be a positive amount.');
  // Only an actual edit is sent — a budget changed directly in Ads Manager is never
  // silently overwritten (the editor refreshes from Meta before it opens).
  if (Number(current[budgetField]) !== newBudget) {
    adSetBody[metaBudgetField] = toBudgetMinorUnit(newBudget, currency);
    adSetChanges.push(`${curIsDaily ? 'Daily' : 'Lifetime'} budget: ${current[budgetField]} → ${newBudget} ${currency}`);
  }

  const now = Date.now();
  if (scheduleChanged(current.start_at, next.start_at)) {
    const liveStart = toMillis(liveAdSet.start_time);
    if (liveStart !== null && liveStart <= now) {
      return fail(400, 'The start date can\'t be changed because the campaign has already started on Meta.', { locked: [{ field: 'start_at', reason: 'Campaign already started' }] });
    }
    const newStart = toMillis(next.start_at);
    if (newStart === null || newStart <= now) return fail(400, 'The new start date must be in the future.');
    adSetBody.start_time = new Date(newStart).toISOString();
    adSetChanges.push(`Start date: ${fmtDate(current.start_at)} → ${fmtDate(next.start_at)}`);
  }
  if (scheduleChanged(current.end_at, next.end_at)) {
    const newEnd = toMillis(next.end_at);
    if (newEnd === null) {
      return fail(400, 'The end date can\'t be removed from a published campaign — set a new end date instead.', { locked: [{ field: 'end_at', reason: 'End date can only be moved, not removed' }] });
    }
    if (newEnd <= now) return fail(400, 'The new end date must be in the future.');
    const effStart = toMillis(adSetBody.start_time) ?? toMillis(liveAdSet.start_time);
    if (effStart !== null && newEnd <= effStart) return fail(400, 'The end date must be after the start date.');
    adSetBody.end_time = new Date(newEnd).toISOString();
    adSetChanges.push(`End date: ${fmtDate(current.end_at)} → ${fmtDate(next.end_at)}`);
  }

  const curTargeting  = buildAdSetTargeting(current).targeting;
  const nextTargetingBuilt = buildAdSetTargeting(next);
  warnings.push(...nextTargetingBuilt.warnings.map(w => w.message));
  if (stableStringify(curTargeting) !== stableStringify(nextTargetingBuilt.targeting)) {
    adSetBody.targeting = nextTargetingBuilt.targeting;
    adSetChanges.push('Audience / placements targeting');
  }

  // Ads — match edited ads to published ads by their Meta ad ID.
  const editingAds = 'ads_data' in edits || 'creative' in edits;
  let nextAds: Array<Record<string, any>>;
  if (!editingAds) {
    nextAds = curAds;
  } else {
    nextAds = resolveAdsData(next).map(a => ({ ...a }));
    const anyIds = nextAds.some(a => a._meta_ad_id);
    if (!anyIds && nextAds.length === curAds.length) {
      // Client that doesn't round-trip ad IDs: same number of ads → match by position.
      nextAds.forEach((a, i) => { a._meta_ad_id = curAds[i]._meta_ad_id; a._meta_creative_id = curAds[i]._meta_creative_id; });
    } else if (!Array.isArray(next.ads_data) || next.ads_data.length === 0) {
      nextAds[0]._meta_ad_id = curAds[0]?._meta_ad_id || null;
      nextAds[0]._meta_creative_id = curAds[0]?._meta_creative_id || null;
    }
  }
  if (nextAds.length === 0) return fail(400, 'A published campaign must keep at least one ad.');

  const curById = new Map(curAds.filter(a => a._meta_ad_id).map(a => [String(a._meta_ad_id), a]));
  const seen = new Set<string>();
  for (const a of nextAds) {
    if (!a._meta_ad_id) continue;
    const id = String(a._meta_ad_id);
    if (!curById.has(id)) return fail(400, `Ad ${id} does not belong to this campaign.`);
    if (seen.has(id)) return fail(400, `Ad ${id} appears more than once.`);
    seen.add(id);
  }

  interface AdPlan {
    idx:            number;
    data:           Record<string, any>;
    metaAdId:       string | null;
    adName:         string;
    payload:        Record<string, any>;
    needsCreative:  boolean;
    renamed:        boolean;
    newCreativeId?: string;
  }
  const plans: AdPlan[] = [];
  const oldCtx = { campaign: current, pageId, accountHandle };
  const newCtx = { campaign: next,    pageId, accountHandle };

  for (let idx = 0; idx < nextAds.length; idx++) {
    const data  = nextAds[idx];
    const label = nextAds.length > 1 ? `Ad ${idx + 1} ("${data.name || `Ad ${idx + 1}`}"): ` : '';
    const built = buildCreativePayload(newCtx, data, idx);
    if (!built.ok) return fail(400, label + built.error);
    warnings.push(...built.warnings.map(w => w.message));

    const metaAdId = data._meta_ad_id ? String(data._meta_ad_id) : null;
    if (!metaAdId) {
      plans.push({ idx, data, metaAdId: null, adName: built.adName, payload: built.payload, needsCreative: true, renamed: false });
      continue;
    }
    const prev    = curById.get(metaAdId)!;
    const prevIdx = curAds.indexOf(prev);
    const prevMetaType = prev.meta_ad_type || 'image_ad';
    const nextMetaType = data.meta_ad_type || 'image_ad';
    if ((prevMetaType === 'lead_ad') !== (nextMetaType === 'lead_ad')) {
      return fail(400, `${label}An ad can't be switched to or from a Lead Ad after publishing — add a new ad instead.`, { locked: [{ field: `ads_data[${idx}].meta_ad_type`, reason: 'Lead ad type is fixed' }] });
    }
    const prevBuilt = buildCreativePayload(oldCtx, prev, prevIdx);
    const needsCreative = !prevBuilt.ok || creativeContentKey(prevBuilt.payload) !== creativeContentKey(built.payload);
    const renamed = prevBuilt.ok ? prevBuilt.adName !== built.adName : true;
    plans.push({ idx, data, metaAdId, adName: built.adName, payload: built.payload, needsCreative, renamed });
  }
  const removedAds = curAds.filter(a => a._meta_ad_id && !seen.has(String(a._meta_ad_id)));

  const welcomeChanged = !sameVal(current.welcome_message, next.welcome_message);
  const anyAdWork = plans.some(p => p.needsCreative || p.renamed) || removedAds.length > 0;
  if (!nameChanged && Object.keys(adSetBody).length === 0 && !anyAdWork) {
    // Nothing that lives on Meta changed — save non-Meta fields only.
    const localPatch = buildLocalPatch(edits);
    if (welcomeChanged) localPatch.welcome_message = next.welcome_message;
    if (editingAds) {
      localPatch.ads_data = stripForStorage(plans.map(p => ({
        ...p.data,
        _meta_ad_id:       p.metaAdId,
        _meta_creative_id: p.metaAdId ? (curById.get(p.metaAdId)?._meta_creative_id || null) : null,
      })));
    }
    const saved = await savePatch(campaignId, workspaceId, localPatch);
    return { success: true, httpStatus: 200, applied: [], failed: [], warnings: dedupe(warnings), noChanges: true, campaign: saved || undefined };
  }

  // ── 4. Create new creatives first — a rejection here changes nothing on Meta ──
  const createdCreatives: string[] = [];
  for (const plan of plans.filter(p => p.needsCreative)) {
    const label = nextAds.length > 1 ? `Ad ${plan.idx + 1} ("${plan.adName}"): ` : '';
    const { result } = await createAdCreative(adAccountId, token, plan.payload);
    if (result?.error) {
      for (const id of createdCreatives) await deleteMetaObject(id, token, false);
      logger.warn({ campaignId, metaError: result.error }, '[MetaUpdater] Creative rejected — no changes applied');
      return fail(400, `${label}Meta rejected the updated ad: ${metaErrorMessage(result.error)} No changes were made on Meta.`);
    }
    plan.newCreativeId = String(result.id);
    createdCreatives.push(plan.newCreativeId);
  }

  const applied: string[] = [];
  const failed: Array<{ change: string; error: string }> = [];

  // ── 5. Campaign ────────────────────────────────────────────────────────────
  let campaignOk = true;
  if (nameChanged) {
    const r = await metaPost(`/${current.meta_campaign_id}`, token, { name: next.name });
    if (r?.error) {
      campaignOk = false;
      failed.push({ change: `Campaign name → "${next.name}"`, error: metaErrorMessage(r.error) });
      delete adSetBody.name; // keep ad set name consistent with the campaign name Meta kept
    } else {
      applied.push(`Campaign name: "${current.name}" → "${next.name}"`);
    }
  }

  // ── 6. Ad set ──────────────────────────────────────────────────────────────
  let adSetOk = true;
  if (Object.keys(adSetBody).length) {
    const r = await metaPost(`/${current.meta_adset_id}`, token, adSetBody);
    if (r?.error) {
      adSetOk = false;
      failed.push({ change: adSetChanges.join('; ') || 'Ad set', error: metaErrorMessage(r.error) });
    } else {
      applied.push(...adSetChanges);
    }
  }

  // ── 7. Ads ─────────────────────────────────────────────────────────────────
  const finalAds: Array<Record<string, any>> = [];
  const adSetIsActive = liveAdSet.status === 'ACTIVE';
  let adFailures = 0;

  for (const plan of plans) {
    const label = nextAds.length > 1 ? `Ad ${plan.idx + 1} ("${plan.adName}")` : 'Ad';
    if (!plan.metaAdId) {
      const r = await metaPost(`/${adAccountId}/ads`, token, {
        name:     plan.adName,
        adset_id: current.meta_adset_id,
        creative: { creative_id: plan.newCreativeId },
        status:   adSetIsActive ? 'ACTIVE' : 'PAUSED',
      });
      if (r?.error) {
        adFailures++;
        failed.push({ change: `${label}: add new ad`, error: metaErrorMessage(r.error) });
        await deleteMetaObject(plan.newCreativeId!, token, false);
      } else {
        applied.push(`${label}: added`);
        finalAds.push({ ...plan.data, _meta_ad_id: String(r.id), _meta_creative_id: plan.newCreativeId });
      }
      continue;
    }

    const prev = curById.get(plan.metaAdId)!;
    if (!plan.needsCreative && !plan.renamed) {
      finalAds.push({ ...plan.data, _meta_ad_id: plan.metaAdId, _meta_creative_id: prev._meta_creative_id || null });
      continue;
    }
    const body: Record<string, any> = {};
    if (plan.needsCreative) body.creative = { creative_id: plan.newCreativeId };
    if (plan.renamed)       body.name     = plan.adName;
    const r = await metaPost(`/${plan.metaAdId}`, token, body);
    if (r?.error) {
      adFailures++;
      failed.push({ change: `${label}: ${plan.needsCreative ? 'update content' : 'rename'}`, error: metaErrorMessage(r.error) });
      if (plan.newCreativeId) await deleteMetaObject(plan.newCreativeId, token, false);
      finalAds.push({ ...prev }); // Meta still has the old version
    } else {
      applied.push(`${label}: ${plan.needsCreative ? 'content updated (Meta will re-review the ad)' : `renamed to "${plan.adName}"`}`);
      finalAds.push({ ...plan.data, _meta_ad_id: plan.metaAdId, _meta_creative_id: plan.needsCreative ? plan.newCreativeId : (prev._meta_creative_id || null) });
    }
  }

  for (const ad of removedAds) {
    const label = `Ad "${ad.name || ad._meta_ad_id}"`;
    if (finalAds.length === 0) {
      // Every other ad failed — never leave the ad set empty.
      finalAds.push({ ...ad });
      failed.push({ change: `${label}: remove`, error: 'Skipped so the campaign keeps at least one ad.' });
      continue;
    }
    const del = await deleteMetaObject(String(ad._meta_ad_id), token, true);
    if (!del.ok) {
      adFailures++;
      failed.push({ change: `${label}: remove`, error: del.error || 'Delete failed' });
      finalAds.push({ ...ad });
    } else {
      applied.push(`${label}: removed`);
    }
  }

  // ── 8. Save to ZoikoVertex only what Meta accepted ─────────────────────────
  const patch = buildLocalPatch(edits);
  if (campaignOk) patch.name = next.name;
  if (adSetOk) {
    patch[budgetField]  = newBudget;
    // Keep the stored timestamps unless the date was really changed (it was sent to Meta then).
    if (scheduleChanged(current.start_at, next.start_at)) patch.start_at = adSetBody.start_time ?? next.start_at ?? null;
    if (scheduleChanged(current.end_at,   next.end_at))   patch.end_at   = adSetBody.end_time   ?? next.end_at   ?? null;
    patch.targeting     = next.targeting;
    patch.device_type   = next.device_type ?? null;
    patch.boost_settings = {
      ...(current.boost_settings || {}),
      placements:  (next.boost_settings || {}).placements  ?? (current.boost_settings || {}).placements,
      device_type: (next.boost_settings || {}).device_type ?? (current.boost_settings || {}).device_type,
    };
  }
  patch.ads_data         = stripForStorage(finalAds);
  patch.meta_ad_id       = finalAds[0]?._meta_ad_id       || current.meta_ad_id;
  patch.meta_creative_id = finalAds[0]?._meta_creative_id || current.meta_creative_id;
  if (adFailures === 0) {
    if ('creative' in edits) patch.creative = edits.creative;
    if (welcomeChanged)      patch.welcome_message = next.welcome_message;
  }
  patch.meta_error = failed.length
    ? `Some changes were not applied on Meta: ${failed.map(f => `${f.change} (${f.error})`).join('; ')}`
    : null;

  const saved = await savePatch(campaignId, workspaceId, patch);

  // ── 9. Read back from Meta and verify both sides match ─────────────────────
  const verification = await verifyAgainstMeta(token, current, saved || { ...current, ...patch }, curIsDaily, currency);
  for (const v of verification.filter(c => !c.ok)) {
    warnings.push(`Meta shows a different value for ${v.check} (expected ${JSON.stringify(v.expected)}, Meta has ${JSON.stringify(v.actual)}).`);
  }

  await logEvent(workspaceId, campaignId, 'campaign.meta.updated', actorId, current.status, { applied, failed, verification });
  logger.info({ campaignId, applied, failed: failed.length }, '[MetaUpdater] Published campaign updated on Meta');

  return {
    success:    failed.length === 0,
    httpStatus: failed.length === 0 ? 200 : (applied.length ? 207 : 502),
    error:      failed.length ? `${failed.length} change(s) could not be applied on Meta.` : undefined,
    applied,
    failed,
    warnings: dedupe(warnings),
    verification,
    campaign: saved || undefined,
  };
}

function dedupe(list: string[]): string[] {
  return [...new Set(list)];
}

/** Fields of the edit that don't live on Meta and can be saved directly. */
function buildLocalPatch(edits: Record<string, any>): Record<string, any> {
  const patch: Record<string, any> = {};
  const synced = new Set<string>(META_SYNCED_FIELDS);
  for (const [k, v] of Object.entries(edits)) {
    if (v === undefined || synced.has(k) || PROTECTED_FIELDS.has(k)) continue;
    patch[k] = v;
  }
  return patch;
}

/** Ads as stored in ads_data — keeps the Meta IDs that link each ad to Meta. */
function stripForStorage(ads: Array<Record<string, any>>): Array<Record<string, any>> {
  return ads.map(a => ({ ...a, _meta_ad_id: a._meta_ad_id || null, _meta_creative_id: a._meta_creative_id || null }));
}

async function savePatch(campaignId: string, workspaceId: string, patch: Record<string, any>): Promise<Record<string, any> | null> {
  const { data, error } = await supabaseAdmin
    .from('campaigns')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .select()
    .single();
  if (error) {
    logger.error({ campaignId, err: error.message }, '[MetaUpdater] Failed to save campaign after Meta update');
    return null;
  }
  return data;
}

/** Reads the campaign, ad set and ads back from Meta and compares them to ZoikoVertex. */
async function verifyAgainstMeta(
  token: string,
  before: Record<string, any>,
  saved: Record<string, any>,
  isDaily: boolean,
  currency: string,
): Promise<VerificationCheck[]> {
  const checks: VerificationCheck[] = [];
  const [camp, adSet] = await Promise.all([
    metaGet(`/${before.meta_campaign_id}?fields=name`, token),
    metaGet(`/${before.meta_adset_id}?fields=daily_budget,lifetime_budget,start_time,end_time`, token),
  ]);

  if (!camp?.error) checks.push({ check: 'campaign name', expected: saved.name, actual: camp.name, ok: camp.name === saved.name });

  if (!adSet?.error) {
    const field    = isDaily ? 'budget_daily' : 'budget_total';
    const metaRaw  = adSet[isDaily ? 'daily_budget' : 'lifetime_budget'];
    const actual   = metaRaw !== undefined ? fromBudgetMinorUnit(metaRaw, currency) : null;
    const expected = Number(saved[field]);
    checks.push({ check: isDaily ? 'daily budget' : 'lifetime budget', expected, actual, ok: actual === expected });
    if (saved.end_at) {
      const ok = toMillis(adSet.end_time) === toMillis(saved.end_at);
      checks.push({ check: 'end date', expected: saved.end_at, actual: adSet.end_time ?? null, ok });
    }
  }

  const ads: Array<Record<string, any>> = Array.isArray(saved.ads_data) ? saved.ads_data : [];
  const liveAds = await Promise.all(ads.filter(a => a._meta_ad_id).map(a =>
    metaGet(`/${a._meta_ad_id}?fields=id,name,creative{id}`, token).then(r => ({ a, r })),
  ));
  for (const { a, r } of liveAds) {
    if (r?.error) { checks.push({ check: `ad ${a._meta_ad_id}`, expected: 'exists', actual: metaErrorMessage(r.error), ok: false }); continue; }
    if (a._meta_creative_id) {
      checks.push({ check: `ad ${a._meta_ad_id} creative`, expected: a._meta_creative_id, actual: r.creative?.id ?? null, ok: String(r.creative?.id) === String(a._meta_creative_id) });
    }
  }
  return checks;
}

// ── Meta → ZoikoVertex ────────────────────────────────────────────────────────

export interface RefreshResult {
  success:  boolean;
  httpStatus: number;
  error?:   string;
  changes:  Array<{ field: string; from: unknown; to: unknown }>;
  campaign?: Record<string, any>;
}

// Meta campaign status → ZoikoVertex status
const META_STATUS_MAP: Record<string, string> = {
  ACTIVE: 'ACTIVE', PAUSED: 'PAUSED', DELETED: 'CANCELLED', ARCHIVED: 'COMPLETED',
};
// Only these local statuses are driven by Meta — review/approval states are owned by ZoikoVertex.
const META_DRIVEN_STATUSES = new Set(['ACTIVE', 'PAUSED', 'PAUSING', 'SCHEDULED', 'COMPLETED', 'CANCELLED']);

export async function refreshCampaignFromMeta(
  campaignId:  string,
  workspaceId: string,
  actorId:     string | null = null,
): Promise<RefreshResult> {
  const { data: current } = await supabaseAdmin
    .from('campaigns')
    .select('*')
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .single();
  if (!current) return { success: false, httpStatus: 404, error: 'Campaign not found.', changes: [] };
  if (!current.meta_campaign_id) return { success: false, httpStatus: 400, error: 'This campaign has not been published to Meta yet.', changes: [] };

  const resolved = await resolveCampaignMetaAccount(current.selected_meta_account_id, workspaceId);
  if (!resolved?.token) return { success: false, httpStatus: 400, error: 'Meta access token not found. Please reconnect your Facebook account.', changes: [] };
  const token = resolved.token;

  const [camp, adSet, acct] = await Promise.all([
    metaGet(`/${current.meta_campaign_id}?fields=name,status`, token),
    current.meta_adset_id ? metaGet(`/${current.meta_adset_id}?fields=daily_budget,lifetime_budget,start_time,end_time`, token) : Promise.resolve(null),
    resolved.adAccountId ? metaGet(`/${resolved.adAccountId}?fields=currency`, token) : Promise.resolve(null),
  ]);
  if (camp?.error) return { success: false, httpStatus: 502, error: `Could not read the campaign on Meta: ${metaErrorMessage(camp.error)}`, changes: [] };
  const currency = acct?.currency || current.budget_currency || 'USD';

  const patch: Record<string, any> = {};
  const changes: RefreshResult['changes'] = [];
  const set = (field: string, to: unknown, equal: boolean) => {
    if (!equal) { patch[field] = to; changes.push({ field, from: current[field] ?? null, to }); }
  };

  if (camp.name) set('name', camp.name, camp.name === current.name);
  const mappedStatus = META_STATUS_MAP[camp.status];
  if (mappedStatus && META_DRIVEN_STATUSES.has(current.status)) set('status', mappedStatus, mappedStatus === current.status);

  if (adSet && !adSet.error) {
    if (adSet.daily_budget !== undefined && Number(adSet.daily_budget) > 0) {
      const v = fromBudgetMinorUnit(adSet.daily_budget, currency);
      set('budget_daily', v, Number(current.budget_daily) === v);
    }
    if (adSet.lifetime_budget !== undefined && Number(adSet.lifetime_budget) > 0) {
      const v = fromBudgetMinorUnit(adSet.lifetime_budget, currency);
      set('budget_total', v, Number(current.budget_total) === v);
    }
    if (adSet.start_time) set('start_at', adSet.start_time, toMillis(adSet.start_time) === toMillis(current.start_at));
    if (adSet.end_time)   set('end_at',   adSet.end_time,   toMillis(adSet.end_time)   === toMillis(current.end_at));
  }

  if (!changes.length) return { success: true, httpStatus: 200, changes, campaign: current };

  const saved = await savePatch(campaignId, workspaceId, patch);
  if (!saved) return { success: false, httpStatus: 500, error: 'Failed to save the values read from Meta.', changes };
  await logEvent(workspaceId, campaignId, 'campaign.meta.refreshed', actorId, current.status, { changes });
  return { success: true, httpStatus: 200, changes, campaign: saved };
}
