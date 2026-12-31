/**
 * Finance-approved official rates (spec §11), conversion history and the
 * translation quota endpoint. The rates below are TEST FIXTURES, not real
 * official rates: the product ships no official values.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { validateOfficialRates, officialRates, findOfficialRate, __resetOfficialRatesForTests } from '../../domains/fx/officialRates';
import { MemoryFxStore, __setFxStoreForTests, conversionFromRow } from '../../domains/fx/store';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { convert, listMyConversions } from '../../domains/fx/fxService';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import type { Principal } from '../../shared/i18nfx/permissions';

const P: Principal = { userId: 'u1', workspaceId: 'w1', orgId: null, role: 'CREATOR', isSuperadmin: false };
const P2: Principal = { ...P, userId: 'u2' };

const entry = (over: Record<string, unknown> = {}) => ({
  id: 'OR-1', base: 'USD', quote: 'AED', rate: '3.6725', source: 'TEST_FIXTURE', reference: 'fixture-ref',
  proposed_by: 'finance-a', approved_by: 'finance-b', approved_at: '2026-12-01T10:00:00Z',
  effective_from: '2026-12-01', expires_at: '2027-01-01', purposes: ['indicative'], ...over,
});
const doc = (...entries: unknown[]) => ({ version: 'test-1', entries });

let dir: string;
function useFile(content: unknown) {
  const f = join(dir, `rates-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content));
  process.env.FX_OFFICIAL_RATES_FILE = f;
  __resetOfficialRatesForTests();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zv-official-'));
  delete process.env.FX_OFFICIAL_RATES_FILE;
  __resetOfficialRatesForTests();
  __resetEvidenceForTests();
  process.env.FEATURE_FX_ENABLED = 'true';
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.FX_OFFICIAL_RATES_FILE;
  __resetOfficialRatesForTests();
  __setFxStoreForTests(null);
  vi.restoreAllMocks();
});

describe('validateOfficialRates', () => {
  it('accepts a well-formed document', () => {
    const s = validateOfficialRates(doc(entry()));
    expect(s.status).toBe('LOADED');
    expect(s.entries[0]).toMatchObject({ base: 'USD', quote: 'AED', rate: '3.6725' });
  });
  it.each([
    ['missing version', { entries: [entry()] }],
    ['non-array entries', { version: 'v', entries: {} }],
    ['missing approver', doc(entry({ approved_by: '' }))],
    ['self-approval', doc(entry({ approved_by: 'finance-a' }))],
    ['float rate', doc(entry({ rate: 3.6725 }))],
    ['exponent rate', doc(entry({ rate: '3.6725e0' }))],
    ['zero rate', doc(entry({ rate: '0' }))],
    ['negative rate', doc(entry({ rate: '-1' }))],
    ['unsupported currency', doc(entry({ quote: 'XXX' }))],
    ['same currency', doc(entry({ quote: 'USD' }))],
    ['bad date', doc(entry({ effective_from: '01/12/2026' }))],
    ['expiry before start', doc(entry({ expires_at: '2026-11-01' }))],
    ['empty purposes', doc(entry({ purposes: [] }))],
    ['unknown purpose', doc(entry({ purposes: ['settlement'] }))],
    ['duplicate id', doc(entry(), entry({ base: 'EUR', effective_from: '2027-02-01', expires_at: '2027-03-01' }))],
    ['overlap', doc(entry(), entry({ id: 'OR-2', effective_from: '2026-12-15', expires_at: '2027-02-01' }))],
    ['overlap in reverse direction', doc(entry(), entry({ id: 'OR-2', base: 'AED', quote: 'USD', rate: '0.2723' }))],
  ])('rejects %s and uses no entry', (_name, d) => {
    const s = validateOfficialRates(d);
    expect(s.status).toBe('INVALID');
    expect(s.entries).toEqual([]);
    expect(s.errors.length).toBeGreaterThan(0);
  });
  it('allows adjacent, non-overlapping windows', () => {
    expect(validateOfficialRates(doc(entry(), entry({ id: 'OR-2', effective_from: '2027-01-01', expires_at: '2027-02-01' }))).status).toBe('LOADED');
  });
});

describe('officialRates() loading', () => {
  it('is NONE_CONFIGURED without a file', () => {
    expect(officialRates()).toMatchObject({ status: 'NONE_CONFIGURED', entries: [] });
  });
  it('is INVALID (and logs) for unreadable JSON', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    useFile('{not json');
    expect(officialRates().status).toBe('INVALID');
    expect(err).toHaveBeenCalled();
  });
  it('one bad entry invalidates the whole file', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useFile(doc(entry(), entry({ id: 'OR-2', base: 'EUR', approved_by: 'finance-a', proposed_by: 'finance-a' })));
    expect(officialRates().entries).toEqual([]);
  });
});

describe('findOfficialRate', () => {
  const state = validateOfficialRates(doc(entry()));
  it('matches direct, inverse, window and purpose', () => {
    expect(findOfficialRate('USD', 'AED', '2026-12-10', 'indicative', state)).toMatchObject({ inverse: false });
    const inv = findOfficialRate('AED', 'USD', '2026-12-10', 'indicative', state)!;
    expect(inv.inverse).toBe(true);
    expect(inv.rate.toString().startsWith('0.27229407760381211')).toBe(true);   // 1/3.6725, decimal not float
    expect(findOfficialRate('USD', 'AED', '2026-11-30', 'indicative', state)).toBeNull();
    expect(findOfficialRate('USD', 'AED', '2027-01-01', 'indicative', state)).toBeNull();   // expiry is exclusive
    expect(findOfficialRate('USD', 'AED', '2026-12-10', 'reporting', state)).toBeNull();
    expect(findOfficialRate('USD', 'EUR', '2026-12-10', 'indicative', state)).toBeNull();
  });
});

describe('convert() with official rates', () => {
  async function seeded() {
    const store = new MemoryFxStore();
    const body = '[{"date":"2026-12-22","base":"EUR","quote":"USD","rate":1.10},{"date":"2026-12-22","base":"EUR","quote":"AED","rate":4.04}]';
    const a = new FrankfurterAdapter({ fetchImpl: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch, sleep: async () => {} });
    await ingestLatest(a, store, { now: new Date('2026-12-22T17:00:00Z') });
    __setFxStoreForTests(store);
    return store;
  }
  const now = new Date('2026-12-23T09:00:00Z');

  it('without a file, a pegged pair is never labelled official', async () => {
    await seeded();
    const r = await convert(P, { amount: '100', from: 'USD', to: 'AED' }, { now });
    expect(r.method).not.toMatch(/OFFICIAL/);
    expect(r.rateType).not.toBe('OFFICIAL_FINANCE_APPROVED');
    expect(r.officialRate).toBeUndefined();
  });

  it('uses the approved rate with attribution; evidence names the entry, not amounts', async () => {
    await seeded();
    useFile(doc(entry()));
    const r = await convert(P, { amount: '100', from: 'USD', to: 'AED' }, { now });
    expect(r).toMatchObject({ method: 'OFFICIAL', result: '367.25', rateType: 'OFFICIAL_FINANCE_APPROVED', dataset: 'FINANCE_APPROVED', provider: 'TEST_FIXTURE', asOf: '2026-12-01', indicative: true, certified: false });
    expect(r.officialRate).toMatchObject({ id: 'OR-1', version: 'test-1', reference: 'fixture-ref', expires_at: '2027-01-01' });
    const ev = listMemoryEvidence({ type: 'fx.conversion.completed' })[0];
    expect(ev.metadata).toMatchObject({ official_rate_id: 'OR-1', method: 'OFFICIAL' });
    expect(JSON.stringify(ev.metadata)).not.toContain('367.25');
  });

  it('inverse direction is computed with decimals and half-even rounding', async () => {
    await seeded();
    useFile(doc(entry()));
    const r = await convert(P, { amount: '367.25', from: 'AED', to: 'USD' }, { now });
    expect(r).toMatchObject({ method: 'OFFICIAL_INVERSE', result: '100.00' });
  });

  it('falls back to the reference rate outside the purpose or window', async () => {
    await seeded();
    useFile(doc(entry({ purposes: ['billing_estimate'] })));
    const r = await convert(P, { amount: '100', from: 'USD', to: 'AED' }, { now });
    expect(r.method).not.toMatch(/OFFICIAL/);
  });

  it('an invalid file is ignored, never partially applied', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await seeded();
    useFile(doc(entry({ approved_by: 'finance-a' })));
    const r = await convert(P, { amount: '100', from: 'USD', to: 'AED' }, { now });
    expect(r.method).not.toMatch(/OFFICIAL/);
  });
});

describe('listMyConversions', () => {
  it("returns only the caller's own conversions, newest first, capped", async () => {
    const store = new MemoryFxStore();
    __setFxStoreForTests(store);
    await convert(P, { amount: '1', from: 'USD', to: 'USD' }, { now: new Date('2026-12-23T09:00:00Z') });
    await convert(P2, { amount: '2', from: 'USD', to: 'USD' }, { now: new Date('2026-12-23T09:01:00Z') });
    await convert(P, { amount: '3', from: 'USD', to: 'USD' }, { now: new Date('2026-12-23T09:02:00Z') });
    const mine = await listMyConversions(P, '10', store);
    expect(mine.map(r => r.amount)).toEqual(['3', '1']);
    expect(mine[0]).not.toHaveProperty('actor_id');
    expect(mine[0]).not.toHaveProperty('workspace_id');
    expect(await listMyConversions(P, '1', store)).toHaveLength(1);
    expect((await listMyConversions({ ...P, workspaceId: 'w2' }, undefined, store))).toEqual([]);
  });
  it('maps store failures to PROVIDER_UNAVAILABLE', async () => {
    const store = new MemoryFxStore();
    store.listConversions = async () => { throw new Error('db down'); };
    await expect(listMyConversions(P, 5, store)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
  it('conversionFromRow maps DB rows back to the result shape', () => {
    const c = conversionFromRow({
      conversion_id: 'c1', workspace_id: 'w1', actor_id: 'u1', created_at: '2026-12-23T09:00:00Z', purpose: 'indicative',
      amount: '1.00', from_currency: 'USD', to_currency: 'AED', rate_decimal: '3.6725', raw_result: '3.6725', result: '3.67',
      method: 'OFFICIAL', snapshot_ids: [], batch_id: null, freshness: 'FRESH', policy_version: 'p', rounding: 'HALF_EVEN',
      warnings: [], official_rate_ref: { id: 'OR-1' },
    } as any);
    expect(c).toMatchObject({ from: 'USD', to: 'AED', result: '3.67', result_exponent: 2, method: 'OFFICIAL' });
    expect(c.officialRate?.id).toBe('OR-1');
  });
  it('conversionFromRow reads exact ::text columns and refuses floats (PostgREST NUMERIC → JSON number)', () => {
    const base = {
      conversion_id: 'c2', workspace_id: 'w1', actor_id: 'u1', created_at: '2026-12-23T09:00:00Z', purpose: 'indicative',
      from_currency: 'USD', to_currency: 'KWD', raw_result: '0.307456789012345678901', method: 'DIRECT', snapshot_ids: [], batch_id: null,
      freshness: 'FRESH', policy_version: 'p', rounding: 'HALF_EVEN',
    };
    // What PostgREST returns: the float columns AND the exact text aliases.
    const c = conversionFromRow({
      ...base, amount: 999999999999999.9, amount_text: '999999999999999.900000000000',
      rate_decimal: 0.3074567890123457, rate_decimal_text: '0.307456789012345678',
      result: 307456789012345.7, result_text: '307456789012345.678901000000',
    } as any);
    expect(c.amount).toBe('999999999999999.9');
    expect(c.rate).toBe('0.307456789012345678');
    expect(c.result).toBe('307456789012345.679');        // KWD has 3 decimals
    expect(() => conversionFromRow({ ...base, amount: 1.5, rate_decimal: '1', result: '1' } as any)).toThrow(/floating-point/);
  });
});
