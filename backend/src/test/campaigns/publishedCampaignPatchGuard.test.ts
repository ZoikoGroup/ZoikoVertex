import { describe, it, expect, vi, beforeEach } from 'vitest';

// PATCH /campaigns/:id must not silently change Meta-synced fields of a
// published campaign (that would make ZoikoVertex disagree with Meta and used
// to reset live campaigns to DRAFT).

const { db } = vi.hoisted(() => ({ db: { campaign: null as any, updates: [] as any[] } }));

vi.mock('../../shared/supabase', () => {
  const make = (table: string) => {
    let pending: any = null;
    const qb: any = {
      select: () => qb, eq: () => qb, in: () => qb, order: () => qb, limit: () => qb,
      update: (p: any) => { pending = p; return qb; },
      insert: () => qb,
      single: async () => {
        if (pending && table === 'campaigns') { db.updates.push(pending); db.campaign = { ...db.campaign, ...pending }; pending = null; }
        return { data: table === 'campaigns' ? db.campaign : null, error: null };
      },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: null, error: null }).then(res, rej),
    };
    return qb;
  };
  return { supabaseAdmin: { from: (t: string) => make(t), rpc: async () => ({ data: null, error: null }) } };
});
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../services/evidenceVault.service', () => ({ preserveEvidence: vi.fn() }));

import { updateCampaign } from '../../domains/campaigns/campaignsController';

function run(body: Record<string, unknown>) {
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json   = (b: unknown) => { res.body = b; return res; };
  const next = vi.fn();
  const req: any = { params: { id: 'c1' }, body, user: { id: 'u1', workspace_id: 'w1' } };
  return updateCampaign(req, res, next).then(() => ({ res, next }));
}

beforeEach(() => {
  db.updates = [];
  db.campaign = {
    id: 'c1', workspace_id: 'w1', name: 'Spring sale', status: 'ACTIVE', three_key_status: 'APPROVED',
    budget_daily: 10, meta_campaign_id: 'camp_1',
  };
});

describe('PATCH /campaigns/:id on a published campaign', () => {
  it('refuses to change a Meta-synced field and points to meta-update', async () => {
    const { res } = await run({ budget_daily: 50 });
    expect(res.statusCode).toBe(409);
    expect(res.body.fields).toEqual(['budget_daily']);
    expect(res.body.use_endpoint).toBe('/api/v1/campaigns/c1/meta-update');
    expect(db.updates).toHaveLength(0);
    expect(db.campaign.status).toBe('ACTIVE');
  });

  it('allows non-Meta fields', async () => {
    const { res } = await run({ description: 'Internal notes' });
    expect(res.statusCode).toBe(200);
    expect(db.campaign.description).toBe('Internal notes');
  });

  it('allows a Meta-synced field sent with its unchanged value', async () => {
    const { res } = await run({ name: 'Spring sale', description: 'x' });
    expect(res.statusCode).toBe(200);
  });

  it('still allows any edit on an unpublished campaign', async () => {
    db.campaign.meta_campaign_id = null;
    db.campaign.status = 'DRAFT';
    const { res } = await run({ budget_daily: 50 });
    expect(res.statusCode).toBe(200);
    expect(db.campaign.budget_daily).toBe(50);
  });
});
