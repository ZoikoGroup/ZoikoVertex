/**
 * metaCampaignSpec.ts
 *
 * Pure builders that turn a ZoikoVertex campaign row into Meta Marketing API
 * payloads. Shared by the publisher (create) and the updater (edit of a
 * published campaign) so both always produce the exact same Meta objects for
 * the same campaign data — this is what keeps ZoikoVertex and Meta in sync.
 *
 * No I/O here: everything is deterministic and unit-testable.
 */

// ── Placement ID → Meta position mapping ─────────────────────────────────────

interface PlacementSpec {
  publisher_platforms: string[];
  facebook_positions?:        string[];
  instagram_positions?:       string[];
  messenger_positions?:       string[];
  audience_network_positions?: string[];
  device_platforms?:          string[];
}

// Meta API position values — verified against Meta Marketing API v18.0 docs
const PLACEMENT_META_MAP: Record<string, {platform: string; position: string}> = {
  facebook_news_feed:        { platform: 'facebook',         position: 'feed' },
  instagram_feed:            { platform: 'instagram',        position: 'stream' },
  facebook_marketplace:      { platform: 'facebook',         position: 'marketplace' },
  // facebook_video_feeds deprecated in Meta API v17+ — omitted to prevent ad set creation failure
  facebook_right_column:     { platform: 'facebook',         position: 'right_hand_column' },
  instagram_explore:         { platform: 'instagram',        position: 'explore' },
  messenger_inbox:           { platform: 'messenger',        position: 'messenger_home' },
  instagram_stories:         { platform: 'instagram',        position: 'story' },
  facebook_stories:          { platform: 'facebook',         position: 'story' },
  messenger_stories:         { platform: 'messenger',        position: 'story' },
  facebook_instream_videos:  { platform: 'facebook',         position: 'instream_video' },
  facebook_search:           { platform: 'facebook',         position: 'search' },
  audience_network_native:   { platform: 'audience_network', position: 'classic' },
  audience_network_rewarded: { platform: 'audience_network', position: 'rewarded_video' },
  audience_network_instream: { platform: 'audience_network', position: 'instream_video' },
  facebook_reels:            { platform: 'facebook',         position: 'facebook_reels' }, // NOT 'reels'
  instagram_reels:           { platform: 'instagram',        position: 'reels' },
};

export function buildPlacementSpec(placements: string[], deviceType: string): PlacementSpec | null {
  if (!placements || placements.length === 0) return null;

  const platformSet  = new Set<string>();
  const fbPositions  = new Set<string>();
  const igPositions  = new Set<string>();
  const msPositions  = new Set<string>();
  const anPositions  = new Set<string>();

  for (const id of placements) {
    const m = PLACEMENT_META_MAP[id];
    if (!m) continue;
    platformSet.add(m.platform);
    if (m.platform === 'facebook')         fbPositions.add(m.position);
    if (m.platform === 'instagram')        igPositions.add(m.position);
    if (m.platform === 'messenger')        msPositions.add(m.position);
    if (m.platform === 'audience_network') anPositions.add(m.position);
  }

  if (platformSet.size === 0) return null;

  const spec: PlacementSpec = {
    publisher_platforms: [...platformSet],
  };
  if (fbPositions.size)  spec.facebook_positions         = [...fbPositions];
  if (igPositions.size)  spec.instagram_positions        = [...igPositions];
  if (msPositions.size)  spec.messenger_positions        = [...msPositions];
  if (anPositions.size)  spec.audience_network_positions = [...anPositions];

  // Device filter
  if (deviceType === 'mobile')  spec.device_platforms = ['mobile'];
  if (deviceType === 'desktop') spec.device_platforms = ['desktop'];

  return spec;
}

// ── Budget ────────────────────────────────────────────────────────────────────
// For zero-subunit currencies Meta expects the raw integer, NOT × 100.
// All others (USD, EUR, GBP, INR, AUD, etc.) use minor units (cents).
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF','CLP','DJF','GNF','GWP','ISK','JPY','KMF','KRW','MGA','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF',
]);

export function toBudgetMinorUnit(amount: number, currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase())
    ? Math.round(amount)
    : Math.round(amount * 100);
}

/** Inverse of toBudgetMinorUnit — Meta returns budgets as minor-unit strings. */
export function fromBudgetMinorUnit(minor: string | number, currency: string): number {
  const n = Number(minor);
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? n : n / 100;
}

// ── Geo location spec builder ─────────────────────────────────────────────────
// Meta requires different keys per location type:
//   country → geo_locations.countries: ["US"]
//   city    → geo_locations.cities:    [{key: "2277082"}]
//   region  → geo_locations.regions:   [{key: "..."}]

