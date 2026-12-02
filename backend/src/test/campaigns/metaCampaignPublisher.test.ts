import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Mocks ────────────────────────────────────────────────────────────────────
// Supabase: a chainable builder. .single() returns the campaign / connected
// account fixture; awaiting any chain resolves to { data: null, error: null }.
// Every .update() is recorded so tests can assert what was written.

const { state } = vi.hoisted(() => ({
  state: {
    campaign: null as any,
    account:  null as any,
    updates:  [] as Array<{ table: string; payload: any }>,
  },
}));

vi.mock('../../shared/supabase', () => {
  const make = (table: string) => {
    const qb: any = {
      select: () => qb, eq: () => qb, in: () => qb, not: () => qb, limit: () => qb,
      update: (payload: any) => { state.updates.push({ table, payload }); return qb; },
      single: async () => ({
        data:  table === 'campaigns' ? state.campaign : table === 'connected_accounts' ? state.account : null,
        error: null,
      }),
      maybeSingle: async () => ({ data: table === 'connected_accounts' ? state.account : null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: null, error: null }).then(res, rej),
    };
    return qb;
  };
  return { supabaseAdmin: { from: (t: string) => make(t) } };
});

vi.mock('../../shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// Keep the real PublishReporter but stop it writing report files into the repo.
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, writeFileSync: vi.fn(), mkdirSync: vi.fn() };
});

import { publishCampaignToMeta, toggleMetaCampaignStatus } from '../../domains/campaigns/metaCampaignPublisher';

// ─── Fake Meta Graph API ──────────────────────────────────────────────────────

const AD_ACCOUNT = 'act_111';
const PAGE_ID    = '999';

interface Call { method: string; path: string; body: any }

let calls: Call[] = [];
let counters: Record<string, number> = {};
// Per-test overrides: return a body to short-circuit, undefined to use the default.
let override: (c: Call) => any = () => undefined;

const nextId = (prefix: string) => {
  counters[prefix] = (counters[prefix] || 0) + 1;
  return `${prefix}_${counters[prefix]}`;
};

function defaultResponse(c: Call): any {
  if (c.method === 'GET') {
    if (c.path === '/me/permissions') return { data: [{ permission: 'pages_manage_ads', status: 'granted' }, { permission: 'ads_management', status: 'granted' }] };
    if (c.path === `/${AD_ACCOUNT}/promote_pages`) return { data: [{ id: PAGE_ID, name: 'Test Page' }] };
    if (c.path === `/${AD_ACCOUNT}`) return { account_status: 1, currency: 'USD' };
    return { error: { code: 100, error_subcode: 33, message: 'Object does not exist' } };
  }
  if (c.method === 'DELETE') return { success: true };
  // POST
  if (c.path === `/${AD_ACCOUNT}/adcreatives`) return { id: nextId('creative') };
  if (c.path === `/${AD_ACCOUNT}/campaigns`)   return { id: nextId('campaign') };
  if (c.path === `/${AD_ACCOUNT}/adsets`)      return { id: nextId('adset') };
  if (c.path === `/${AD_ACCOUNT}/ads`)         return { id: nextId('ad') };
  return { success: true }; // status updates (ACTIVE / DELETED)
}

const fetchMock = vi.fn(async (url: string, init?: any) => {
  const u      = new URL(url);
  const method = (init?.method || 'GET').toUpperCase();
  const path   = u.pathname.replace(/^\/v\d+\.\d+/, '');
  const body   = init?.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams);
  const call   = { method, path, body };
  calls.push(call);
  const res = override(call) ?? defaultResponse(call);
  return { json: async () => res } as any;
});

