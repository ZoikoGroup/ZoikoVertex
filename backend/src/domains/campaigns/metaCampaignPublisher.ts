/**
 * metaCampaignPublisher.ts
 *
 * Publishes a campaign from our DB to Meta's Marketing API.
 * Uses the CLIENT's own connected Meta ad account — not an agency account.
 *
 * Flow:
 *   1. Load campaign + creative + targeting from DB
 *   2. Load client's connected Meta account (access_token, ad_account_id, page_id)
 *   3. Create Meta Campaign → Ad Set → Ad Creative → Ad
 *   4. Store meta IDs back to DB
 *   5. Update campaign status to ACTIVE
 *
 * Meta Graph API v21.0 — https://developers.facebook.com/docs/marketing-api
 */

import { supabaseAdmin } from '../../shared/supabase';
import { logger }        from '../../shared/logger';
import { PublishReporter, type PublishReport } from './metaPublishReport';
import { resolveCampaignMetaAccount } from './resolveCampaignMetaAccount';
import {
  appSecretProof, metaPost, metaGet, deleteMetaObject, createAdCreative, META_GRAPH,
} from './metaGraph';
import {
  toBudgetMinorUnit, buildAdSetTargeting, buildCreativePayload, resolveAdsData,
} from './metaCampaignSpec';


// ── Objective mapping ─────────────────────────────────────────────────────────

const OBJECTIVE_MAP: Record<string, string> = {
  TRAFFIC:          'OUTCOME_TRAFFIC',
  ENGAGEMENT:       'OUTCOME_ENGAGEMENT',
  AWARENESS:        'OUTCOME_AWARENESS',
  LEAD_GENERATION:  'OUTCOME_LEADS',
  CONVERSIONS:      'OUTCOME_SALES',
};

const OPTIMIZATION_MAP: Record<string, string> = {
  LANDING_PAGE_VIEWS:          'LANDING_PAGE_VIEWS',
  LINK_CLICKS:                 'LINK_CLICKS',
  REACH:                       'REACH',
  POST_ENGAGEMENT:             'POST_ENGAGEMENT',
  THRUPLAY:                    'THRUPLAY',
  TWO_SECOND_VIDEO_VIEWS:      'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS',
  OFFSITE_CONVERSIONS:         'OFFSITE_CONVERSIONS',
  LEAD_GENERATION:             'LEAD_GENERATION',
  QUALITY_LEAD:                'QUALITY_LEAD',
  AD_RECALL_LIFT:              'AD_RECALL_LIFT',
  CONVERSATIONS:               'CONVERSATIONS',
  IMPRESSIONS:                 'IMPRESSIONS',
};

// ── Conversion event name → Meta standard event ───────────────────────────────
const CONV_EVENT_MAP: Record<string, string> = {
  // Display-name format (legacy)
  'Add payment info':       'ADD_PAYMENT_INFO',
  'Add to cart':            'ADD_TO_CART',
  'Add to wishlist':        'ADD_TO_WISHLIST',
  'Complete registration':  'COMPLETE_REGISTRATION',
  'Donate':                 'DONATE',
  'Initiate checkout':      'INITIATE_CHECKOUT',
  'Purchase':               'PURCHASE',
  'Search':                 'SEARCH',
  'Start trial':            'START_TRIAL',
  'Subscribe':              'SUBSCRIBE',
  'View content':           'VIEW_CONTENT',
  // Meta API uppercase format (from pixel picker)
  'ADD_PAYMENT_INFO':       'ADD_PAYMENT_INFO',
  'ADD_TO_CART':            'ADD_TO_CART',
  'ADD_TO_WISHLIST':        'ADD_TO_WISHLIST',
  'COMPLETE_REGISTRATION':  'COMPLETE_REGISTRATION',
  'DONATE':                 'DONATE',
  'INITIATE_CHECKOUT':      'INITIATE_CHECKOUT',
  'LEAD':                   'LEAD',
  'PURCHASE':               'PURCHASE',
  'SEARCH':                 'SEARCH',
  'START_TRIAL':            'START_TRIAL',
  'SUBSCRIBE':              'SUBSCRIBE',
  'VIEW_CONTENT':           'VIEW_CONTENT',
};

// ── Objective → valid optimization goals ─────────────────────────────────────
// Meta rejects ad sets with optimization goals not valid for the campaign objective.
const OBJECTIVE_VALID_GOALS: Record<string, Set<string>> = {
  OUTCOME_AWARENESS:  new Set(['REACH','IMPRESSIONS','AD_RECALL_LIFT','THRUPLAY','TWO_SECOND_CONTINUOUS_VIDEO_VIEWS']),
  OUTCOME_TRAFFIC:    new Set(['LANDING_PAGE_VIEWS','LINK_CLICKS','CONVERSATIONS','IMPRESSIONS']),
  OUTCOME_ENGAGEMENT: new Set(['POST_ENGAGEMENT','IMPRESSIONS','REACH','THRUPLAY','TWO_SECOND_CONTINUOUS_VIDEO_VIEWS','CONVERSATIONS']),
  OUTCOME_LEADS:      new Set(['LEAD_GENERATION','QUALITY_LEAD','CONVERSATIONS','LINK_CLICKS','LANDING_PAGE_VIEWS']),
  OUTCOME_SALES:      new Set(['OFFSITE_CONVERSIONS','LINK_CLICKS','LANDING_PAGE_VIEWS','IMPRESSIONS','REACH']),
};

const OBJECTIVE_DEFAULT_GOAL: Record<string, string> = {
  OUTCOME_AWARENESS:  'REACH',
  OUTCOME_TRAFFIC:    'LANDING_PAGE_VIEWS',
  OUTCOME_ENGAGEMENT: 'POST_ENGAGEMENT',
  OUTCOME_LEADS:      'LANDING_PAGE_VIEWS',
  OUTCOME_SALES:      'LANDING_PAGE_VIEWS',
};

// ── Rollback of partially created Meta objects ────────────────────────────────
// metaPost/metaGet never throw on a Meta error — they return { error } — so every
// cleanup call must inspect the response body. A swallowed failure here is what
// leaves an empty campaign (no ad) sitting in Meta Ads Manager.

export interface CreatedMetaObjects {
  creativeIds: string[];
  campaignId:  string;
  adsetId:     string;
  adIds:       string[];
}

type MetaObjectType = 'ad' | 'adset' | 'campaign' | 'creative';

export interface RollbackItem {
  type:   MetaObjectType;
  id:     string;
  ok:     boolean;
  error?: string;
}

/**
 * Deletes everything created during a failed publish (ads → ad set → campaign → creatives)
 * and records the outcome of every delete in the publish report.
 * Returns the objects that could NOT be removed.
 */