export function buildGeoSpec(
  locations: Array<{key: string; type?: string; display_name?: string}>,
  spec: Record<string, any>
) {
  const countries: string[] = [];
  const cities:    {key: string}[] = [];
  const regions:   {key: string}[] = [];

  for (const loc of locations) {
    const type = loc.type || 'country';
    if (type === 'country') {
      countries.push(loc.key.toUpperCase().slice(0, 2));
    } else if (type === 'city') {
      cities.push({ key: loc.key });
    } else if (type === 'region') {
      regions.push({ key: loc.key });
    } else {
      // Unknown type — try as country code if 2 chars, else city
      if (loc.key.length <= 2) countries.push(loc.key.toUpperCase());
      else cities.push({ key: loc.key });
    }
  }

  if (countries.length) spec.countries = countries;
  if (cities.length)    spec.cities    = cities;
  if (regions.length)   spec.regions   = regions;
}

export interface SpecWarning { step: string; message: string }

// ── Ad set targeting ──────────────────────────────────────────────────────────

export function buildAdSetTargeting(campaign: Record<string, any>): { targeting: Record<string, any>; warnings: SpecWarning[] } {
  const warnings: SpecWarning[] = [];
  const targeting     = (campaign.targeting || {}) as Record<string, any>;
  const boostSettings = (campaign.boost_settings || {}) as Record<string, any>;

  const genderRaw = targeting.gender || 'ALL';
  const genders   = genderRaw === 'MALE' ? [1] : genderRaw === 'FEMALE' ? [2] : [1, 2];

  // Parse geo_locations — supports both old string[] and new object[] formats
  const rawGeo    = targeting.geography || ['US'];
  let geoLocSpec: Record<string, any> = {};

  if (typeof rawGeo === 'string') {
    // Legacy: try to parse as JSON, fall back to comma-split country codes
    try {
      const parsed = JSON.parse(rawGeo);
      if (rawGeo.length) buildGeoSpec(parsed, geoLocSpec);
    } catch {
      geoLocSpec = { countries: rawGeo.split(',').map((g: string) => g.trim().slice(0, 2).toUpperCase()).filter(Boolean) };
    }
  } else if (Array.isArray(rawGeo)) {
    if (rawGeo.length > 0 && typeof rawGeo[0] === 'object' && rawGeo[0].key) {
      // New format: [{key, display_name, type}]
      buildGeoSpec(rawGeo, geoLocSpec);
    } else {
      // Old format: ['US', 'IN']
      geoLocSpec = { countries: (rawGeo as string[]).map((g: string) => g.toUpperCase().slice(0, 2)) };
    }
  }

  if (!Object.keys(geoLocSpec).length) geoLocSpec = { countries: ['US'] };

  // Build excluded_geo_locations if user set exclude locations
  let excludedGeoSpec: Record<string, any> | null = null;
  const rawExclude = targeting.excluded_geography;
  if (rawExclude && Array.isArray(rawExclude) && rawExclude.length > 0) {
    excludedGeoSpec = {};
    buildGeoSpec(rawExclude as Array<{key:string; type?:string}>, excludedGeoSpec);
    if (!Object.keys(excludedGeoSpec).length) excludedGeoSpec = null;
  }

  const adSetTargeting: Record<string, any> = {
    age_min:       parseInt(String(targeting.age_min || 18)),
    age_max:       parseInt(String(targeting.age_max || 65)),
    genders,
    geo_locations: geoLocSpec,
    ...(excludedGeoSpec ? { excluded_geo_locations: excludedGeoSpec } : {}),
    // Required by Meta API — 0 = use our custom targeting, 1 = let Meta find the audience
    targeting_automation: { advantage_audience: 0 },
  };

  // Interests — Meta requires [{id, name}] where id is a numeric Meta interest ID.
  // Plain text strings (e.g. "Fashion") are not valid and are dropped with a user warning.
  if (targeting.interests && Array.isArray(targeting.interests) && targeting.interests.length > 0) {
    const validInterests = targeting.interests.filter((i: any) => typeof i === 'object' && i.id);
    const textInterests  = targeting.interests.filter((i: any) => typeof i !== 'object' || !i.id);
    if (textInterests.length > 0) {
      warnings.push({
        step: 'targeting_interests',
        message: `${textInterests.length} interest(s) provided as plain text were ignored — Meta requires interest objects with numeric IDs. No interest targeting was applied. Use the Advanced campaign builder to add Meta audience IDs.`,
      });
    }
    if (validInterests.length > 0) adSetTargeting.flexible_spec = [{ interests: validInterests }];
  }

  // Manual placements
  const placementsRaw = boostSettings.placements;
  if (placementsRaw && placementsRaw !== 'automatic' && Array.isArray(placementsRaw)) {
    const placementSpec = buildPlacementSpec(placementsRaw, campaign.device_type || 'all');
    if (placementSpec) {
      adSetTargeting.publisher_platforms         = placementSpec.publisher_platforms;
      if (placementSpec.facebook_positions)         adSetTargeting.facebook_positions         = placementSpec.facebook_positions;
      if (placementSpec.instagram_positions)        adSetTargeting.instagram_positions        = placementSpec.instagram_positions;
      if (placementSpec.messenger_positions)        adSetTargeting.messenger_positions        = placementSpec.messenger_positions;
      if (placementSpec.audience_network_positions) adSetTargeting.audience_network_positions = placementSpec.audience_network_positions;
      if (placementSpec.device_platforms)           adSetTargeting.device_platforms           = placementSpec.device_platforms;
    }
  } else if (campaign.device_type && campaign.device_type !== 'all') {
    // Automatic placements with device filter — Meta requires publisher_platforms when device_platforms is set
    adSetTargeting.publisher_platforms = ['facebook', 'instagram', 'messenger', 'audience_network'];
    adSetTargeting.device_platforms    = [campaign.device_type];
  }

  return { targeting: adSetTargeting, warnings };
}