// Helpers to read the recorded traffic
const posts      = (path: string) => calls.filter(c => c.method === 'POST' && c.path === path);
const deletes    = () => calls.filter(c => c.method === 'DELETE').map(c => c.path.slice(1));
const statusSets = (status: string) => calls.filter(c => c.method === 'POST' && c.body?.status === status && !c.path.startsWith(`/${AD_ACCOUNT}`)).map(c => c.path.slice(1));
const createOrder = () => calls
  .filter(c => c.method === 'POST' && c.path.startsWith(`/${AD_ACCOUNT}/`))
  .map(c => c.path.split('/').pop());
const META_ERR = (msg: string, extra: Record<string, unknown> = {}) => ({ error: { message: msg, code: 200, error_subcode: 1487194, error_user_msg: msg, ...extra } });

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function baseAd(overrides: Record<string, any> = {}) {
  return {
    name: 'Ad A', copy_text: 'Body', headline: 'Headline', cta_text: 'LEARN_MORE',
    landing_page_url: 'https://example.com', ad_image_url: 'https://cdn.example.com/a.png',
    meta_ad_type: 'image_ad', ...overrides,
  };
}

beforeEach(() => {
  calls = []; counters = {}; override = () => undefined;
  state.updates = [];
  state.account = {
    access_token: 'page-token', refresh_token: 'user-token', ad_account_id: AD_ACCOUNT,
    agency_ad_account_id: null, account_handle: 'test', account_name: 'Test', page_id: PAGE_ID,
  };
  state.campaign = {
    id: 'c1', workspace_id: 'w1', name: 'Test campaign', objective: 'TRAFFIC', status: 'DRAFT',
    budget_daily: 10, budget_total: null, budget_currency: 'USD',
    start_at: null, end_at: null, platform: 'Meta', selected_meta_account_id: 'acc1',
    targeting: { age_min: 18, age_max: 65, geography: [{ key: 'US', type: 'country' }] },
    creative: baseAd(), ads_data: [baseAd()], boost_settings: {}, meta_campaign_id: null,
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => { vi.unstubAllGlobals(); });

const lastCampaignUpdate = () => [...state.updates].reverse().find(u => u.table === 'campaigns')?.payload;
const step = (r: any, name: string) => r.publish_report?.steps.find((s: any) => s.step === name);

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('publishCampaignToMeta — success', () => {
  it('creates creative → campaign → ad set → ad, keeps the campaign PAUSED, saves IDs', async () => {
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(true);
    expect(createOrder()).toEqual(['adcreatives', 'campaigns', 'adsets', 'ads']);
    expect(r.meta_campaign_id).toBe('campaign_1');
    expect(r.meta_ad_id).toBe('ad_1');
    expect(posts(`/${AD_ACCOUNT}/ads`)[0].body.creative).toEqual({ creative_id: 'creative_1' });
    expect(deletes()).toEqual([]);
    // Nothing can deliver: the campaign (master switch) is created PAUSED and never turned on.
    expect(posts(`/${AD_ACCOUNT}/campaigns`)[0].body.status).toBe('PAUSED');
    expect(statusSets('ACTIVE')).toEqual(['adset_1', 'ad_1']);
    expect(statusSets('ACTIVE')).not.toContain('campaign_1');

    const saved = lastCampaignUpdate();
    expect(saved).toMatchObject({ meta_campaign_id: 'campaign_1', meta_adset_id: 'adset_1', meta_creative_id: 'creative_1', meta_ad_id: 'ad_1', status: 'PAUSED', meta_error: null, budget_currency: 'USD' });
  });

  it('publishes every ad of a multi-ad campaign', async () => {
    state.campaign.ads_data = [baseAd({ name: 'A' }), baseAd({ name: 'B' })];
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(true);
    expect(posts(`/${AD_ACCOUNT}/ads`).map(c => c.body.creative.creative_id)).toEqual(['creative_1', 'creative_2']);
    expect(lastCampaignUpdate().ads_data.map((a: any) => a._meta_ad_id)).toEqual(['ad_1', 'ad_2']);
  });
});

// ─── Fix 1: nothing left behind when Meta rejects the creative ────────────────

describe('publishCampaignToMeta — creative rejected (the Ads Manager "campaign without ad" bug)', () => {
  it('never creates the campaign or ad set when the creative is rejected', async () => {
    override = c => c.path === `/${AD_ACCOUNT}/adcreatives` ? META_ERR('Either the object you are trying to access is not visible to you') : undefined;

    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('Meta API (creative)');
    expect(posts(`/${AD_ACCOUNT}/campaigns`)).toHaveLength(0);
    expect(posts(`/${AD_ACCOUNT}/adsets`)).toHaveLength(0);
    expect(deletes()).toEqual([]);
    expect(lastCampaignUpdate().meta_error).toContain('Meta API (creative)');
  });

  it('rejects ad 2 → deletes the creative already made for ad 1, still no campaign', async () => {
    state.campaign.ads_data = [baseAd({ name: 'A' }), baseAd({ name: 'B' })];
    let n = 0;
    override = c => (c.path === `/${AD_ACCOUNT}/adcreatives` && ++n === 2) ? META_ERR('bad creative') : undefined;

    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toMatch(/^Ad 2 \("B"\): Meta API \(creative\): bad creative$/);
    expect(posts(`/${AD_ACCOUNT}/campaigns`)).toHaveLength(0);
    expect(deletes()).toEqual(['creative_1']);
  });

  it('a validation error on ad 2 deletes ad 1\'s creative and creates no campaign', async () => {
    state.campaign.ads_data = [baseAd({ name: 'A' }), baseAd({ name: 'Lead', meta_ad_type: 'lead_ad', lead_form_id: '' })];
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toMatch(/^Ad 2 \("Lead"\): Lead Form ID is required/);
    expect(posts(`/${AD_ACCOUNT}/campaigns`)).toHaveLength(0);
    expect(deletes()).toEqual(['creative_1']);
  });

  it('an incomplete website URL (e.g. "https://zoikovetr") fails before anything is sent to Meta', async () => {
    state.campaign.ads_data = [baseAd({ landing_page_url: 'https://zoikovetr' })];
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('isn\'t a full website address');
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);
  });

  it('missing budget fails before any Meta object is created', async () => {
    state.campaign.budget_daily = null;
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('No budget set');
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);
  });
});

