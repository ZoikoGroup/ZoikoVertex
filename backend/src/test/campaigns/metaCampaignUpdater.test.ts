import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Supabase mock — a tiny in-memory DB for campaigns / connected_accounts ──

const { db } = vi.hoisted(() => ({
  db: {
    campaign: null as any,
    account:  null as any,
    updates:  [] as any[],
    events:   [] as any[],
  },
}));

vi.mock('../../shared/supabase', () => {
  const make = (table: string) => {
    let pendingUpdate: any = null;
    const row = () => (table === 'campaigns' ? db.campaign : table === 'connected_accounts' ? db.account : null);
    const applyUpdate = () => {
      if (pendingUpdate && table === 'campaigns') {
        db.updates.push(pendingUpdate);
        db.campaign = { ...db.campaign, ...pendingUpdate };
        pendingUpdate = null;
      }
    };
    const qb: any = {
      select: () => qb, eq: () => qb, in: () => qb, not: () => qb, limit: () => qb,
      update: (p: any) => { pendingUpdate = p; return qb; },
      insert: async (p: any) => { if (table === 'campaign_events') db.events.push(p); return { error: null }; },
      single: async () => { applyUpdate(); return { data: row(), error: null }; },
      maybeSingle: async () => ({ data: row(), error: null }),
      then: (res: any, rej: any) => { applyUpdate(); return Promise.resolve({ data: row() ? [row()] : [], error: null }).then(res, rej); },
    };
    return qb;
  };
  return { supabaseAdmin: { from: (t: string) => make(t) } };
});