export async function rollbackMetaObjects(
  created: CreatedMetaObjects,
  token: string,
  reporter: PublishReporter,
): Promise<RollbackItem[]> {
  const targets: Array<{ type: MetaObjectType; id: string }> = [
    ...created.adIds.map(id => ({ type: 'ad' as const, id })),
    ...(created.adsetId    ? [{ type: 'adset' as const,    id: created.adsetId }]    : []),
    ...(created.campaignId ? [{ type: 'campaign' as const, id: created.campaignId }] : []),
    ...created.creativeIds.map(id => ({ type: 'creative' as const, id })),
  ];
  if (targets.length === 0) return [];

  const results: RollbackItem[] = [];
  for (const t of targets) {
    const res = await deleteMetaObject(t.id, token, t.type !== 'creative');
    results.push({ ...t, ...res });
  }

  // Deleting a campaign cascades to its ad sets and ads, so a failed ad/ad-set delete
  // is not a leftover when the campaign delete itself succeeded.
  const campaignRemoved = !created.campaignId || results.some(r => r.type === 'campaign' && r.ok);
  const leftovers = results.filter(r => !r.ok && !(campaignRemoved && (r.type === 'ad' || r.type === 'adset')));

  reporter.addStep({
    step:     'rollback',
    status:   leftovers.length ? 'error' : 'ok',
    notes:    leftovers.length
      ? `Could not remove ${leftovers.length} Meta object(s): ${leftovers.map(l => `${l.type} ${l.id}`).join(', ')}`
      : `Removed ${results.length} partially created Meta object(s)`,
    received: results,
  });
  if (leftovers.length) {
    logger.error({ leftovers }, '[MetaPublisher] Rollback incomplete — orphaned Meta objects remain');
  }
  return leftovers;
}

// ── Main publisher ────────────────────────────────────────────────────────────

export interface PublishResult {
  success:           boolean;
  meta_campaign_id?: string;
  meta_adset_id?:    string;
  meta_creative_id?: string;
  meta_ad_id?:       string;
  error?:            string;
  warnings?:         string[];
  publish_report?:   PublishReport;
}