// ── Ads ───────────────────────────────────────────────────────────────────────

/** The campaign's ads: ads_data when present, else the legacy single creative. */
export function resolveAdsData(campaign: Record<string, any>): Array<Record<string, any>> {
  return Array.isArray(campaign.ads_data) && campaign.ads_data.length > 0
    ? campaign.ads_data
    : [campaign.creative || {}];
}

/** Default ad name used on Meta when the ad has none. */
export function adDisplayName(campaign: Record<string, any>, adData: Record<string, any>, idx: number): string {
  return adData.name || `${campaign.name} — Ad ${idx + 1}`;
}

export interface CreativeContext {
  campaign:      Record<string, any>;
  pageId:        string;
  accountHandle: string;
}

export type CreativeBuildResult =
  | { ok: true;  payload: Record<string, any>; adName: string; warnings: SpecWarning[] }
  | { ok: false; error: string };

/** http(s) URL whose host has a real top-level domain (e.g. example.com, not "zoikovetr"). */
export function isFullWebsiteUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && /\.[a-z]{2,}$/i.test(u.hostname);
  } catch {
    return false;
  }
}

// CTAs that require special Meta account approval (employment, local business, etc.)
// Using them on a general account causes OAuthException 200/1487194
const RESTRICTED_CTAS = new Set(['APPLY_NOW', 'GET_DIRECTIONS', 'CALL_NOW', 'OPEN_LINK']);

