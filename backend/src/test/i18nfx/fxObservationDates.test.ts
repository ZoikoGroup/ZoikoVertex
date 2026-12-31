/**
 * Spec §10/§11: a blended daily batch can carry quotes observed on earlier
 * days than the batch date. A conversion is as old as the quotes it uses, and
 * a cross never combines quotes from different observation dates.
 * Provider responses are stubbed; no network or DB.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { convert, observationDateOf } from '../../domains/fx/fxService';
import { __resetEvidenceForTests } from '../../shared/i18nfx/evidence';
import type { Principal } from '../../shared/i18nfx/permissions';

const P: Principal = { userId: 'u1', workspaceId: 'w1', orgId: null, role: 'CREATOR', isSuperadmin: false };

async function load(rows: unknown[]) {
  const store = new MemoryFxStore();
  await ingestLatest(new FrankfurterAdapter({ fetchImpl: (async () => new Response(JSON.stringify(rows), { status: 200 })) as unknown as typeof fetch, sleep: async () => {} }), store, { now: new Date('2026-12-22T17:00:00Z') });
  __setFxStoreForTests(store);
}

beforeEach(() => { __resetEvidenceForTests(); process.env.FEATURE_FX_ENABLED = 'true'; delete process.env.FX_OFFICIAL_RATES_FILE; });
afterEach(() => { __setFxStoreForTests(null); });

describe('observation dates', () => {
  it('parses the date from provider_observation_id, with a safe fallback', () => {
    expect(observationDateOf({ provider_observation_id: 'FRANKFURTER|BLENDED|EUR|GBP|2026-12-19' }, '2026-12-22')).toBe('2026-12-19');
    expect(observationDateOf({ provider_observation_id: 'garbage' }, '2026-12-22')).toBe('2026-12-22');
    expect(observationDateOf({}, '2026-12-22')).toBe('2026-12-22');
  });

  it('same-date quotes: unchanged behaviour (as_of = batch date, no warning)', async () => {
    await load([{ date: '2026-12-22', base: 'EUR', quote: 'USD', rate: 1.10 }, { date: '2026-12-22', base: 'EUR', quote: 'GBP', rate: 0.88 }]);
    const r = await convert(P, { amount: '100', from: 'USD', to: 'GBP', purpose: 'indicative' }, { now: new Date('2026-12-23T09:00:00Z') });
    expect(r).toMatchObject({ method: 'CROSS', asOf: '2026-12-22', freshness: 'FRESH' });
    expect(r.warnings).not.toContain('QUOTE_OBSERVED_BEFORE_BATCH_DATE');
  });

  it('refuses a cross whose legs were observed on different dates', async () => {
    await load([{ date: '2026-12-22', base: 'EUR', quote: 'USD', rate: 1.10 }, { date: '2026-12-19', base: 'EUR', quote: 'GBP', rate: 0.88 }]);
    await expect(convert(P, { amount: '100', from: 'USD', to: 'GBP', purpose: 'indicative' }, { now: new Date('2026-12-23T09:00:00Z') }))
      .rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE', details: { reason: 'MIXED_OBSERVATION_DATES', observation_dates: ['2026-12-19', '2026-12-22'] } });
  });

  it('a direct rate from an older quote is labelled with its own date and judged fresh or not by it', async () => {
    await load([{ date: '2026-12-22', base: 'EUR', quote: 'USD', rate: 1.10 }, { date: '2026-12-15', base: 'EUR', quote: 'GBP', rate: 0.88 }]);
    // The batch date (22nd) is fresh, but the GBP quote is a week old: never labelled FRESH.
    await expect(convert(P, { amount: '100', from: 'EUR', to: 'GBP', purpose: 'indicative' }, { now: new Date('2026-12-23T09:00:00Z') }))
      .rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE', details: { last_effective_date: '2026-12-15' } });
    const ok = await convert(P, { amount: '100', from: 'EUR', to: 'USD', purpose: 'indicative' }, { now: new Date('2026-12-23T09:00:00Z') });
    expect(ok).toMatchObject({ asOf: '2026-12-22', freshness: 'FRESH' });
  });
});