export async function publishCampaignToMeta(
  campaignId: string,
  workspaceId: string,
): Promise<PublishResult> {

  const reporter = new PublishReporter(campaignId, workspaceId);
  const warnings: string[] = [];

  // ── 1. Load campaign ──────────────────────────────────────────────────────
  const { data: campaign, error: campErr } = await supabaseAdmin
    .from('campaigns')
    .select('*')
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .single();

  if (campErr || !campaign) {
    reporter.addStep({ step: 'load_campaign', status: 'error', error: campErr?.message || 'Campaign not found' });
    return { success: false, error: `Campaign not found: ${campErr?.message}`, publish_report: reporter.finalize('FAILED') };
  }

  reporter.addStep({
    step: 'load_campaign',
    status: 'ok',
    received: {
      id:         campaign.id,
      name:       campaign.name,
      objective:  campaign.objective,
      status:     campaign.status,
      budget_daily:  campaign.budget_daily,
      budget_total:  campaign.budget_total,
      budget_currency: campaign.budget_currency,
      start_at:   campaign.start_at,
      end_at:     campaign.end_at,
      platform:   campaign.platform,
    },
  });

  const creative  = (campaign.creative  || {}) as Record<string, any>;

  // ── 2. Load Meta account ──────────────────────────────────────────────────
  // Use selected_meta_account_id if set, otherwise find first Facebook account with ad_account_id
  let accountId = campaign.selected_meta_account_id;
  if (!accountId) {
    const { data: accs } = await supabaseAdmin
      .from('connected_accounts')
      .select('id')
      .eq('workspace_id', workspaceId)
      .in('platform', ['facebook', 'instagram'])
      .not('ad_account_id', 'is', null)
      .limit(1);
    accountId = accs?.[0]?.id;
  }

  if (!accountId) {
    reporter.addStep({ step: 'resolve_meta_account', status: 'error', error: 'No Meta ad account linked — no connected_account with ad_account_id found for this workspace.' });
    return { success: false, error: 'No Meta ad account linked. Go to Campaigns and link your Meta Ad Account.', publish_report: reporter.finalize('FAILED') };
  }

  const { data: account } = await supabaseAdmin
    .from('connected_accounts')
    .select('access_token, refresh_token, ad_account_id, agency_ad_account_id, account_handle, account_name, page_id')
    .eq('id', accountId)
    .eq('workspace_id', workspaceId)
    .single();

  if (!account) {
    reporter.addStep({ step: 'resolve_meta_account', status: 'error', error: `Connected account ${accountId} not found in DB` });
    return { success: false, error: 'Connected account not found.', publish_report: reporter.finalize('FAILED') };
  }

  // user_token  = long-lived User Access Token — used for ALL ad API operations
  //               (campaigns, ad sets, adcreatives, ads). Requires ads_management + pages_manage_ads.
  // page_token  = Page Access Token — used only for page-scoped ops (posts, inbox, etc.)
  //               NOT valid for /{adAccountId}/adcreatives with object_story_spec.
  const userToken  = account.refresh_token || account.access_token;  // prefer user token
  const token      = userToken; // all ad API calls use the user token
  const adAcctRaw  = account.agency_ad_account_id || account.ad_account_id;
  const adAccountId = adAcctRaw?.startsWith('act_') ? adAcctRaw : `act_${adAcctRaw}`;

  if (!token) {
    reporter.addStep({ step: 'resolve_meta_account', status: 'error', error: 'access_token and refresh_token are both null — token has expired', received: { account_id: accountId, account_name: account.account_name } });
    return { success: false, error: 'Access token expired. Please reconnect your Facebook account.', publish_report: reporter.finalize('FAILED') };
  }
  if (!adAcctRaw) {
    reporter.addStep({ step: 'resolve_meta_account', status: 'error', error: 'ad_account_id and agency_ad_account_id are both null — no ad account linked', received: { account_id: accountId, account_name: account.account_name } });
    return { success: false, error: 'No ad account ID found. Please link your Meta Ad Account first.', publish_report: reporter.finalize('FAILED') };
  }

  reporter.addStep({
    step: 'resolve_meta_account',
    status: 'ok',
    received: {
      account_id:     accountId,
      account_name:   account.account_name,
      account_handle: account.account_handle,
      ad_account_id:  adAccountId,
      token_source:   account.refresh_token ? 'refresh_token (user token)' : 'access_token (page token fallback)',
      page_id_stored: (account as any).page_id || null,
    },
  });

  // Every Meta object created during this publish, so a failure at any later step
  // can remove all of them instead of leaving an empty campaign in Ads Manager.
  const created: CreatedMetaObjects = { creativeIds: [], campaignId: '', adsetId: '', adIds: [] };

  const failAndRollback = async (userError: string): Promise<PublishResult> => {
    const leftovers = await rollbackMetaObjects(created, token, reporter);
    const visible   = leftovers.filter(l => l.type !== 'creative'); // creatives don't appear in the campaigns view
    let fullError   = userError;
    if (visible.length) {
      const campaignLeft = visible.find(l => l.type === 'campaign');
      fullError += campaignLeft
        ? ` The partially created Meta campaign ${campaignLeft.id} could not be removed automatically (${campaignLeft.error}) — please delete it in Meta Ads Manager.`
        : ` Some partially created Meta objects could not be removed automatically (${visible.map(v => `${v.type} ${v.id}`).join(', ')}) — please delete them in Meta Ads Manager.`;
    }
    await saveMetaError(campaignId, fullError);
    return { success: false, error: fullError, publish_report: reporter.finalize('FAILED', fullError) };
  };

  // ── Guard: never create a second Meta campaign for an already-published campaign ──
  // A publish only stores meta_campaign_id on success, so if it is set and the Meta
  // campaign still exists, publishing again would create a duplicate.
  if (campaign.meta_campaign_id) {
    const existing = await metaGet(`/${campaign.meta_campaign_id}?fields=id,name,status,effective_status`, token);
    const err      = existing?.error;
    const notFound = !!err && err.code === 100 && (err.error_subcode === 33 || /does not exist|nonexisting/i.test(err.message || ''));
    const deleted  = !err && existing?.status === 'DELETED';

    if (!notFound && !deleted) {
      const msg = err
        ? `This campaign was already published to Meta (campaign ${campaign.meta_campaign_id}) and its current state could not be verified (${err.error_user_msg || err.message}). Not publishing again to avoid creating a duplicate campaign.`
        : `This campaign is already published to Meta (campaign ${campaign.meta_campaign_id}, status ${existing?.effective_status || existing?.status}). Publishing again would create a duplicate — pause or resume it instead, or delete it in Meta Ads Manager before re-publishing.`;
      reporter.addStep({ step: 'check_existing_meta_campaign', status: 'error', error: msg, received: err || existing });
      return { success: false, error: msg, publish_report: reporter.finalize('FAILED', msg) };
    }
    reporter.addStep({
      step:     'check_existing_meta_campaign',
      status:   'ok',
      notes:    `Previous Meta campaign ${campaign.meta_campaign_id} is ${deleted ? 'deleted' : 'gone'} — publishing a new one`,
      received: err || existing,
    });
  }

  // Pre-flight: check user token permissions — Page tokens return empty; user tokens return full grant list
  try {
    const permProof = appSecretProof(userToken);
    const permUrl   = `${META_GRAPH}/me/permissions?access_token=${userToken}${permProof ? `&appsecret_proof=${permProof}` : ''}`;
    const permResp  = await fetch(permUrl);
    const permData  = await permResp.json() as any;
    const granted = (permData?.data || [])
      .filter((p: any) => p.status === 'granted')
      .map((p: any) => p.permission);
    const declined = (permData?.data || [])
      .filter((p: any) => p.status === 'declined')
      .map((p: any) => p.permission);
    const hasAdsManage    = granted.includes('pages_manage_ads');
    const hasAdsRead      = granted.includes('ads_management') || granted.includes('ads_read');
    reporter.addStep({
      step: 'check_token_permissions',
      status: hasAdsManage ? 'ok' : (granted.length === 0 ? 'skipped' : 'warn'),
      notes: granted.length === 0
        ? 'Token returned no permissions — this is a Page Access Token; user token (refresh_token) may be missing'
        : hasAdsManage
          ? `User token has pages_manage_ads ✓ and ads_management: ${hasAdsRead}`
          : 'WARNING: User token is MISSING pages_manage_ads — please reconnect Facebook',
      received: { granted, declined, is_user_token: granted.length > 0 },
    });
    if (!hasAdsManage && granted.length > 0) {
      logger.warn({ campaignId, granted, declined }, '[MetaPublisher] Token missing pages_manage_ads — creative will fail with 200/1487194');
    }
  } catch (e: any) {
    reporter.addStep({ step: 'check_token_permissions', status: 'skipped', error: e?.message });
  }

  // Resolve the Facebook Page ID — must be numeric for object_story_spec.
  // Try the stored page_id column first; if missing or non-numeric (e.g. a username),
  // fetch the user's pages from Meta API at publish time.
  let pageId: string = (account as any).page_id || '';
  const isNumeric = (s: string) => /^\d+$/.test(s);

  if (pageId && isNumeric(pageId)) {
    reporter.addStep({ step: 'resolve_page_id', status: 'ok', notes: 'Used stored page_id from connected_accounts', received: { page_id: pageId } });
    // Verify the ad account is authorized to promote this page — must use user token, not page token
    try {
      const pp1   = appSecretProof(userToken);
      const promResp = await fetch(`${META_GRAPH}/${adAccountId}/promote_pages?fields=id,name&access_token=${userToken}${pp1 ? `&appsecret_proof=${pp1}` : ''}`);
      const promData = await promResp.json() as any;
      const pages = promData?.data || [];
      const authorized = pages.some((p: any) => p.id === pageId);
      reporter.addStep({
        step: 'check_page_adaccount_link',
        status: authorized ? 'ok' : 'warn',
        notes: authorized
          ? `Ad account is authorized to promote page ${pageId}`
          : `WARNING: Ad account ${adAccountId} does NOT have page ${pageId} in its promote_pages list — check Business Manager linking. Promote_pages returned: ${JSON.stringify(pages)}`,
        received: { promote_pages: pages, error: promData.error || null },
      });
      if (!authorized) {
        logger.warn({ campaignId, adAccountId, pageId, promotePages: pages }, '[MetaPublisher] Page not in promote_pages — potential Business Manager config issue');
      }
    } catch (e: any) {
      reporter.addStep({ step: 'check_page_adaccount_link', status: 'skipped', error: e?.message });
    }
  }

  if (!pageId || !isNumeric(pageId)) {
    logger.info({ campaignId, accountId, adAccountId }, '[MetaPublisher] Resolving Facebook Page ID...');

    // Strategy 1: /{ad-account-id}/promote_pages — most reliable.
    // Returns exactly the Pages this ad account is allowed to promote.
    // Requires no special scope beyond basic ads_management.
    try {
      // Strategy 1 must use user token — page token returns empty
      const pp2 = appSecretProof(userToken);
      const r1 = await fetch(`${META_GRAPH}/${adAccountId}/promote_pages?fields=id,name&limit=1&access_token=${userToken}${pp2 ? `&appsecret_proof=${pp2}` : ''}`);
      const d1 = await r1.json() as any;
      if (!d1.error && d1.data?.[0]?.id && isNumeric(d1.data[0].id)) {
        pageId = d1.data[0].id;
        reporter.addStep({ step: 'resolve_page_id', status: 'ok', notes: 'Strategy 1: promote_pages', received: { page_id: pageId, page_name: d1.data[0].name } });
        logger.info({ campaignId, pageId, pageName: d1.data[0].name }, '[MetaPublisher] Resolved Page ID via promote_pages');
      } else {
        reporter.addStep({ step: 'resolve_page_id_strategy1', status: 'skipped', notes: 'promote_pages returned no valid page', received: d1.error || d1 });
      }
    } catch (e: any) { reporter.addStep({ step: 'resolve_page_id_strategy1', status: 'error', error: e?.message }); }

    // Strategy 2: /me/accounts — requires pages_show_list; user token resolves to the user
    if (!pageId || !isNumeric(pageId)) {
      try {
        const pp3 = appSecretProof(userToken);
        const r2 = await fetch(`${META_GRAPH}/me/accounts?fields=id,name&limit=1&access_token=${userToken}${pp3 ? `&appsecret_proof=${pp3}` : ''}`);
        const d2 = await r2.json() as any;
        if (!d2.error && d2.data?.[0]?.id && isNumeric(d2.data[0].id)) {
          pageId = d2.data[0].id;
          reporter.addStep({ step: 'resolve_page_id', status: 'ok', notes: 'Strategy 2: /me/accounts', received: { page_id: pageId, page_name: d2.data[0].name } });
          logger.info({ campaignId, pageId }, '[MetaPublisher] Resolved Page ID via /me/accounts');
        } else {
          reporter.addStep({ step: 'resolve_page_id_strategy2', status: 'skipped', notes: '/me/accounts returned no valid page', received: d2.error || d2 });
        }
      } catch (e: any) { reporter.addStep({ step: 'resolve_page_id_strategy2', status: 'error', error: e?.message }); }
    }

    // Strategy 3: resolve from username — but only if it's a Page, not a personal profile.
    // Pages have a fan_count field; personal profiles don't.
    if (!pageId || !isNumeric(pageId)) {
      const handle = (account.account_handle || '').replace(/^@/, '').trim();
      if (handle) {
        try {
          const pp4 = appSecretProof(userToken);
          const r3  = await fetch(`${META_GRAPH}/${encodeURIComponent(handle)}?fields=id,name,fan_count&access_token=${userToken}${pp4 ? `&appsecret_proof=${pp4}` : ''}`);
          const d3 = await r3.json() as any;
          // fan_count exists on Pages but not personal profiles
          if (!d3.error && d3.id && isNumeric(d3.id) && 'fan_count' in d3) {
            pageId = d3.id;
            reporter.addStep({ step: 'resolve_page_id', status: 'ok', notes: 'Strategy 3: username lookup', received: { page_id: pageId, page_name: d3.name } });
            logger.info({ campaignId, pageId, pageName: d3.name }, '[MetaPublisher] Resolved Page ID via username lookup');
          } else {
            reporter.addStep({ step: 'resolve_page_id_strategy3', status: 'skipped', notes: `username lookup for "${handle}" returned no valid page`, received: d3.error || d3 });
          }
        } catch (e: any) { reporter.addStep({ step: 'resolve_page_id_strategy3', status: 'error', error: e?.message }); }
      }
    }

    if (!pageId || !isNumeric(pageId)) {
      reporter.addStep({ step: 'resolve_page_id', status: 'error', error: 'All 3 Page ID resolution strategies failed — no Facebook Business Page found for this ad account' });
      return {
        success: false,
        error: 'No Facebook Business Page found for this ad account. Please create a Facebook Page in Meta Business Manager and link it to your ad account, then try again.',
        publish_report: reporter.finalize('FAILED'),
      };
    }

    // Persist so future publishes skip this lookup
    await supabaseAdmin
      .from('connected_accounts')
      .update({ page_id: pageId } as any)
      .eq('id', accountId)
      .eq('workspace_id', workspaceId)
      .then(undefined, () => {});
  }

  // ── 3. Check ad account status before doing any work ─────────────────────
  // account_status values: 1=ACTIVE, 2=DISABLED, 3=UNSETTLED, 7=PENDING_REVIEW, 9=IN_GRACE_PERIOD
  // Also capture currency — needed for correct budget minor-unit conversion.
  let adAccountCurrency = 'USD'; // safe default (standard 2-decimal currency)
  try {
    const acctProof = appSecretProof(token);
    const acctResp  = await fetch(`${META_GRAPH}/${adAccountId}?fields=account_status,disable_reason,currency&access_token=${token}${acctProof ? `&appsecret_proof=${acctProof}` : ''}`);
    const acctData = await acctResp.json() as any;
    if (acctData.currency) {
      adAccountCurrency = acctData.currency;
      // Keep the stored currency in step with Meta so ZoikoVertex shows the same symbol.
      await supabaseAdmin.from('connected_accounts')
        .update({ ad_account_currency: acctData.currency } as any)
        .eq('id', accountId).eq('workspace_id', workspaceId)
        .then(undefined, () => {});
    }
    const statusCode: number = acctData.account_status;
    const STATUS_LABELS: Record<number, string> = {
      1: 'ACTIVE', 2: 'DISABLED', 3: 'UNSETTLED', 7: 'PENDING_REVIEW',
      8: 'PENDING_SETTLEMENT', 9: 'IN_GRACE_PERIOD', 100: 'TEMPORARILY_UNAVAILABLE', 101: 'PENDING_CLOSURE',
    };
    const statusLabel = STATUS_LABELS[statusCode] || `UNKNOWN(${statusCode})`;
    reporter.addStep({
      step: 'check_ad_account_status',
      status: statusCode === 1 ? 'ok' : 'warn',
      notes: statusCode === 1
        ? `Ad account is ACTIVE (${acctData.currency})`
        : `Ad account status: ${statusLabel} — creative/ad creation will be blocked until resolved`,
      received: acctData,
    });
    if (statusCode === 3) {
      reporter.addStep({ step: 'check_ad_account_status', status: 'error', error: 'Ad account is UNSETTLED — please add/verify a payment method in Meta Business Manager (business.facebook.com → Billing & Payments)' });
      return {
        success: false,
        error: 'Your Meta ad account has an unsettled balance. Please go to Meta Business Manager → Billing & Payments and add or verify your payment method. Once settled, re-publish this campaign.',
        publish_report: reporter.finalize('FAILED'),
      };
    }
    if (statusCode === 2) {
      return { success: false, error: 'Your Meta ad account is DISABLED. Please review it in Meta Business Manager.', publish_report: reporter.finalize('FAILED') };
    }
  } catch (e: any) {
    reporter.addStep({ step: 'check_ad_account_status', status: 'skipped', error: e?.message });
  }

  // ── 4. Map fields ─────────────────────────────────────────────────────────

  // Normalize objective to uppercase to handle display-label variations (e.g. "Traffic" → "TRAFFIC")
  const normalizedObjective = (campaign.objective || '').toUpperCase().replace(/ /g, '_');
  if (!OBJECTIVE_MAP[normalizedObjective]) {
    logger.warn({ campaignId, objective: campaign.objective }, '[MetaPublisher] Unknown objective — defaulting to OUTCOME_TRAFFIC');
  }
  const metaObjective = OBJECTIVE_MAP[normalizedObjective] || 'OUTCOME_TRAFFIC';

  // Auto-infer optimization goal when not explicitly set (e.g. new wizard campaigns)
  const explicitOptimize = campaign.boost_settings?.optimize;
  let inferredOptimize = explicitOptimize;
  if (!inferredOptimize) {
    const adType = (creative as Record<string, any>)?.meta_ad_type || '';
    if (normalizedObjective === 'AWARENESS')        inferredOptimize = 'REACH';
    else if (normalizedObjective === 'ENGAGEMENT')  inferredOptimize = 'POST_ENGAGEMENT';
    else if (normalizedObjective === 'LEAD_GENERATION') {
      inferredOptimize = adType === 'lead_ad' ? 'LEAD_GENERATION' : 'LANDING_PAGE_VIEWS';
    } else if (normalizedObjective === 'CONVERSIONS') {
      inferredOptimize = campaign.tracking_pixel_id ? 'OFFSITE_CONVERSIONS' : 'LANDING_PAGE_VIEWS';
    } else {
      inferredOptimize = 'LANDING_PAGE_VIEWS';
    }
  }
  const optimizationGoal = OPTIMIZATION_MAP[inferredOptimize] || 'LANDING_PAGE_VIEWS';

  // Special ad categories — Meta requires ["NONE"] not [] for no category.
  // Frontend stores this in boost_settings.special_category (not a top-level DB column).
  const specialCatMap: Record<string, string> = { HOUSING: 'HOUSING', EMPLOYMENT: 'EMPLOYMENT', CREDIT: 'CREDIT' };
  const specialCatValue = campaign.special_ad_category
    || (campaign.boost_settings as Record<string, any>)?.special_category;
  const specialCategories = specialCatValue && specialCatMap[specialCatValue]
    ? [specialCatMap[specialCatValue]]
    : ['NONE'];

  // ── 5. Validate budget — before anything is created on Meta ──────────────

  // Budget: daily vs total (lifetime)
  const budgetBody: Record<string, any> = {};
  if (campaign.budget_daily) {
    budgetBody.daily_budget = toBudgetMinorUnit(campaign.budget_daily, adAccountCurrency);
  } else if (campaign.budget_total) {
    budgetBody.lifetime_budget = toBudgetMinorUnit(campaign.budget_total, adAccountCurrency);
    // lifetime_budget requires end_time
    if (!campaign.end_at) {
      // Default: 30 days from now
      budgetBody.end_time = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    }
  } else {
    logger.error({ campaignId }, '[MetaPublisher] No budget set — cannot publish');
    reporter.addStep({ step: 'validate_budget', status: 'error', error: 'No budget configured' });
    return { success: false, error: 'No budget set for this campaign. Please set a daily or total budget before publishing.', publish_report: reporter.finalize('FAILED') };
  }

  // ── 6. Build + create ad creatives FIRST ─────────────────────────────────
  // Ad creatives are ad-account-level objects that don't depend on the campaign or
  // ad set. Creating them before the campaign means the most common failure —
  // Meta rejecting the creative (e.g. 200/1487194 when the ad account isn't allowed
  // to advertise for the Page) — leaves nothing behind in Meta Ads Manager.

  // Resolve all ads: use ads_data array if present, else fall back to single creative
  const adsData = resolveAdsData(campaign);

  logger.info({
    campaignId,
    source: Array.isArray(campaign.ads_data) && campaign.ads_data.length > 0 ? 'ads_data' : 'creative',
    adsCount: adsData.length,
    firstAd: {
      headline:         adsData[0]?.headline,
      landing_page_url: adsData[0]?.landing_page_url,
      copy_text:        adsData[0]?.copy_text,
      ad_image_url:     adsData[0]?.ad_image_url ? '(set)' : '(empty)',
      cta_text:         adsData[0]?.cta_text,
    },
    pageId,
  }, '[MetaPublisher] Creative data resolved from DB');

  // Every ad must publish — a failure in any ad fails (and rolls back) the whole
  // publish, so no ad silently goes missing from the campaign.
  // Maps are keyed by original ad index.
  const createdAdIds       = new Map<number, string>();
  const createdCreativeIds = new Map<number, string>();
  const adNames            = new Map<number, string>();
  let firstCreativeId = '';
  let firstAdId       = '';

  for (let idx = 0; idx < adsData.length; idx++) {
    const adData      = adsData[idx];
    // Prefix errors with the ad's position when the campaign has several ads.
    const adLabel     = adsData.length > 1 ? `Ad ${idx + 1} ("${adData.name || `Ad ${idx + 1}`}"): ` : '';
    const built = buildCreativePayload({ campaign, pageId, accountHandle: account.account_handle || '' }, adData, idx);
    if (!built.ok) {
      reporter.addStep({ step: `build_creative_ad${idx}`, status: 'error', error: built.error });
      return failAndRollback(adLabel + built.error);
    }
    for (const w of built.warnings) {
      reporter.addStep({ step: w.step, status: 'warn', notes: w.message });
      warnings.push(w.message);
    }
    const { payload: creativePayload, adName } = built;

    reporter.addStep({ step: `create_creative_ad${idx}`, status: 'ok', notes: `Sending creative for ad[${idx}] "${adName}" to Meta...`, sent: creativePayload });

    const { result: metaCreative, retriedWithoutWelcome, sentPayload } = await createAdCreative(adAccountId, token, creativePayload);
    if (retriedWithoutWelcome) {
      reporter.addStep({ step: `create_creative_ad${idx}_retry`, status: 'ok', notes: 'Retried without page_welcome_message (token lacks pages_messaging scope)', sent: sentPayload });
    }

    if (metaCreative.error) {
      const detail = metaCreative.error.error_user_msg || metaCreative.error.message;
      logger.warn({ ad: adName, metaError: metaCreative.error }, '[MetaPublisher] Creative failed');
      reporter.addStep({ step: `create_creative_ad${idx}_response`, status: 'error', error: detail, received: metaCreative.error, notes: `ad[${idx}] "${adName}"` });
      return failAndRollback(`${adLabel}Meta API (creative): ${detail}`);
    }

    const metaCreativeId = metaCreative.id as string;
    reporter.addStep({ step: `create_creative_ad${idx}_response`, status: 'ok', meta_id: metaCreativeId, received: metaCreative, notes: `ad[${idx}] "${adName}"` });
    reporter.pushCreativeId(metaCreativeId);
    created.creativeIds.push(metaCreativeId);
    createdCreativeIds.set(idx, metaCreativeId);
    adNames.set(idx, adName);
    if (idx === 0) firstCreativeId = metaCreativeId;
  }

  // ── 7. Create Meta Campaign ───────────────────────────────────────────────

  logger.info({ campaignId, adAccountId, metaObjective, specialCategories }, '[MetaPublisher] Creating campaign on Meta');

  const campaignCreateBody: Record<string, any> = {
    name:                  campaign.name,
    objective:             metaObjective,
    status:                'PAUSED',
    special_ad_categories: specialCategories,
    is_adset_budget_sharing_enabled: false,
  };

  // EU compliance: add beneficiary + payer as ad labels
  if (campaign.eu_targeting) {
    campaignCreateBody.adlabels = [
      ...(campaign.eu_beneficiary ? [{ name: `EU-Beneficiary: ${campaign.eu_beneficiary}` }] : []),
      ...(campaign.eu_payer       ? [{ name: `EU-Payer: ${campaign.eu_payer}` }]             : []),
    ];
  }

  reporter.addStep({ step: 'create_campaign', status: 'ok', notes: 'Sending campaign to Meta...', sent: campaignCreateBody });

  const metaCamp = await metaPost(`/${adAccountId}/campaigns`, token, campaignCreateBody);

  if (metaCamp.error) {
    const detail = metaCamp.error.error_user_msg || metaCamp.error.message;
    logger.error({ metaError: metaCamp.error }, '[MetaPublisher] Campaign creation failed');
    reporter.addStep({ step: 'create_campaign_response', status: 'error', error: detail, received: metaCamp.error });
    return failAndRollback(`Meta API (campaign): ${detail}`);
  }

  const metaCampaignId = metaCamp.id as string;
  created.campaignId   = metaCampaignId;
  reporter.addStep({ step: 'create_campaign_response', status: 'ok', meta_id: metaCampaignId, received: metaCamp });
  reporter.setMetaIds({ campaign_id: metaCampaignId });
  logger.info({ metaCampaignId }, '[MetaPublisher] Campaign created');

  // ── 8. Create Meta Ad Set ─────────────────────────────────────────────────

  const { targeting: adSetTargeting, warnings: targetingWarnings } = buildAdSetTargeting(campaign);
  for (const w of targetingWarnings) {
    reporter.addStep({ step: w.step, status: 'warn', notes: w.message });
    warnings.push(w.message);
  }

  // billing_event must match optimization_goal for some goals
  const BILLING_EVENT_MAP: Record<string, string> = {
    REACH:                             'IMPRESSIONS',
    IMPRESSIONS:                       'IMPRESSIONS',
    LANDING_PAGE_VIEWS:                'IMPRESSIONS',
    LINK_CLICKS:                       'LINK_CLICKS',
    THRUPLAY:                          'THRUPLAY',
    TWO_SECOND_CONTINUOUS_VIDEO_VIEWS: 'IMPRESSIONS',
    POST_ENGAGEMENT:                   'IMPRESSIONS',
    LEAD_GENERATION:                   'IMPRESSIONS',
    QUALITY_LEAD:                      'IMPRESSIONS',
    OFFSITE_CONVERSIONS:               'IMPRESSIONS',
    CONVERSATIONS:                     'IMPRESSIONS',
    PROFILE_VISITS:                    'IMPRESSIONS',
  };
  const billingEvent = BILLING_EVENT_MAP[optimizationGoal] ?? 'IMPRESSIONS';

  const adSetBody: Record<string, any> = {
    name:               `${campaign.name} — Ad Set`,
    campaign_id:        metaCampaignId,
    optimization_goal:  optimizationGoal,
    billing_event:      billingEvent,
    bid_strategy:       'LOWEST_COST_WITHOUT_CAP', // no bid amount needed
    targeting:          adSetTargeting,
    status:             'PAUSED', // activate after ads are created
    ...budgetBody,
  };

  // Validate optimization goal is compatible with the campaign objective.
  // Meta rejects ad sets whose optimization_goal is not in the valid set for the objective.
  const validGoals = OBJECTIVE_VALID_GOALS[metaObjective];
  if (validGoals && !validGoals.has(adSetBody.optimization_goal)) {
    const fallbackGoal = OBJECTIVE_DEFAULT_GOAL[metaObjective] || 'LANDING_PAGE_VIEWS';
    const msg = `Optimization goal "${adSetBody.optimization_goal}" is not valid for objective "${metaObjective}" — downgraded to "${fallbackGoal}".`;
    reporter.addStep({ step: 'validate_optimization_goal', status: 'warn', notes: msg });
    warnings.push(msg);
    logger.warn({ campaignId, metaObjective, was: adSetBody.optimization_goal, now: fallbackGoal }, '[MetaPublisher] Incompatible optimization goal downgraded');
    adSetBody.optimization_goal = fallbackGoal;
    adSetBody.billing_event     = BILLING_EVENT_MAP[fallbackGoal] ?? 'IMPRESSIONS';
  }

  // THRUPLAY requires a video ad — if no video is present, downgrade to IMPRESSIONS.
  // creative is available here; adsData is resolved later but we can check the top-level creative field.
  if (adSetBody.optimization_goal === 'THRUPLAY') {
    const firstAdType = creative.meta_ad_type || '';
    const hasVideo    = firstAdType === 'video_ad' && !!creative.ad_video_url;
    if (!hasVideo) {
      const msg = 'THRUPLAY optimization requires a video ad — downgraded to IMPRESSIONS because no video asset was found.';
      reporter.addStep({ step: 'validate_thruplay', status: 'warn', notes: msg });
      warnings.push(msg);
      adSetBody.optimization_goal = 'IMPRESSIONS';
      adSetBody.billing_event     = 'IMPRESSIONS';
    }
  }

  // promoted_object — use adSetBody.optimization_goal (may have been downgraded above)
  const finalOptGoal = adSetBody.optimization_goal as string;
  if (finalOptGoal === 'OFFSITE_CONVERSIONS') {
    const pixelIdRaw = String(campaign.tracking_pixel_id || '').trim();
    if (pixelIdRaw && /^\d+$/.test(pixelIdRaw)) {
      // Support both old display-name format ("Purchase") via CONV_EVENT_MAP
      // and new Meta API format stored from the pixel picker ("PURCHASE", "LEAD", etc.)
      const rawEvent  = campaign.conversion_event || 'PURCHASE';
      const metaEvent = CONV_EVENT_MAP[rawEvent] || rawEvent.toUpperCase().replace(/ /g, '_');
      adSetBody.promoted_object = { pixel_id: pixelIdRaw, custom_event_type: metaEvent };
    } else {
      // No pixel — downgrade and warn the user clearly
      adSetBody.optimization_goal = 'LANDING_PAGE_VIEWS';
      adSetBody.billing_event     = 'IMPRESSIONS';
      const msg = 'No Meta Pixel configured — conversion optimization downgraded to Landing Page Views. To enable proper conversion tracking, add your Pixel ID to this campaign in Meta Ads Manager.';
      reporter.addStep({ step: 'optimize_goal_downgrade', status: 'warn', notes: msg });
      warnings.push(msg);
      logger.warn({ campaignId }, '[MetaPublisher] OFFSITE_CONVERSIONS → LANDING_PAGE_VIEWS (no pixel)');
    }
  } else if (finalOptGoal === 'CONVERSATIONS') {
    // Message ads require page_id in promoted_object
    adSetBody.promoted_object = { page_id: pageId };
  } else if (finalOptGoal === 'LEAD_GENERATION' || finalOptGoal === 'QUALITY_LEAD') {
    // Lead ads require page_id in promoted_object
    adSetBody.promoted_object = { page_id: pageId };
  }

  // Schedule — Meta rejects start_time in the past; only set it if it's in the future
  if (campaign.start_at) {
    const startDate = new Date(campaign.start_at);
    if (startDate > new Date()) adSetBody.start_time = startDate.toISOString();
  }
  if (campaign.end_at) adSetBody.end_time = new Date(campaign.end_at).toISOString();

  reporter.addStep({ step: 'create_adset', status: 'ok', notes: 'Sending ad set to Meta...', sent: adSetBody });

  const metaAdSet = await metaPost(`/${adAccountId}/adsets`, token, adSetBody);

  if (metaAdSet.error) {
    const detail = metaAdSet.error.error_user_msg || metaAdSet.error.message;
    logger.error({ metaError: metaAdSet.error }, '[MetaPublisher] Ad set creation failed');
    reporter.addStep({ step: 'create_adset_response', status: 'error', error: detail, received: metaAdSet.error });
    return failAndRollback(`Meta API (ad set): ${detail}`);
  }

  const metaAdsetId = metaAdSet.id as string;
  created.adsetId   = metaAdsetId;
  reporter.addStep({ step: 'create_adset_response', status: 'ok', meta_id: metaAdsetId, received: metaAdSet });
  reporter.setMetaIds({ adset_id: metaAdsetId });
  logger.info({ metaAdsetId }, '[MetaPublisher] Ad set created');

  // ── 9. Create one ad per creative ─────────────────────────────────────────
  // Any failure rolls back the whole publish so the campaign never exists without
  // all of its ads.
  for (const [idx, creativeId] of createdCreativeIds) {
    const adName  = adNames.get(idx) || `${campaign.name} — Ad ${idx + 1}`;
    const adLabel = adsData.length > 1 ? `Ad ${idx + 1} ("${adName}"): ` : '';

    // Create the ad as PAUSED — Meta v17+ rejects ACTIVE when the parent ad set is PAUSED.
    // The full hierarchy is activated together after all ads are created (see step 10 below).
    const adPayload = { name: adName, adset_id: metaAdsetId, creative: { creative_id: creativeId }, status: 'PAUSED' };
    reporter.addStep({ step: `create_ad_ad${idx}`, status: 'ok', notes: `Sending ad[${idx}] "${adName}" to Meta...`, sent: adPayload });

    const metaAd = await metaPost(`/${adAccountId}/ads`, token, adPayload);

    if (metaAd.error) {
      const adErrDetail = metaAd.error.error_user_msg || metaAd.error.message;
      logger.warn({ ad: adName, metaError: metaAd.error }, '[MetaPublisher] Ad creation failed');
      reporter.addStep({ step: `create_ad_ad${idx}_response`, status: 'error', error: adErrDetail, received: metaAd.error, notes: `ad[${idx}] "${adName}"` });
      return failAndRollback(`${adLabel}Meta API (ad): ${adErrDetail}`);
    }

    const metaAdId = metaAd.id as string;
    reporter.addStep({ step: `create_ad_ad${idx}_response`, status: 'ok', meta_id: metaAdId, received: metaAd, notes: `ad[${idx}] "${adName}"` });
    reporter.pushAdId(metaAdId);
    created.adIds.push(metaAdId);
    createdAdIds.set(idx, metaAdId);
    if (idx === 0) firstAdId = metaAdId;
    logger.info({ adName, metaAdId }, '[MetaPublisher] Ad created');
  }

  const metaCreativeId = firstCreativeId;
  const metaAdId       = firstAdId;
  logger.info({ total: createdAdIds.size }, '[MetaPublisher] All ads created — campaign stays PAUSED on Meta');

  // ── 10. Ready the ad set + ads, keep the CAMPAIGN paused ─────────────────
  // Publishing never starts delivery. The campaign is Meta's master switch: while it is
  // PAUSED nothing in it can deliver or spend. The ad set and ads underneath are set
  // ACTIVE so Meta can review the ads now and the campaign goes live with a single
  // switch (Resume / the on-off toggle) when the client decides to start spending.
  let readyIssue = '';

  reporter.addStep({ step: 'ready_adset', status: 'ok', notes: `Setting ad set ${metaAdsetId} ACTIVE (campaign stays PAUSED)`, sent: { status: 'ACTIVE' } });
  const adSetReady = await metaPost(`/${metaAdsetId}`, token, { status: 'ACTIVE' });
  if ((adSetReady as any).error) {
    const err = (adSetReady as any).error;
    reporter.addStep({ step: 'ready_adset_response', status: 'error', error: err.error_user_msg || err.message, received: err });
    if (err.code === 190) {
      // Nothing is saved to our DB on this path, so remove the Meta objects too —
      // otherwise they'd sit in Ads Manager unlinked from this campaign.
      return failAndRollback('Access token expired. Please reconnect your Facebook account and try again.');
    }
    readyIssue = `ad set could not be readied: ${err.error_user_msg || err.message}`;
    logger.warn({ metaError: err }, '[MetaPublisher] Ad set could not be set ACTIVE');
  } else {
    reporter.addStep({ step: 'ready_adset_response', status: 'ok', received: adSetReady });
  }

  for (const adId of createdAdIds.values()) {
    reporter.addStep({ step: `ready_ad_${adId}`, status: 'ok', notes: `Setting ad ${adId} ACTIVE (campaign stays PAUSED)`, sent: { status: 'ACTIVE' } });
    const adReady = await metaPost(`/${adId}`, token, { status: 'ACTIVE' });
    if ((adReady as any).error) {
      const adErr = (adReady as any).error?.error_user_msg || (adReady as any).error?.message;
      reporter.addStep({ step: `ready_ad_${adId}_response`, status: 'error', error: adErr, received: (adReady as any).error });
      logger.warn({ adId, metaError: (adReady as any).error }, '[MetaPublisher] Ad could not be set ACTIVE');
      if (!readyIssue) readyIssue = `ad ${adId} could not be readied: ${adErr}`;
    } else {
      reporter.addStep({ step: `ready_ad_${adId}_response`, status: 'ok', received: adReady });
    }
  }

  // ── 11. Save Meta IDs to DB ───────────────────────────────────────────────
  // Always PAUSED — the campaign is not delivering until the client turns it on.
  const finalStatus = 'PAUSED';
  if (readyIssue) {
    // Not a failure: the campaign is paused either way. Turning it on retries readying.
    const msg = `Campaign published PAUSED, but ${readyIssue}. Turning the campaign on will retry.`;
    await saveMetaError(campaignId, msg);
    warnings.push(msg);
  }

  // Write meta IDs back into every ads_data element (single-ad campaigns too) so each
  // ad can later be edited in place on Meta by the campaign updater.
  let updatedAdsData: any[] | undefined;
  if (Array.isArray(campaign.ads_data) && campaign.ads_data.length > 0 && createdAdIds.size > 0) {
    updatedAdsData = (campaign.ads_data as any[]).map((ad: any, i: number) => ({
      ...ad,
      _meta_ad_id:       createdAdIds.get(i)       || null,
      _meta_creative_id: createdCreativeIds.get(i) || null,
    }));
  }

  const dbUpdate: Record<string, any> = {
    meta_campaign_id:  metaCampaignId,
    meta_adset_id:     metaAdsetId,
    meta_creative_id:  metaCreativeId,
    meta_ad_id:        metaAdId,
    status:            finalStatus,
    published_at:      new Date().toISOString(),
    meta_error:        readyIssue ? warnings[warnings.length - 1] || null : null,
    budget_currency:   adAccountCurrency, // the currency Meta actually charges in
    updated_at:        new Date().toISOString(),
    ...(updatedAdsData ? { ads_data: updatedAdsData } : {}),
  };

  reporter.addStep({
    step:   'save_to_db',
    status: 'ok',
    notes:  `Campaign status set to ${finalStatus}`,
    sent:   dbUpdate,
  });

  await supabaseAdmin
    .from('campaigns')
    .update(dbUpdate)
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId);

  reporter.setMetaIds({ first_creative_id: metaCreativeId, first_ad_id: metaAdId });

  const outcome = readyIssue ? 'PARTIAL' : 'SUCCESS';
  const publishReport = reporter.finalize(outcome, readyIssue || undefined);

  return {
    success:          true,
    meta_campaign_id: metaCampaignId,
    meta_adset_id:    metaAdsetId,
    meta_creative_id: metaCreativeId,
    meta_ad_id:       metaAdId,
    warnings:         warnings.length > 0 ? warnings : undefined,
    publish_report:   publishReport,
  };
}