// ─── Fix 2: rollback actually removes everything, and reports when it can't ──

describe('publishCampaignToMeta — rollback', () => {
  it('ad set failure deletes the campaign and creative', async () => {
    override = c => c.path === `/${AD_ACCOUNT}/adsets` ? META_ERR('budget too low') : undefined;
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toBe('Meta API (ad set): budget too low');
    expect(deletes()).toEqual(['campaign_1', 'creative_1']);
    expect(step(r, 'rollback').status).toBe('ok');
  });

  it('ad failure on ad 2 rolls back ad 1, ad set, campaign and both creatives', async () => {
    state.campaign.ads_data = [baseAd({ name: 'A' }), baseAd({ name: 'B' })];
    let n = 0;
    override = c => (c.path === `/${AD_ACCOUNT}/ads` && ++n === 2) ? META_ERR('ad rejected') : undefined;

    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toBe('Ad 2 ("B"): Meta API (ad): ad rejected');
    expect(deletes()).toEqual(['ad_1', 'adset_1', 'campaign_1', 'creative_1', 'creative_2']);
    // Nothing must be saved as published
    expect(state.updates.some(u => u.payload.meta_campaign_id)).toBe(false);
  });

  it('falls back to status=DELETED when the DELETE call fails', async () => {
    override = c => {
      if (c.path === `/${AD_ACCOUNT}/adsets`) return META_ERR('boom');
      if (c.method === 'DELETE' && c.path === '/campaign_1') return { error: { message: 'delete not allowed' } };
      return undefined;
    };
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(statusSets('DELETED')).toEqual(['campaign_1']);
    expect(r.error).not.toContain('could not be removed');
    expect(step(r, 'rollback').status).toBe('ok');
  });

  it('tells the user which campaign to delete when rollback fails', async () => {
    override = c => {
      if (c.path === `/${AD_ACCOUNT}/adsets`) return META_ERR('boom');
      if (c.path === '/campaign_1' && (c.method === 'DELETE' || c.body?.status === 'DELETED')) return { error: { message: 'permission denied' } };
      return undefined;
    };
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('Meta campaign campaign_1 could not be removed automatically (permission denied)');
    expect(step(r, 'rollback').status).toBe('error');
    expect(lastCampaignUpdate().meta_error).toContain('campaign_1');
  });

  it('a failed ad delete is not reported when the campaign delete (which cascades) succeeded', async () => {
    state.campaign.ads_data = [baseAd({ name: 'A' }), baseAd({ name: 'B' })];
    let n = 0;
    override = c => {
      if (c.path === `/${AD_ACCOUNT}/ads` && ++n === 2) return META_ERR('ad rejected');
      if (c.path === '/ad_1' && (c.method === 'DELETE' || c.body?.status === 'DELETED')) return { error: { message: 'nope' } };
      return undefined;
    };
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.error).toBe('Ad 2 ("B"): Meta API (ad): ad rejected');
    expect(step(r, 'rollback').status).toBe('ok');
  });

  it('expired token during activation rolls everything back', async () => {
    override = c => (c.path === '/adset_1' && c.body?.status === 'ACTIVE') ? { error: { code: 190, message: 'Session has expired' } } : undefined;
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('Access token expired');
    expect(deletes()).toEqual(['ad_1', 'adset_1', 'campaign_1', 'creative_1']);
  });
});