/** Builds the /adcreatives payload for one ad. Pure validation — no Meta calls. */
export function buildCreativePayload(ctx: CreativeContext, adData: Record<string, any>, idx: number): CreativeBuildResult {
  const { campaign, pageId } = ctx;
  const warnings: SpecWarning[] = [];
  const creative       = (campaign.creative || {}) as Record<string, any>;
  const boostSettings  = (campaign.boost_settings || {}) as Record<string, any>;
  const normalizedObjective = (campaign.objective || '').toUpperCase().replace(/ /g, '_');
  const convLocation   = boostSettings.conv_location || 'website';
  const isMessage      = convLocation === 'message';
  const msgDest        = boostSettings.msg_dest || 'messenger';

  const landingUrl  = adData.landing_page_url || creative.landing_page_url || null;
  const validUrl    = landingUrl?.startsWith('http') ? landingUrl : null;
  // Meta rejects a destination without a real domain ("doesn't direct to a website");
  // catch it here so nothing is created on Meta for an ad that can't publish.
  if (validUrl && !isFullWebsiteUrl(validUrl)) {
    return { ok: false, error: `The website URL "${validUrl}" isn't a full website address — use something like https://zoikovertex.com.` };
  }
  const ctaTypeRaw  = adData.cta_text  || creative.cta_text  || 'LEARN_MORE';
  const ctaTypeNorm = ctaTypeRaw.toUpperCase().replace(/ /g, '_').replace(/'/g, '');
  const ctaType = RESTRICTED_CTAS.has(ctaTypeNorm) ? 'LEARN_MORE' : ctaTypeNorm;
  if (RESTRICTED_CTAS.has(ctaTypeNorm)) {
    warnings.push({
      step: `cta_substitution_ad${idx}`,
      message: `CTA "${ctaTypeNorm}" requires special Meta account approval — substituted with "LEARN_MORE". To use ${ctaTypeNorm}, request CTA approval in Meta Business Manager.`,
    });
  }
  const imageUrl    = adData.ad_image_url || creative.ad_image_url || null;
  const adName      = adDisplayName(campaign, adData, idx);

  // Meta hard limits: primary text ≤ 500 chars, headline ≤ 255 chars.
  // Truncate with a warning rather than failing the whole publish.
  const rawMessage  = adData.copy_text || creative.copy_text || '';
  const rawHeadline = adData.headline  || creative.headline  || campaign.name;
  const message  = rawMessage.length  > 500 ? rawMessage.slice(0, 500)   : rawMessage;
  const headline = rawHeadline.length > 255 ? rawHeadline.slice(0, 255)  : rawHeadline;
  if (rawMessage.length  > 500) warnings.push({ step: `text_truncation_ad${idx}`, message: `Ad[${idx}] primary text truncated to 500 chars (was ${rawMessage.length})` });
  if (rawHeadline.length > 255) warnings.push({ step: `text_truncation_ad${idx}`, message: `Ad[${idx}] headline truncated to 255 chars (was ${rawHeadline.length})` });

  const metaAdType  = adData.meta_ad_type || creative.meta_ad_type || 'image_ad';
  const leadFormId  = adData.lead_form_id || creative.lead_form_id || '';
  const videoUrl    = adData.ad_video_url  || creative.ad_video_url  || '';

  let storySpec: Record<string, any>;

  if (metaAdType === 'carousel_ad') {
    // Carousel ad — uses child_attachments with multiple image cards
    const cards = adData.carousel_cards || [];
    if (cards.length < 2) return { ok: false, error: 'Carousel ads require at least 2 image cards.' };
    const badCard = cards.findIndex((c: any) => c.link && !isFullWebsiteUrl(c.link));
    if (badCard >= 0) {
      return { ok: false, error: `Carousel card ${badCard + 1} link "${cards[badCard].link}" isn't a full website address — use something like https://zoikovertex.com.` };
    }
    const childAttachments = cards.map((c: any) => ({
      ...(c.link || validUrl ? { link: c.link || validUrl } : {}),
      ...(c.headline ? { name: c.headline } : {}),
      ...(c.description ? { description: c.description } : {}),
      picture: c.image_url,
    }));
    storySpec = {
      object_story_spec: {
        page_id: pageId,
        link_data: {
          link: validUrl || `https://www.facebook.com/${pageId}`,
          ...(message ? { message } : {}),
          name: headline,
          child_attachments: childAttachments,
          call_to_action: {
            type: ctaType || 'LEARN_MORE',
            value: { link: validUrl || `https://www.facebook.com/${pageId}` },
          },
        },
      },
    };
  } else if (metaAdType === 'lead_ad') {
    // Lead generation ad — requires a valid numeric Meta Lead Gen Form ID
    if (!leadFormId) {
      return { ok: false, error: 'Lead Form ID is required for Lead Ads. Go to Meta Ads Manager → Advertise → Lead Ads Forms, create a form, and paste the numeric Form ID here.' };
    }
    if (!/^\d+$/.test(String(leadFormId).trim())) {
      return { ok: false, error: `Lead Form ID "${leadFormId}" is not valid — Meta Lead Form IDs are numeric only (e.g. "1234567890"). Go to Meta Ads Manager → Advertise → Lead Ads Forms and copy the numeric ID.` };
    }
    storySpec = {
      object_story_spec: {
        page_id:   pageId,
        link_data: {
          link:    `https://www.facebook.com/${pageId}`, // required by Meta even for lead ads
          ...(message  ? { message }  : {}),
          name:    headline,
          ...(imageUrl  ? { picture: imageUrl } : {}),
          call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: leadFormId } },
        },
      },
    };
  } else if (metaAdType === 'video_ad' && videoUrl) {
    // Video ad — supports both numeric Meta Video IDs and direct file URLs.
    const isUrl = /^https?:\/\//i.test(videoUrl);
    if (!isUrl && !/^\d+$/.test(String(videoUrl).trim())) {
      return { ok: false, error: `Video ID "${videoUrl}" is not a valid Meta Video ID — expected a numeric string (e.g. "1234567890"). Find it in Meta Ads Manager → Creative Hub → Videos.` };
    }
    storySpec = {
      object_story_spec: {
        page_id:    pageId,
        video_data: {
          // Direct file URL → file_url so Meta fetches the video; numeric → existing Meta video.
          ...(isUrl ? { file_url: videoUrl } : { video_id: videoUrl }),
          title:     headline,
          ...(message     ? { message }             : {}),
          ...(imageUrl    ? { image_url: imageUrl }  : {}),
          call_to_action: {
            type:  ctaType || 'LEARN_MORE',
            value: { link: validUrl || `https://www.facebook.com/${pageId}` },
          },
        },
      },
    };
  } else if (isMessage) {
    // Message / Messenger ad
    // Instagram DM: ig.me/m/ requires Instagram username (account_handle), NOT Facebook Page ID.
    // Messenger:    m.me/{pageId} uses the Facebook Page ID (numeric).
    const igHandle = (ctx.accountHandle || '').replace(/^@/, '').trim();
    const messengerLink = msgDest === 'instagram_dm'
      ? (igHandle ? `https://ig.me/m/${igHandle}` : `https://www.instagram.com/${igHandle || pageId}`)
      : `https://m.me/${pageId}`;

    // CTA type: INSTAGRAM_MESSAGE for IG DM, MESSAGE_PAGE for Messenger
    const msgCtaType = msgDest === 'instagram_dm' ? 'INSTAGRAM_MESSAGE' : 'MESSAGE_PAGE';
    const msgAppDest = msgDest === 'instagram_dm' ? 'INSTAGRAM_DIRECT' : 'MESSENGER';

    storySpec = {
      object_story_spec: {
        page_id:   pageId,
        link_data: {
          ...(message ? { message } : {}),
          link:    messengerLink,
          name:    headline,
          call_to_action: { type: msgCtaType, value: { app_destination: msgAppDest } },
          ...(imageUrl ? { picture: imageUrl } : {}),
          ...(campaign.welcome_message ? { page_welcome_message: JSON.stringify({ type: 'VISUAL_EDITOR', version: 2, greeting: [{ content: { type: 'text', text: campaign.welcome_message }, tag: 'DEFAULT' }], call_to_actions: [] }) } : {}),
        },
      },
    };
  } else if (imageUrl) {
    // Image / link ad — requires a landing URL for all objectives except Awareness/Engagement
    const needsLandingUrl = normalizedObjective !== 'AWARENESS' && normalizedObjective !== 'ENGAGEMENT';
    if (!validUrl && needsLandingUrl) {
      return { ok: false, error: 'Landing page URL is required for image ads (except Awareness and Engagement objectives). Please add a valid HTTPS URL to your campaign creative before publishing.' };
    }
    const adLink = validUrl || `https://www.facebook.com/${pageId}`;
    storySpec = {
      object_story_spec: {
        page_id:   pageId,
        link_data: {
          ...(message ? { message } : {}),
          link:           adLink,
          call_to_action: { type: ctaType, value: { link: adLink } },
          name:    headline,
          picture: imageUrl,
        },
      },
    };
  } else {
    // Text-only fallback — requires a landing URL for objectives that need a destination
    const needsUrl = normalizedObjective !== 'AWARENESS' && normalizedObjective !== 'ENGAGEMENT';
    if (!validUrl && needsUrl) {
      return { ok: false, error: 'A landing page URL is required for this campaign objective. Please add an ad image or a destination URL to your creative before publishing.' };
    }
    storySpec = {
      object_story_spec: {
        page_id:   pageId,
        link_data: {
          message: message || campaign.name,
          name:    headline,
          ...(validUrl ? { link: validUrl, call_to_action: { type: 'LEARN_MORE', value: { link: validUrl } } } : {}),
        },
      },
    };
  }

  // EU compliance labels on creative
  const euLabels: Record<string, any>[] = [];
  if (campaign.eu_targeting && campaign.eu_beneficiary) euLabels.push({ name: `EU-Beneficiary: ${campaign.eu_beneficiary}` });
  if (campaign.eu_targeting && campaign.eu_payer)       euLabels.push({ name: `EU-Payer: ${campaign.eu_payer}` });

  const payload: Record<string, any> = { name: `${adName} — Creative`, ...storySpec };
  if (euLabels.length) payload.adlabels = euLabels;

  return { ok: true, payload, adName, warnings };
}

/**
 * The part of a creative payload that defines what the ad shows. Two payloads
 * with the same content key render the same ad — the creative name is excluded
 * because renaming an ad does not require a new creative.
 */
export function creativeContentKey(payload: Record<string, any>): string {
  const content = { ...payload };
  delete content.name;
  return stableStringify(content);
}

/** JSON.stringify with sorted object keys, so key order never causes a false diff. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object).sort().map(k => `${JSON.stringify(k)}:${stableStringify((value as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