// ── Toggle pause/resume on Meta ───────────────────────────────────────────────

export async function toggleMetaCampaignStatus(
  campaignId: string,
  workspaceId: string,
  pause: boolean,
): Promise<{ success: boolean; error?: string }> {
  const { data: campaign } = await supabaseAdmin
    .from('campaigns')
    .select('meta_campaign_id, meta_adset_id, meta_ad_id, ads_data, selected_meta_account_id')
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .single();

  if (!campaign?.meta_campaign_id) {
    return { success: false, error: 'Campaign not published to Meta yet.' };
  }

  const resolved = await resolveCampaignMetaAccount(campaign.selected_meta_account_id, workspaceId);
  const token = resolved?.token;
  if (!token) return { success: false, error: 'Access token not found. Please reconnect your Facebook account.' };

  // Pausing: the campaign is the master switch — pausing it stops all delivery.
  if (pause) {
    const r = await metaPost(`/${campaign.meta_campaign_id}`, token, { status: 'PAUSED' });
    if (r.error) return { success: false, error: r.error.error_user_msg || r.error.message };
    return { success: true };
  }

  // Turning on: make sure the ad set and ads are on first (campaigns are published
  // paused, and older ones may have ads left paused), then switch the campaign on last.
  const adIds = new Set<string>();
  for (const a of (Array.isArray(campaign.ads_data) ? campaign.ads_data : []) as any[]) {
    if (a?._meta_ad_id) adIds.add(String(a._meta_ad_id));
  }
  if (campaign.meta_ad_id) adIds.add(String(campaign.meta_ad_id));

  const children = [
    ...(campaign.meta_adset_id ? [{ id: String(campaign.meta_adset_id), label: 'ad set' }] : []),
    ...[...adIds].map(id => ({ id, label: `ad ${id}` })),
  ];
  for (const child of children) {
    const r = await metaPost(`/${child.id}`, token, { status: 'ACTIVE' });
    // An ad deleted directly in Ads Manager no longer exists — skip it rather than
    // blocking the whole campaign from ever being turned on.
    const gone = r.error?.code === 100 && /does not exist|nonexist|deleted/i.test(r.error?.message || '');
    if (r.error && gone && child.label !== 'ad set') continue;
    if (r.error) {
      return { success: false, error: `Could not turn on the ${child.label} on Meta: ${r.error.error_user_msg || r.error.message}` };
    }
  }

  const result = await metaPost(`/${campaign.meta_campaign_id}`, token, { status: 'ACTIVE' });
  if (result.error) return { success: false, error: result.error.error_user_msg || result.error.message };
  return { success: true };
}