// ─── Fix 3: no duplicate campaigns on re-publish ──────────────────────────────

describe('publishCampaignToMeta — duplicate guard', () => {
  it('refuses to publish again while the existing Meta campaign is live', async () => {
    state.campaign.meta_campaign_id = 'existing_1';
    override = c => (c.method === 'GET' && c.path === '/existing_1') ? { id: 'existing_1', status: 'ACTIVE', effective_status: 'ACTIVE' } : undefined;

    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('already published to Meta (campaign existing_1, status ACTIVE)');
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);
    // Must not overwrite meta_error on a live campaign
    expect(state.updates).toHaveLength(0);
  });

  it('refuses when the existing campaign cannot be verified', async () => {
    state.campaign.meta_campaign_id = 'existing_1';
    override = c => (c.method === 'GET' && c.path === '/existing_1') ? { error: { code: 190, message: 'token expired' } } : undefined;

    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(false);
    expect(r.error).toContain('could not be verified');
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);
  });

  it('publishes a new campaign when the old one was deleted in Meta', async () => {
    state.campaign.meta_campaign_id = 'existing_1';
    override = c => (c.method === 'GET' && c.path === '/existing_1') ? { id: 'existing_1', status: 'DELETED' } : undefined;

    const r = await publishCampaignToMeta('c1', 'w1');
    expect(r.success).toBe(true);
    expect(r.meta_campaign_id).toBe('campaign_1');
  });

  it('publishes a new campaign when the old one no longer exists', async () => {
    state.campaign.meta_campaign_id = 'existing_1'; // default GET → code 100 / subcode 33
    const r = await publishCampaignToMeta('c1', 'w1');
    expect(r.success).toBe(true);
  });
});

// ─── Activation: a paused ad must not be reported as ACTIVE ───────────────────

describe('publishCampaignToMeta — activation', () => {
  it('stays PAUSED with a warning if an ad cannot be readied', async () => {
    override = c => (c.path === '/ad_1' && c.body?.status === 'ACTIVE') ? { error: { message: 'ad in review' } } : undefined;
    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(true);
    expect(lastCampaignUpdate().status).toBe('PAUSED');
    expect(r.warnings?.some(w => w.includes('ad ad_1 could not be readied'))).toBe(true);
    expect(deletes()).toEqual([]);
    expect(statusSets('ACTIVE')).not.toContain('campaign_1');
  });
});

