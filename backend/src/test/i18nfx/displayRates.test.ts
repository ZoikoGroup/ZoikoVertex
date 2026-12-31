import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { displayRates } from '../../domains/fx/displayRates';
import { D } from '../../domains/fx/money';

const NOW = new Date('2026-12-23T09:00:00Z');

async function load(rows: unknown[], date = '2026-12-22') {
  const store = new MemoryFxStore();
  await ingestLatest(new FrankfurterAdapter({ fetchImpl: (async () => new Response(JSON.stringify(rows), { status: 200 })) as unknown as typeof fetch, sleep: async () => {} }), store, { now: new Date(`${date}T17:00:00Z`) });
  __setFxStoreForTests(store);
  return store;
}
const row = (quote: string, rate: number, date = '2026-12-22') => ({ date, base: 'EUR', quote, rate });

beforeEach(() => { process.env.FEATURE_FX_ENABLED = 'true'; delete process.env.FX_OFFICIAL_RATES_FILE; });
afterEach(() => { __setFxStoreForTests(null); });

describe('GET /fx/display-rates (displayRates)', () => {
  it('returns one indicative rate per source currency, with source, date and status', async () => {
    await load([row('USD', 1.1), row('INR', 90), row('GBP', 0.88)]);
    const r = await displayRates({ to: 'EUR', from: 'USD,INR,EUR' }, { now: NOW });
    expect(r).toMatchObject({ to: 'EUR', to_exponent: 2, purpose: 'display', provider: 'FRANKFURTER', effective_date: '2026-12-22',
      indicative: true, certified: false, live_rates: false, freshness: 'FRESH' });
    expect(r.rates.EUR).toMatchObject({ rate: '1', method: 'SAME_CURRENCY', status: 'INDICATIVE' });
    expect(r.rates.USD.method).toBe('INVERSE');
    expect(new D(r.rates.USD.rate).times('1.1').toDecimalPlaces(12).toString()).toBe('1');
    expect(r.rates.INR).toMatchObject({ method: 'INVERSE', observed_on: '2026-12-22', status: 'INDICATIVE' });
    expect(r.warnings).toEqual(expect.arrayContaining(['POLICY_NOT_APPROVED']));
  });

  it('computes cross rates from one batch and lists what it cannot convert instead of guessing', async () => {
    await load([row('USD', 1.1), row('GBP', 0.88)]);
    const r = await displayRates({ to: 'GBP', from: 'USD,GHS' }, { now: NOW });
    expect(r.rates.USD.method).toBe('CROSS');
    expect(new D(r.rates.USD.rate).toDecimalPlaces(10).toString()).toBe(new D('0.88').dividedBy('1.1').toDecimalPlaces(10).toString());
    expect(r.rates.GHS).toBeUndefined();
    expect(r.unavailable.GHS).toBe('PAIR_NOT_IN_SNAPSHOT');
  });

  it('refuses a pair whose legs were observed on different dates', async () => {
    await load([row('USD', 1.1, '2026-12-22'), row('GBP', 0.88, '2026-12-19')]);
    const r = await displayRates({ to: 'GBP', from: 'USD' }, { now: NOW });
    expect(r.rates.USD).toBeUndefined();
    expect(r.unavailable.USD).toBe('MIXED_OBSERVATION_DATES');
  });

  describe('pairs whose latest quotes were observed on different dates', () => {
    const adapterFor = (rows: unknown[]) => new FrankfurterAdapter({ fetchImpl: (async () => new Response(JSON.stringify(rows), { status: 200 })) as unknown as typeof fetch, sleep: async () => {} });
    async function two(earlier: unknown[], earlierDate: string, latest: unknown[]) {
      const store = new MemoryFxStore();
      await ingestLatest(adapterFor(earlier), store, { now: new Date(`${earlierDate}T17:00:00Z`) });
      await ingestLatest(adapterFor(latest), store, { now: new Date('2026-12-22T17:00:00Z') });
      __setFxStoreForTests(store);
    }

    it('use the most recent earlier batch where both quotes share one date, labelled with that date (never mixed)', async () => {
      await two([row('USD', 1.09, '2026-12-21'), row('GBP', 0.87, '2026-12-21')], '2026-12-21',
                [row('USD', 1.1, '2026-12-22'), row('GBP', 0.88, '2026-12-21')]);   // latest: USD 22nd, GBP 21st → mixed
      const r = await displayRates({ to: 'GBP', from: 'USD' }, { now: NOW });
      expect(r.unavailable.USD).toBeUndefined();
      expect(r.rates.USD).toMatchObject({ method: 'CROSS', observed_on: '2026-12-21', status: 'INDICATIVE' });
      // Independent reference: both legs from the 21st only (0.87 / 1.09), not 0.88 / 1.1 or a mix.
      expect(new D(r.rates.USD.rate).toDecimalPlaces(12).toString()).toBe(new D('0.87').dividedBy('1.09').toDecimalPlaces(12).toString());
      expect(r.warnings).toContain('RATE_FROM_EARLIER_CONSISTENT_DATE');
    });

    it('stay unavailable when the earlier batch mixes dates too', async () => {
      await two([row('USD', 1.09, '2026-12-21'), row('GBP', 0.87, '2026-12-20')], '2026-12-21',
                [row('USD', 1.1, '2026-12-22'), row('GBP', 0.88, '2026-12-21')]);
      const r = await displayRates({ to: 'GBP', from: 'USD' }, { now: NOW });
      expect(r.rates.USD).toBeUndefined();
      expect(r.unavailable.USD).toBe('MIXED_OBSERVATION_DATES');
    });

    it('stay unavailable when the only same-date batch is hard-stale', async () => {
      await two([row('USD', 1.09, '2026-12-10'), row('GBP', 0.87, '2026-12-10')], '2026-12-10',
                [row('USD', 1.1, '2026-12-22'), row('GBP', 0.88, '2026-12-21')]);
      const r = await displayRates({ to: 'GBP', from: 'USD' }, { now: NOW });
      expect(r.unavailable.USD).toBe('MIXED_OBSERVATION_DATES');
    });

    it('leave consistent pairs of the latest batch untouched (no earlier rate used)', async () => {
      await two([row('USD', 1.09, '2026-12-21'), row('INR', 89, '2026-12-21')], '2026-12-21',
                [row('USD', 1.1, '2026-12-22'), row('INR', 90, '2026-12-22'), row('GBP', 0.88, '2026-12-21')]);
      const r = await displayRates({ to: 'INR', from: 'USD' }, { now: NOW });
      expect(r.rates.USD.observed_on).toBe('2026-12-22');
      expect(new D(r.rates.USD.rate).toDecimalPlaces(10).toString()).toBe(new D('90').dividedBy('1.1').toDecimalPlaces(10).toString());
      expect(r.warnings).not.toContain('RATE_FROM_EARLIER_CONSISTENT_DATE');
    });
  });

  it('previous-day ingestion fetches the provider\'s own data for that date and reports failures without throwing', async () => {
    const { ingestPreviousDays } = await import('../../domains/fx/ingestion');
    const urls: string[] = [];
    const store = new MemoryFxStore();
    const a = new FrankfurterAdapter({ fetchImpl: (async (u: string) => { urls.push(u); return new Response(JSON.stringify([row('USD', 1.09, '2026-12-21')]), { status: 200 }); }) as unknown as typeof fetch, sleep: async () => {} });
    const out = await ingestPreviousDays(a, store, { days: 1, now: new Date('2026-12-22T17:00:00Z') });
    expect(out).toEqual([{ date: '2026-12-21', status: 'INSERTED' }]);
    expect(new URL(urls[0]).searchParams.get('date')).toBe('2026-12-21');
    const bad = new FrankfurterAdapter({ fetchImpl: (async () => new Response('{}', { status: 400 })) as unknown as typeof fetch, sleep: async () => {} });
    const out2 = await ingestPreviousDays(bad, store, { days: 1, now: new Date('2026-12-22T17:00:00Z') });
    expect(out2[0]).toMatchObject({ date: '2026-12-21', status: 'FAILED' });
  });

  it('judges an older quote by its own date', async () => {
    await load([row('USD', 1.1, '2026-12-22'), row('GBP', 0.88, '2026-12-15')]);
    const r = await displayRates({ to: 'GBP', from: 'EUR,USD' }, { now: NOW });
    expect(r.unavailable.EUR).toBe('RATE_STALE');
  });

  it('refuses everything when the batch is hard-stale (show original amounts only)', async () => {
    await load([row('USD', 1.1, '2026-12-10')], '2026-12-10');
    await expect(displayRates({ to: 'EUR', from: 'USD' }, { now: NOW })).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
  });

  it('validates input', async () => {
    await load([row('USD', 1.1)]);
    await expect(displayRates({ to: 'XXX' }, { now: NOW })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: { to: 'unsupported_currency' } });
    await expect(displayRates({ to: 'EUR', from: 'usd;drop' }, { now: NOW })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(displayRates({ to: 'EUR', from: Array(41).fill('USD').map((c, i) => (i ? `U${String(i).padStart(2, '0')}` : c)).join(',') }, { now: NOW }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('writes nothing: no conversion record is stored', async () => {
    const store = await load([row('USD', 1.1)]);
    await displayRates({ to: 'EUR' }, { now: NOW });
    expect(await store.listConversions('w1', 50)).toEqual([]);
  });
});
