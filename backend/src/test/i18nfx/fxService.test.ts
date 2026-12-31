/**
 * T05/T06/T07 — FX ingestion, freshness, service behaviour, billing immutability.
 * The Frankfurter adapter is exercised with a stubbed fetch: no network.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { FrankfurterAdapter, preserveRateDigits, parseFrankfurterRows } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { convert } from '../../domains/fx/fxService';
import { dailyFreshness } from '../../domains/fx/freshness';
import { ApiError } from '../../shared/i18nfx/errors';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import type { Principal } from '../../shared/i18nfx/permissions';

const P: Principal = { userId: 'u1', workspaceId: 'w1', orgId: null, role: 'CREATOR', isSuperadmin: false };

function rows(date: string, rates: Record<string, string>) {
  return '[' + Object.entries(rates).map(([q, r]) => `{"date":"${date}","base":"EUR","quote":"${q}","rate":${r}}`).join(',') + ']';
}
function stubFetch(bodies: Array<{ status: number; body: string; headers?: Record<string, string> }>) {
  const calls: string[] = [];
  const impl = (async (url: any) => {
    calls.push(String(url));
    const b = bodies.shift()!;
    return new Response(b.body, { status: b.status, headers: b.headers });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

beforeEach(() => {
  __resetEvidenceForTests();
  process.env.FEATURE_FX_ENABLED = 'true';
  delete process.env.FEATURE_FX_REPORTING_ENABLED;
});
afterEach(() => { __setFxStoreForTests(null); });

describe('Frankfurter adapter', () => {
  it('keeps the exact published digits (no float round-trip)', () => {
    expect(preserveRateDigits('{"rate":0.1000000000000000055511}')).toBe('{"rate":"0.1000000000000000055511"}');
    const { quotes } = parseFrankfurterRows(rows('2026-12-22', { USD: '1.0698', KWD: '0.33303' }), 'EUR');
    expect(quotes.map(q => q.rate)).toEqual(['1.0698', '0.33303']);
  });
  it('rejects wrong base, malformed JSON, non-positive rates', () => {
    expect(() => parseFrankfurterRows('[{"date":"2026-12-22","base":"USD","quote":"GBP","rate":1}]', 'EUR')).toThrow();
    expect(() => parseFrankfurterRows('{nope', 'EUR')).toThrow();
    expect(() => parseFrankfurterRows(rows('2026-12-22', { USD: '0' }), 'EUR')).toThrow();
  });
  it('retries 503 with backoff then succeeds; uses expand=providers for blended', async () => {
    const f = stubFetch([{ status: 503, body: '' }, { status: 200, body: rows('2026-12-22', { USD: '1.1' }) }]);
    const a = new FrankfurterAdapter({ fetchImpl: f.impl, sleep: async () => {} });
    const b = await a.fetchBatch({ base: 'EUR', quotes: ['USD'] });
    expect(b.quotes[0].rate).toBe('1.1');
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0]).toContain('expand=providers');
  });
  it('does not retry a 400', async () => {
    const f = stubFetch([{ status: 400, body: '{}' }]);
    await expect(new FrankfurterAdapter({ fetchImpl: f.impl, sleep: async () => {} }).fetchBatch({ base: 'EUR', quotes: ['USD'] })).rejects.toThrow('HTTP 400');
    expect(f.calls).toHaveLength(1);
  });
  it('refuses a non-https base URL', () => {
    expect(() => new FrankfurterAdapter({ baseUrl: 'http://evil.example' })).toThrow();
  });
});

describe('ingestion (spec §11)', () => {
  const now = new Date('2026-12-22T18:00:00Z');
  const adapterFor = (date: string, rates: Record<string, string>) =>
    new FrankfurterAdapter({ fetchImpl: stubFetch([{ status: 200, body: rows(date, rates) }]).impl, sleep: async () => {} });

  it('inserts, then treats an identical re-fetch as DUPLICATE', async () => {
    const store = new MemoryFxStore();
    const r1 = await ingestLatest(adapterFor('2026-12-22', { USD: '1.10', GBP: '0.85' }), store, { now });
    expect(r1.status).toBe('INSERTED');
    expect(r1.missing.length).toBeGreaterThan(0);   // coverage gaps are reported, not hidden
    const r2 = await ingestLatest(adapterFor('2026-12-22', { USD: '1.10', GBP: '0.85' }), store, { now });
    expect(r2.status).toBe('DUPLICATE');
  });

  it('a changed value for the same date is a CORRECTION that supersedes (never overwrites)', async () => {
    const store = new MemoryFxStore();
    const r1 = await ingestLatest(adapterFor('2026-12-22', { USD: '1.10' }), store, { now });
    const r2 = await ingestLatest(adapterFor('2026-12-22', { USD: '1.11' }), store, { now });
    expect(r2.status).toBe('CORRECTION');
    const current = await store.findCurrentBatch('FRANKFURTER', 'BLENDED', 'EUR', '2026-12-22');
    expect(current!.batch_id).toBe(r2.batch_id);
    expect(current!.supersedes_id).toBe(r1.batch_id);
  });

  it('quarantines a >5% move vs the prior observation and emits evidence', async () => {
    const store = new MemoryFxStore();
    await ingestLatest(adapterFor('2026-12-21', { USD: '1.10', NGN: '1600' }), store, { now });
    const r = await ingestLatest(adapterFor('2026-12-22', { USD: '1.11', NGN: '1800' }), store, { now });
    expect(r.quarantined).toEqual(['NGN']);
    expect(listMemoryEvidence({ type: 'fx.snapshot.quarantined' })).toHaveLength(1);
  });

  it('compares against a prior batch up to 7 days old (weekend/holiday gap still checked)', async () => {
    const store = new MemoryFxStore();
    await ingestLatest(adapterFor('2026-12-15', { USD: '1.10', NGN: '1600' }), store, { now });
    const r = await ingestLatest(adapterFor('2026-12-22', { USD: '1.10', NGN: '1800' }), store, { now });
    expect(r.deviation_baseline).toBe('2026-12-15');
    expect(r.quarantined).toEqual(['NGN']);
  });

  it('skips (and records skipping) the deviation check when the only prior batch is older than 7 days', async () => {
    const store = new MemoryFxStore();
    await ingestLatest(adapterFor('2024-01-15', { USD: '1.09', NGN: '980' }), store, { now });
    const r = await ingestLatest(adapterFor('2025-06-30', { USD: '1.17', NGN: '1790' }), store, { now }); // real devaluation, 17 months later
    expect(r.quarantined).toEqual([]);
    expect(r.deviation_baseline).toBeNull();
    const ev = listMemoryEvidence({ type: 'fx.snapshot.accepted' }).at(-1)!;
    expect(String(ev.metadata?.deviation_check_skipped)).toContain('2024-01-15');
  });

  it('a correction is always compared with the batch it corrects', async () => {
    const store = new MemoryFxStore();
    await ingestLatest(adapterFor('2026-12-22', { USD: '1.10' }), store, { now });
    const r = await ingestLatest(adapterFor('2026-12-22', { USD: '1.30' }), store, { now });
    expect(r.status).toBe('CORRECTION');
    expect(r.quarantined).toEqual(['USD']);
  });

  it('rejects a publication date in the future', async () => {
    await expect(ingestLatest(adapterFor('2027-01-30', { USD: '1.1' }), new MemoryFxStore(), { now })).rejects.toThrow('future');
  });
});

describe('freshness (daily reference)', () => {
  it('FRESH until next business day 18:00Z, then DELAYED, then HARD_STALE', () => {
    expect(dailyFreshness('2026-12-22', new Date('2026-12-23T17:59:00Z'))).toBe('FRESH');
    expect(dailyFreshness('2026-12-22', new Date('2026-12-23T18:01:00Z'))).toBe('DELAYED');
    expect(dailyFreshness('2026-12-22', new Date('2026-12-24T18:01:00Z'))).toBe('HARD_STALE');
  });
  it("Friday's rate stays FRESH over the weekend until Monday's deadline", () => {
    expect(dailyFreshness('2026-12-18', new Date('2026-12-20T12:00:00Z'))).toBe('FRESH');
    expect(dailyFreshness('2026-12-18', new Date('2026-12-21T18:01:00Z'))).toBe('DELAYED');
  });
});

describe('convert()', () => {
  async function seeded(date = '2026-12-22') {
    const store = new MemoryFxStore();
    const a = new FrankfurterAdapter({ fetchImpl: stubFetch([{ status: 200, body: rows(date, { USD: '1.10', JPY: '165', GBP: '0.88', KWD: '0.33' }) }]).impl, sleep: async () => {} });
    await ingestLatest(a, store, { now: new Date(`${date}T17:00:00Z`) });
    __setFxStoreForTests(store);
    return store;
  }

  it('returns typed provenance, labels it indicative and uncertified, records evidence without amounts', async () => {
    await seeded();
    const r = await convert(P, { amount: '12.34', from: 'USD', to: 'JPY' }, { now: new Date('2026-12-23T09:00:00Z') });
    expect(r).toMatchObject({ result: '1851', rate: '150', method: 'CROSS', freshness: 'FRESH', indicative: true, certified: false, asOf: '2026-12-22', provider: 'FRANKFURTER' });
    expect(r.warnings).toContain('BLENDED_DAILY_REFERENCE');
    expect(r.warnings).toContain('POLICY_NOT_APPROVED');
    const ev = listMemoryEvidence({ type: 'fx.conversion.completed' })[0];
    expect(JSON.stringify(ev.metadata)).not.toContain('12.34');
  });

  it('DELAYED rate: calculator allowed with warning', async () => {
    await seeded();
    const r = await convert(P, { amount: '1', from: 'USD', to: 'GBP' }, { now: new Date('2026-12-23T20:00:00Z') });
    expect(r.freshness).toBe('DELAYED');
    expect(r.warnings).toContain('RATE_DELAYED');
  });

  it('HARD_STALE rate: FX_RATE_UNAVAILABLE (no fabricated value)', async () => {
    await seeded();
    await expect(convert(P, { amount: '1', from: 'USD', to: 'GBP' }, { now: new Date('2026-12-28T12:00:00Z') }))
      .rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
  });

  it('historical as_of uses the latest snapshot on/before that date, never future data', async () => {
    await seeded('2026-12-22');
    await expect(convert(P, { amount: '1', from: 'USD', to: 'GBP', as_of: '2026-12-21' })).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
    const r = await convert(P, { amount: '1', from: 'USD', to: 'GBP', as_of: '2026-12-24' }, { now: new Date('2026-12-30T00:00:00Z') });
    expect(r.freshness).toBe('HISTORICAL');
    expect(r.warnings).toContain('CARRIED_FORWARD_FROM_EARLIER_DATE');
    await expect(convert(P, { amount: '1', from: 'USD', to: 'GBP', as_of: '2099-01-01' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('budget_planning is not permitted under the unapproved policy', async () => {
    await seeded();
    await expect(convert(P, { amount: '1', from: 'USD', to: 'GBP', purpose: 'budget_planning' }, { now: new Date('2026-12-23T09:00:00Z') }))
      .rejects.toMatchObject({ code: 'PURPOSE_NOT_PERMITTED' });
  });

  it('reporting purpose requires its own flag; allows negative amounts', async () => {
    await seeded();
    const now = new Date('2026-12-23T09:00:00Z');
    await expect(convert(P, { amount: '-10.00', from: 'USD', to: 'GBP', purpose: 'reporting' }, { now })).rejects.toMatchObject({ code: 'FEATURE_DISABLED' });
    process.env.FEATURE_FX_REPORTING_ENABLED = 'true';
    const r = await convert(P, { amount: '-10.00', from: 'USD', to: 'GBP', purpose: 'reporting' }, { now });
    expect(r.result).toBe('-8.00');
  });

  it('unsupported currency → UNSUPPORTED_CURRENCY with field detail', async () => {
    await seeded();
    const e = await convert(P, { amount: '1', from: 'USD', to: 'BTC' }).catch(x => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe('UNSUPPORTED_CURRENCY');
    expect(e.fields).toEqual({ to: 'unsupported_currency' });
  });

  it('same currency needs no snapshot at all', async () => {
    __setFxStoreForTests(new MemoryFxStore());
    const r = await convert(P, { amount: '5.5', from: 'KWD', to: 'KWD' });
    expect(r).toMatchObject({ result: '5.500', method: 'SAME_CURRENCY', batchId: null });
  });
});

describe('T07 — FX code cannot touch billing, wallets, budgets or payments', () => {
  const root = join(__dirname, '../../domains/fx');
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach(f => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  });
  walk(root);
  it.each(files.map(f => [f.replace(root, 'fx')]))('%s has no billing/wallet/stripe/campaign write paths', (rel) => {
    const src = readFileSync(join(root, rel.replace(/^fx/, '')), 'utf8');
    expect(src).not.toMatch(/from ['"][^'"]*(billing|wallet|stripe|budgetAuth|campaigns)[^'"]*['"]/i);
    expect(src).not.toMatch(/\.from\(['"](wallets|wallet_transactions|billing_events|budget_authorizations|campaign_boosts)['"]\)/);
    // campaigns may only be READ (spend report): every .from('campaigns') chain is a select, never a write.
    for (const m of src.matchAll(/\.from\(['"]campaigns['"]\)([\s\S]{0,200})/g)) {
      expect(m[1]).toMatch(/^\s*\.select\(/);
      expect(m[1].split(';')[0]).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    }
    expect(src).not.toMatch(/deduct_wallet_balance|settle_wallet_deposit/);
  });
});
