/**
 * End-to-end validation of the campaign spend double-count fix through the real
 * getCampaignInsights controller (in-memory Supabase stub, stubbed Meta API).
 *
 * Campaign C runs on Meta campaign mc1 and has three boosts:
 *   b1 — CAMPAIGN boost on the same Meta campaign mc1
 *   b2 — POST boost, its own Meta campaign mb2, spend 40
 *   b3 — Google boost, spend 25
 * Before the fix, one live fetch overwrote b2 (and b3) with C's totals, and the
 * Meta-unavailable fallback then reported C + every boost.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, any>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, updates: [] as Array<{ table: string; filters: [string, unknown][]; patch: Row }> }));

vi.mock('../../shared/supabase', () => {
  function from(table: string) {
    const filters: [string, unknown][] = [];
    let patch: Row | null = null;
    let single = false;
    const q: any = {
      select: () => q, eq: (c: string, v: unknown) => { filters.push([c, v]); return q; },
      single: () => { single = true; return q; }, maybeSingle: () => { single = true; return q; },
      update: (p: Row) => { patch = p; return q; },
      then: (resolve: (v: unknown) => void) => {
        const rows = (db.tables[table] ?? []).filter(r => filters.every(([c, v]) => r[c] === v));
        if (patch) { db.updates.push({ table, filters: [...filters], patch }); rows.forEach(r => Object.assign(r, patch)); return resolve({ data: null, error: null }); }
        resolve({ data: single ? rows[0] ?? null : rows.map(r => ({ ...r })), error: null });
      },
    };
    return q;
  }
  return { supabaseAdmin: { from } };
});
const token = vi.hoisted(() => ({ value: 'tok' as string | null }));
vi.mock('../../domains/campaigns/resolveCampaignMetaAccount', () => ({
  resolveCampaignMetaAccount: vi.fn(async () => (token.value ? { token: token.value } : null)),
}));

import { getCampaignInsights } from '../../domains/campaigns/adsController';

function seed() {
  db.updates.length = 0;
  db.tables = {
    campaigns: [{ id: 'C', workspace_id: 'W', budget_total: 1000, budget_daily: null, budget_currency: 'USD', spend_recorded: 0, meta_campaign_id: 'mc1', selected_meta_account_id: 'acc' }],
    campaign_boosts: [
      { id: 'b1', campaign_id: 'C', workspace_id: 'W', platform: 'meta', status: 'active', objective: 'x', meta_campaign_id: 'mc1', budget_currency: 'USD', impressions: 0, reach: 0, clicks: 0, spend_recorded: 0 },
      { id: 'b2', campaign_id: 'C', workspace_id: 'W', platform: 'meta', status: 'active', objective: 'x', meta_campaign_id: 'mb2', budget_currency: 'USD', impressions: 500, reach: 400, clicks: 9, spend_recorded: 40 },
      { id: 'b3', campaign_id: 'C', workspace_id: 'W', platform: 'google', status: 'active', objective: 'x', meta_campaign_id: null, budget_currency: 'USD', impressions: 300, reach: 0, clicks: 4, spend_recorded: 25 },
    ],
  };
}

async function call(): Promise<any> {
  let body: any; const res: any = { status: () => res, json: (b: any) => { body = b; return res; } };
  const next = vi.fn();
  await getCampaignInsights({ user: { workspace_id: 'W' }, params: { id: 'C' } } as any, res, next);
  expect(next).not.toHaveBeenCalled();
  return body;
}

describe('getCampaignInsights spend (double-count fix, controller level)', () => {
  beforeEach(() => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ impressions: '2000', reach: '1500', clicks: '30', spend: '100.00' }] }))));
  });

  it('live fetch writes Meta totals only to the boost on the same Meta campaign', async () => {
    token.value = 'tok-live-1';
    const body = await call();
    expect(body.data.budget.spend).toBe(100);                         // live = campaign's own Meta campaign
    const boostUpdates = db.updates.filter(u => u.table === 'campaign_boosts');
    expect(boostUpdates).toHaveLength(1);
    expect(boostUpdates[0].filters).toContainEqual(['meta_campaign_id', 'mc1']);
    const byId = Object.fromEntries(db.tables.campaign_boosts.map(b => [b.id, b.spend_recorded]));
    expect(byId).toEqual({ b1: 100, b2: 40, b3: 25 });               // b2/b3 keep their own figures
    expect(db.tables.campaigns[0].spend_recorded).toBe(100);
  });

  it('when Meta is then unavailable, spend counts the Meta campaign once plus the separate boosts', async () => {
    token.value = 'tok-live-2';
    await call();                                                     // live sync first
    token.value = null;                                               // Meta unavailable
    const body = await call();
    // 100 (mc1, counted once though both campaign and b1 hold it) + 40 (mb2) + 25 (google)
    expect(body.data.budget.spend).toBe(165);
    // The pre-fix logic (all boosts overwritten with 100, then boosts + campaign) would give 400.
    expect(body.data.budget.utilization_pct).toBe(17);                // 165 / 1000, rounded
  });
});