// ── Delete from Meta ──────────────────────────────────────────────────────────

export async function deleteMetaCampaign(
  campaignId: string,
  workspaceId: string,
): Promise<{ success: boolean; error?: string }> {
  const { data: campaign } = await supabaseAdmin
    .from('campaigns')
    .select('meta_campaign_id, selected_meta_account_id')
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .single();

  if (!campaign?.meta_campaign_id) return { success: true }; // not published, nothing to delete

  const resolved = await resolveCampaignMetaAccount(campaign.selected_meta_account_id, workspaceId);
  const token = resolved?.token;
  if (!token) return { success: true }; // can't delete but not critical

  await metaPost(`/${campaign.meta_campaign_id}`, token, { status: 'DELETED' }).catch(() => {});
  return { success: true };
}

// ── Sync campaigns from Meta ──────────────────────────────────────────────────

export async function syncCampaignsFromMeta(
  workspaceId: string,
  adAccountId: string,
  token: string,
): Promise<{ synced: number; error?: string }> {
  // Resolve org_id for this workspace once — required for campaign inserts
  const { data: ws } = await supabaseAdmin
    .from('workspaces')
    .select('org_id')
    .eq('id', workspaceId)
    .single();
  const orgId = ws?.org_id || null;

  const fields  = 'id,name,status,objective,created_time,start_time,stop_time,daily_budget,lifetime_budget,configured_status';
  const baseUrl = `/act_${adAccountId.replace('act_', '')}/campaigns?fields=${fields}&limit=100`;

  const statusMap: Record<string, string> = {
    ACTIVE:   'ACTIVE',
    PAUSED:   'PAUSED',
    DELETED:  'CANCELLED',
    ARCHIVED: 'COMPLETED',
  };

  let nextUrl: string | null = baseUrl;
  let synced = 0;

  while (nextUrl) {
    const result = await metaGet(nextUrl, token);
    if ((result as any).error) return { synced, error: (result as any).error.message };

    const campaigns: any[] = (result as any).data || [];

    for (const mc of campaigns) {
      const { data: existing } = await supabaseAdmin
        .from('campaigns')
        .select('id')
        .eq('meta_campaign_id', mc.id)
        .eq('workspace_id', workspaceId)
        .maybeSingle();

      if (!existing) {
        const { error: insertErr } = await supabaseAdmin.from('campaigns').insert({
          workspace_id:     workspaceId,
          org_id:           orgId,
          name:             mc.name,
          status:           statusMap[mc.status] || 'ACTIVE',
          campaign_type:    'PAID_ADS',
          objective:        mc.objective?.replace('OUTCOME_', '') || 'TRAFFIC',
          platforms:        ['Meta'],
          budget_daily:     mc.daily_budget    ? parseInt(mc.daily_budget)    / 100 : null,
          budget_total:     mc.lifetime_budget ? parseInt(mc.lifetime_budget) / 100 : null,
          start_at:         mc.start_time      || null,
          end_at:           mc.stop_time       || null,
          meta_campaign_id: mc.id,
          published_at:     mc.created_time,
          created_at:       mc.created_time,
        });
        if (insertErr) {
          logger.warn({ metaCampaignId: mc.id, err: insertErr.message }, '[MetaSync] Insert failed for synced campaign');
          continue;
        }
      } else {
        await supabaseAdmin.from('campaigns').update({
          status:     statusMap[mc.status] || 'ACTIVE',
          updated_at: new Date().toISOString(),
        }).eq('id', existing.id);
      }
      synced++;
    }

    // Follow Meta paging cursor — paging.cursors.after is the next page token
    const after = (result as any).paging?.cursors?.after;
    nextUrl = after ? `${baseUrl}&after=${after}` : null;
  }

  return { synced };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function saveMetaError(campaignId: string, error: string) {
  await supabaseAdmin
    .from('campaigns')
    .update({ meta_error: error, updated_at: new Date().toISOString() })
    .eq('id', campaignId);
}