// ─── Currency: ZoikoVertex must show what Meta charges in ────────────────────

describe('publishCampaignToMeta — currency', () => {
  it('uses the ad account currency from Meta for the budget and saves it on the campaign and account', async () => {
    override = c => (c.method === 'GET' && c.path === `/${AD_ACCOUNT}`) ? { account_status: 1, currency: 'EUR' } : undefined;
    state.campaign.budget_daily = 4;
    state.campaign.budget_currency = 'USD'; // what the wizard guessed

    const r = await publishCampaignToMeta('c1', 'w1');

    expect(r.success).toBe(true);
    expect(posts(`/${AD_ACCOUNT}/adsets`)[0].body.daily_budget).toBe(400); // €4.00 in cents
    expect(lastCampaignUpdate().budget_currency).toBe('EUR');
    expect(state.updates.some(u => u.table === 'connected_accounts' && u.payload.ad_account_currency === 'EUR')).toBe(true);
  });
});

// ─── Turning a campaign on / off ──────────────────────────────────────────────

describe('toggleMetaCampaignStatus', () => {
  beforeEach(() => {
    Object.assign(state.campaign, {
      meta_campaign_id: 'campaign_1', meta_adset_id: 'adset_1', meta_ad_id: 'ad_1',
      ads_data: [baseAd({ _meta_ad_id: 'ad_1' }), baseAd({ name: 'B', _meta_ad_id: 'ad_2' })],
    });
  });

  it('turning on readies the ad set and ads first, then switches the campaign on last', async () => {
    const r = await toggleMetaCampaignStatus('c1', 'w1', false);
    expect(r.success).toBe(true);
    expect(statusSets('ACTIVE')).toEqual(['adset_1', 'ad_1', 'ad_2', 'campaign_1']);
  });

  it('does not switch the campaign on if an ad cannot be turned on', async () => {
    override = c => (c.path === '/ad_2' && c.body?.status === 'ACTIVE') ? { error: { message: 'Ad rejected' } } : undefined;
    const r = await toggleMetaCampaignStatus('c1', 'w1', false);
    expect(r.success).toBe(false);
    expect(r.error).toContain('Ad rejected');
    expect(statusSets('ACTIVE')).not.toContain('campaign_1');
  });

  it('skips an ad that was deleted in Ads Manager and still turns the campaign on', async () => {
    override = c => (c.path === '/ad_2' && c.body?.status === 'ACTIVE') ? { error: { code: 100, message: 'Object with ID ad_2 does not exist' } } : undefined;
    const r = await toggleMetaCampaignStatus('c1', 'w1', false);
    expect(r.success).toBe(true);
    expect(statusSets('ACTIVE')).toEqual(['adset_1', 'ad_1', 'ad_2', 'campaign_1']); // ad_2 tried, skipped
  });

  it('pausing switches only the campaign off (stops all delivery)', async () => {
    const r = await toggleMetaCampaignStatus('c1', 'w1', true);
    expect(r.success).toBe(true);
    expect(statusSets('PAUSED')).toEqual(['campaign_1']);
  });
});

// ─── Website URL check shared by publish and edit ─────────────────────────────

import { isFullWebsiteUrl } from '../../domains/campaigns/metaCampaignSpec';

describe('isFullWebsiteUrl', () => {
  it.each([
    ['https://zoikovertex.com', true],
    ['https://www.zoikovertex.com/pricing?x=1', true],
    ['http://shop.example.co.uk', true],
    ['https://zoikovetr', false],
    ['https://localhost:3000', false],
    ['zoikovertex.com', false],
    ['ftp://zoikovertex.com', false],
    ['not a url', false],
  ])('%s → %s', (url, expected) => {
    expect(isFullWebsiteUrl(url)).toBe(expected);
  });
});