vi.mock('../../shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { updatePublishedCampaignOnMeta, refreshCampaignFromMeta } from '../../domains/campaigns/metaCampaignUpdater';

// ─── Stateful fake Meta Graph API ─────────────────────────────────────────────

const AD_ACCOUNT = 'act_111';
const PAGE_ID    = '999';

interface Call { method: string; path: string; body: any }
let calls: Call[] = [];
let meta: { campaign: any; adset: any; ads: Record<string, any>; creatives: Record<string, any> };
let seq = 0;
let override: (c: Call) => any = () => undefined;

function handle(c: Call): any {
  const id = c.path.slice(1);
  if (c.method === 'GET') {
    if (c.path === `/${AD_ACCOUNT}`) return { currency: 'USD' };
    if (id === meta.campaign.id) return { ...meta.campaign };
    if (id === meta.adset.id)    return { ...meta.adset };
    if (meta.ads[id]) {
      const ad = meta.ads[id];
      return { id, name: ad.name, status: ad.status, creative: { id: ad.creative_id, object_story_spec: { page_id: PAGE_ID } } };
    }
    return { error: { code: 100, error_subcode: 33, message: 'Object does not exist' } };
  }
  if (c.method === 'DELETE') {
    if (meta.ads[id]) { delete meta.ads[id]; return { success: true }; }
    if (meta.creatives[id]) { delete meta.creatives[id]; return { success: true }; }
    return { error: { message: 'not found' } };
  }
  // POST
  if (c.path === `/${AD_ACCOUNT}/adcreatives`) { const cid = `creative_new_${++seq}`; meta.creatives[cid] = c.body; return { id: cid }; }
  if (c.path === `/${AD_ACCOUNT}/ads`) { const aid = `ad_new_${++seq}`; meta.ads[aid] = { name: c.body.name, status: c.body.status, creative_id: c.body.creative.creative_id }; return { id: aid }; }
  if (id === meta.campaign.id) { Object.assign(meta.campaign, c.body); return { success: true }; }
  if (id === meta.adset.id) {
    const b = { ...c.body };
    for (const k of ['daily_budget', 'lifetime_budget']) if (b[k] !== undefined) b[k] = String(b[k]);
    Object.assign(meta.adset, b);
    return { success: true };
  }
  if (meta.ads[id]) {
    if (c.body.creative) meta.ads[id].creative_id = c.body.creative.creative_id;
    if (c.body.name)     meta.ads[id].name = c.body.name;
    if (c.body.status)   meta.ads[id].status = c.body.status;
    return { success: true };
  }
  return { error: { message: `unknown object ${id}` } };
}

const fetchMock = vi.fn(async (url: string, init?: any) => {
  const u      = new URL(url);
  const method = (init?.method || 'GET').toUpperCase();
  const path   = u.pathname.replace(/^\/v\d+\.\d+/, '');
  // Auth params are added to every call — drop them so tests assert on the payload only.
  const body   = init?.body ? JSON.parse(init.body) : {};
  delete body.access_token;
  delete body.appsecret_proof;
  const call   = { method, path, body };
  calls.push(call);
  const res = override(call) ?? handle(call);
  return { json: async () => res } as any;
});

const posts      = (path?: string) => calls.filter(c => c.method === 'POST' && (!path || c.path === path));
const metaWrites = () => calls.filter(c => c.method !== 'GET');

// ─── Fixtures: a published single-ad campaign ─────────────────────────────────

const ad1 = (o: Record<string, any> = {}) => ({
  name: 'Ad A', copy_text: 'Body', headline: 'Headline', cta_text: 'LEARN_MORE',
  landing_page_url: 'https://example.com', ad_image_url: 'https://cdn.example.com/a.png',
  meta_ad_type: 'image_ad', _meta_ad_id: 'ad_1', _meta_creative_id: 'creative_1', ...o,
});

beforeEach(() => {
  calls = []; seq = 0; override = () => undefined;
  db.updates = []; db.events = [];
  db.account = {
    id: 'acc1', access_token: 'page-token', refresh_token: 'user-token', ad_account_id: AD_ACCOUNT,
    agency_ad_account_id: null, account_name: 'Test', ad_account_name: 'AA', page_id: PAGE_ID, account_handle: 'test',
  };
  db.campaign = {
    id: 'c1', workspace_id: 'w1', name: 'Spring sale', objective: 'TRAFFIC', status: 'ACTIVE',
    budget_daily: 10, budget_total: null, budget_currency: 'USD',
    start_at: '2026-01-01T00:00:00+00:00', end_at: '2027-06-30T00:00:00+00:00',
    selected_meta_account_id: 'acc1',
    targeting: { age_min: 18, age_max: 65, gender: 'ALL', geography: [{ key: 'US', type: 'country', display_name: 'United States' }] },
    boost_settings: { optimize: 'LANDING_PAGE_VIEWS', conv_location: 'website', placements: 'automatic' },
    creative: { headline: 'Headline' }, ads_data: [ad1()],
    meta_campaign_id: 'camp_1', meta_adset_id: 'adset_1', meta_ad_id: 'ad_1', meta_creative_id: 'creative_1',
  };
  meta = {
    campaign: { id: 'camp_1', name: 'Spring sale', status: 'ACTIVE', effective_status: 'ACTIVE' },
    adset:    { id: 'adset_1', name: 'Spring sale — Ad Set', status: 'ACTIVE', daily_budget: '1000', start_time: '2026-01-01T00:00:00+0000', end_time: '2027-06-30T00:00:00+0000' },
    ads:      { ad_1: { name: 'Ad A', status: 'ACTIVE', creative_id: 'creative_1' } },
    creatives: { creative_1: {} },
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const update = (edits: Record<string, any>) => updatePublishedCampaignOnMeta('c1', 'w1', edits, 'user1');

// ─── Editable fields reach Meta and ZoikoVertex ───────────────────────────────

describe('updatePublishedCampaignOnMeta — edits reach Meta and ZoikoVertex', () => {
  it('budget: updates the ad set on Meta, saves it, and verifies the read-back', async () => {
    const r = await update({ budget_daily: 25 });

    expect(r.success).toBe(true);
    expect(posts('/adset_1')[0].body).toEqual({ daily_budget: 2500 });
    expect(meta.adset.daily_budget).toBe('2500');
    expect(db.campaign.budget_daily).toBe(25);
    expect(r.verification?.find(v => v.check === 'daily budget')).toMatchObject({ ok: true, expected: 25, actual: 25 });
    expect(r.applied.some(a => a.startsWith('Daily budget'))).toBe(true);
    expect(db.events[0].event_type).toBe('campaign.meta.updated');
  });

  it('name: renames the campaign and its ad set on Meta', async () => {
    const r = await update({ name: 'Summer sale' });

    expect(r.success).toBe(true);
    expect(meta.campaign.name).toBe('Summer sale');
    expect(meta.adset.name).toBe('Summer sale — Ad Set');
    expect(db.campaign.name).toBe('Summer sale');
    expect(posts(`/${AD_ACCOUNT}/adcreatives`)).toHaveLength(0); // the ad itself is unchanged
    expect(r.verification?.find(v => v.check === 'campaign name')?.ok).toBe(true);
  });

  it('targeting: sends the full rebuilt targeting spec to the ad set', async () => {
    const targeting = { ...db.campaign.targeting, age_min: 25, gender: 'FEMALE' };
    const r = await update({ targeting });

    expect(r.success).toBe(true);
    const sent = posts('/adset_1')[0].body.targeting;
    expect(sent).toMatchObject({ age_min: 25, age_max: 65, genders: [2], geo_locations: { countries: ['US'] } });
    expect(db.campaign.targeting.age_min).toBe(25);
  });

  it('renaming a started campaign works when the editor sends date-only schedule values', async () => {
    // Stored dates are full timestamps (Meta's own start_time after a refresh); the
    // editor shows and sends back only the dates. That must not count as a schedule edit.
    db.campaign.start_at = '2026-01-01T11:00:52+0530';
    db.campaign.end_at   = '2027-06-30T00:00:00+00:00';
    const r = await update({ name: 'Renamed', start_at: '2026-01-01', end_at: '2027-06-30', budget_daily: 10 });

    expect(r.success).toBe(true);
    expect(posts('/adset_1')[0].body).toEqual({ name: 'Renamed — Ad Set' }); // no start/end time sent
    expect(db.campaign.name).toBe('Renamed');
    expect(db.campaign.start_at).toBe('2026-01-01T11:00:52+0530');          // stored timestamps kept
    expect(db.campaign.end_at).toBe('2027-06-30T00:00:00+00:00');
  });

  it('a date-only end date that really changed is still sent to Meta', async () => {
    db.campaign.end_at = '2027-06-30T00:00:00+00:00';
    const r = await update({ end_at: '2027-07-15' });

    expect(r.success).toBe(true);
    expect(posts('/adset_1')[0].body).toEqual({ end_time: '2027-07-15T00:00:00.000Z' });
    expect(db.campaign.end_at).toBe('2027-07-15T00:00:00.000Z');
  });

  it('placements: switching to manual placements updates targeting on Meta', async () => {
    const r = await update({ boost_settings: { ...db.campaign.boost_settings, placements: ['facebook_news_feed', 'instagram_feed'] } });

    expect(r.success).toBe(true);
    expect(posts('/adset_1')[0].body.targeting).toMatchObject({ publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed'], instagram_positions: ['stream'] });
    expect(db.campaign.boost_settings.placements).toEqual(['facebook_news_feed', 'instagram_feed']);
    expect(db.campaign.boost_settings.optimize).toBe('LANDING_PAGE_VIEWS'); // locked settings untouched
  });

  it('end date: moves the ad set end time', async () => {
    const r = await update({ end_at: '2027-09-30' });

    expect(r.success).toBe(true);
    expect(posts('/adset_1')[0].body.end_time).toBe('2027-09-30T00:00:00.000Z');
    expect(r.verification?.find(v => v.check === 'end date')?.ok).toBe(true);
  });

  it('ad content: creates a new creative and swaps it onto the existing ad', async () => {
    const r = await update({ ads_data: [ad1({ headline: 'New headline', ad_image_url: 'https://cdn.example.com/b.png' })] });

    expect(r.success).toBe(true);
    const creative = posts(`/${AD_ACCOUNT}/adcreatives`)[0].body;
    expect(creative.object_story_spec.link_data).toMatchObject({ name: 'New headline', picture: 'https://cdn.example.com/b.png' });
    expect(posts('/ad_1')[0].body).toEqual({ creative: { creative_id: 'creative_new_1' } });
    expect(meta.ads.ad_1.creative_id).toBe('creative_new_1');
    expect(db.campaign.ads_data[0]).toMatchObject({ headline: 'New headline', _meta_ad_id: 'ad_1', _meta_creative_id: 'creative_new_1' });
    expect(db.campaign.meta_creative_id).toBe('creative_new_1');
    expect(r.verification?.find(v => v.check === 'ad ad_1 creative')?.ok).toBe(true);
  });

  it('ad name only: renames the ad without a new creative', async () => {
    const r = await update({ ads_data: [ad1({ name: 'Ad A v2' })] });

    expect(r.success).toBe(true);
    expect(posts(`/${AD_ACCOUNT}/adcreatives`)).toHaveLength(0);
    expect(posts('/ad_1')[0].body).toEqual({ name: 'Ad A v2' });
    expect(meta.ads.ad_1.name).toBe('Ad A v2');
  });

  it('adds a new ad to the existing ad set', async () => {
    const r = await update({ ads_data: [ad1(), ad1({ name: 'Ad B', headline: 'B', _meta_ad_id: undefined, _meta_creative_id: undefined })] });

    expect(r.success).toBe(true);
    const created = posts(`/${AD_ACCOUNT}/ads`)[0].body;
    expect(created).toMatchObject({ name: 'Ad B', adset_id: 'adset_1', status: 'ACTIVE' });
    expect(db.campaign.ads_data).toHaveLength(2);
    expect(db.campaign.ads_data[1]._meta_ad_id).toMatch(/^ad_new_/);
  });

  it('removes an ad that was taken out of the campaign', async () => {
    db.campaign.ads_data = [ad1(), ad1({ name: 'Ad B', _meta_ad_id: 'ad_2', _meta_creative_id: 'creative_2' })];
    meta.ads.ad_2 = { name: 'Ad B', status: 'ACTIVE', creative_id: 'creative_2' };

    const r = await update({ ads_data: [ad1()] });

    expect(r.success).toBe(true);
    expect(calls.filter(c => c.method === 'DELETE').map(c => c.path)).toEqual(['/ad_2']);
    expect(meta.ads.ad_2).toBeUndefined();
    expect(db.campaign.ads_data.map((a: any) => a._meta_ad_id)).toEqual(['ad_1']);
  });

  it('legacy single-ad campaign without per-ad IDs uses the campaign-level ad ID', async () => {
    db.campaign.ads_data = [{ ...ad1(), _meta_ad_id: undefined, _meta_creative_id: undefined }];
    const r = await update({ ads_data: [{ ...ad1({ headline: 'Changed' }), _meta_ad_id: undefined, _meta_creative_id: undefined }] });

    expect(r.success).toBe(true);
    expect(posts('/ad_1')[0].body.creative).toBeDefined();
    expect(db.campaign.ads_data[0]._meta_ad_id).toBe('ad_1');
  });

  it('no Meta-relevant change → nothing is sent to Meta', async () => {
    const r = await update({ ads_data: [ad1()], budget_daily: 10, name: 'Spring sale' });

    expect(r.success).toBe(true);
    expect(r.noChanges).toBe(true);
    expect(metaWrites()).toHaveLength(0);
  });
});

// ─── Locked settings and invalid edits change nothing ─────────────────────────

describe('updatePublishedCampaignOnMeta — locked / invalid edits', () => {
  it('rejects an objective change without calling Meta', async () => {
    const r = await update({ objective: 'AWARENESS' });
    expect(r.success).toBe(false);
    expect(r.locked?.[0].field).toBe('objective');
    expect(calls).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it('rejects switching from a daily to a lifetime budget', async () => {
    const r = await update({ budget_daily: null, budget_total: 500 });
    expect(r.locked?.map(l => l.field)).toContain('budget_type');
    expect(calls).toHaveLength(0);
  });

  it('rejects changing the optimisation goal', async () => {
    const r = await update({ boost_settings: { ...db.campaign.boost_settings, optimize: 'LINK_CLICKS' } });
    expect(r.locked?.[0].field).toBe('boost_settings.optimize');
  });

  it('rejects a start date change once the campaign has started', async () => {
    const r = await update({ start_at: '2027-02-01' });
    expect(r.success).toBe(false);
    expect(r.error).toContain('already started');
    expect(metaWrites()).toHaveLength(0);
  });

  it('rejects removing the end date', async () => {
    const r = await update({ end_at: null });
    expect(r.error).toContain('can\'t be removed');
    expect(metaWrites()).toHaveLength(0);
  });

  it('rejects switching an existing ad to a lead ad', async () => {
    const r = await update({ ads_data: [ad1({ meta_ad_type: 'lead_ad', lead_form_id: '123' })] });
    expect(r.error).toContain('Lead Ad');
    expect(metaWrites()).toHaveLength(0);
  });

  it('rejects an incomplete website URL without changing anything on Meta', async () => {
    const r = await update({ name: 'Summer sale', ads_data: [ad1({ landing_page_url: 'https://zoikovetr' })] });
    expect(r.success).toBe(false);
    expect(r.error).toContain('isn\'t a full website address');
    expect(metaWrites()).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it('refuses to edit a campaign that is not published', async () => {
    db.campaign.meta_campaign_id = null;
    const r = await update({ budget_daily: 20 });
    expect(r.httpStatus).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

// ─── Failures keep both sides consistent ──────────────────────────────────────

describe('updatePublishedCampaignOnMeta — failures', () => {
  it('rejected creative → no campaign, ad set or ad change on Meta, nothing saved', async () => {
    override = c => c.path === `/${AD_ACCOUNT}/adcreatives` ? { error: { message: 'Permissions error', error_user_msg: 'Not allowed' } } : undefined;
    const r = await update({ name: 'Summer sale', budget_daily: 20, ads_data: [ad1({ headline: 'X' })] });

    expect(r.success).toBe(false);
    expect(r.error).toContain('No changes were made on Meta');
    expect(posts('/camp_1')).toHaveLength(0);
    expect(posts('/adset_1')).toHaveLength(0);
    expect(posts('/ad_1')).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
    expect(meta.campaign.name).toBe('Spring sale');
  });

  it('ad set rejected but name accepted → saves only the name, reports the failure', async () => {
    override = c => (c.method === 'POST' && c.path === '/adset_1' && c.body.daily_budget) ? { error: { message: 'Budget too low' } } : undefined;
    const r = await update({ name: 'Summer sale', budget_daily: 0.5 });

    expect(r.success).toBe(false);
    expect(r.httpStatus).toBe(207);
    expect(r.applied).toContain('Campaign name: "Spring sale" → "Summer sale"');
    expect(r.failed[0].error).toBe('Budget too low');
    expect(db.campaign.name).toBe('Summer sale');
    expect(db.campaign.budget_daily).toBe(10);          // not saved — Meta still has 10
    expect(db.campaign.meta_error).toContain('Budget too low');
  });

  it('ad swap rejected → new creative deleted, ZoikoVertex keeps the old ad content', async () => {
    override = c => (c.method === 'POST' && c.path === '/ad_1') ? { error: { message: 'Ad in review' } } : undefined;
    const r = await update({ ads_data: [ad1({ headline: 'New headline' })] });

    expect(r.success).toBe(false);
    expect(calls.filter(c => c.method === 'DELETE').map(c => c.path)).toEqual(['/creative_new_1']);
    expect(db.campaign.ads_data[0].headline).toBe('Headline');
    expect(db.campaign.ads_data[0]._meta_creative_id).toBe('creative_1');
  });
});

// ─── Meta → ZoikoVertex ───────────────────────────────────────────────────────

describe('refreshCampaignFromMeta', () => {
  it('pulls name, status, budget and end date changed in Ads Manager', async () => {
    Object.assign(meta.campaign, { name: 'Renamed in Ads Manager', status: 'PAUSED' });
    Object.assign(meta.adset, { daily_budget: '3000', end_time: '2027-12-31T00:00:00+0000' });

    const r = await refreshCampaignFromMeta('c1', 'w1', 'user1');

    expect(r.success).toBe(true);
    expect(r.changes.map(c => c.field).sort()).toEqual(['budget_daily', 'end_at', 'name', 'status']);
    expect(db.campaign).toMatchObject({ name: 'Renamed in Ads Manager', status: 'PAUSED', budget_daily: 30 });
    expect(metaWrites()).toHaveLength(0);
  });

  it('reports no changes when ZoikoVertex already matches Meta', async () => {
    const r = await refreshCampaignFromMeta('c1', 'w1');
    expect(r.success).toBe(true);
    expect(r.changes).toEqual([]);
    expect(db.updates).toHaveLength(0);
  });

  it('does not override review/approval states owned by ZoikoVertex', async () => {
    db.campaign.status = 'IN_REVIEW';
    meta.campaign.status = 'PAUSED';
    const r = await refreshCampaignFromMeta('c1', 'w1');
    expect(r.changes.find(c => c.field === 'status')).toBeUndefined();
  });
});
