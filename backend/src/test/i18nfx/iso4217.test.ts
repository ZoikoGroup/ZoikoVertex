/**
 * ISO 4217 display-currency registry (generated from the archived official List One XML).
 * Independent checks: the generated data is re-derived from the XML here, the Finance-scoped
 * Release 1 catalogue must agree with ISO minor units, and display paths accept every current
 * fiat code while Finance paths stay on Release 1.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ISO4217_PUBLISHED, ISO4217_ROWS, ISO4217_SOURCE_SHA256 } from '../../domains/fx/iso4217.data';
import { allIsoCodes, displayCurrencies, getDisplayCurrency } from '../../domains/fx/iso4217';
import { getCurrency, listCurrencies } from '../../domains/fx/currencyCatalog';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { displayRates } from '../../domains/fx/displayRates';
import { displayCurrencyCatalog } from '../../domains/fx/fxService';
import { D } from '../../domains/fx/money';
import { createHash } from 'crypto';

const XML_PATH = join(__dirname, '../../../../docs/i18n-fx/reference', `iso4217-list-one-${ISO4217_PUBLISHED}.xml`);
const NOW = new Date('2026-12-23T09:00:00Z');
const row = (quote: string, rate: number | string, date = '2026-12-22') => ({ date, base: 'EUR', quote, rate });

async function load(rows: unknown[], date = '2026-12-22') {
  const store = new MemoryFxStore();
  // Raw JSON text so long decimals are not rounded by JSON.stringify.
  const body = '[' + rows.map(r => { const x = r as { date: string; base: string; quote: string; rate: number | string };
    return `{"date":"${x.date}","base":"${x.base}","quote":"${x.quote}","rate":${x.rate}}`; }).join(',') + ']';
  let requested = '';
  const fetchImpl = (async (url: string) => { requested = String(url); return new Response(body, { status: 200 }); }) as unknown as typeof fetch;
  const outcome = await ingestLatest(new FrankfurterAdapter({ fetchImpl, sleep: async () => {} }), store, { now: new Date(`${date}T17:00:00Z`) });
  __setFxStoreForTests(store);
  return { store, outcome, requested };
}

beforeEach(() => { process.env.FEATURE_FX_ENABLED = 'true'; delete process.env.FX_OFFICIAL_RATES_FILE; });
afterEach(() => { __setFxStoreForTests(null); });

describe('ISO 4217 registry data', () => {
  it('is exactly what the archived official XML says (re-derived independently)', () => {
    const xml = readFileSync(XML_PATH);
    expect(createHash('sha256').update(xml).digest('hex')).toBe(ISO4217_SOURCE_SHA256);
    const text = xml.toString('utf8');
    const fromXml = new Map<string, { numeric: string; units: string; fund: boolean }>();
    for (const m of text.matchAll(/<CcyNtry>([\s\S]*?)<\/CcyNtry>/g)) {
      const code = /<Ccy>([A-Z]{3})<\/Ccy>/.exec(m[1])?.[1];
      if (!code) continue;
      fromXml.set(code, {
        numeric: /<CcyNbr>(\d{3})<\/CcyNbr>/.exec(m[1])![1],
        units: /<CcyMnrUnts>([^<]+)<\/CcyMnrUnts>/.exec(m[1])![1],
        fund: /IsFund="true"/.test(m[1]),
      });
    }
    expect(ISO4217_ROWS.length).toBe(fromXml.size);
    for (const r of ISO4217_ROWS) {
      const x = fromXml.get(r.code)!;
      expect(x, r.code).toBeDefined();
      expect(r.numeric).toBe(x.numeric);
      expect(r.exponent).toBe(x.units === 'N.A.' ? null : Number(x.units));
      expect(r.kind).toBe(x.fund ? 'fund' : x.units === 'N.A.' ? 'special' : 'fiat');
    }
  });

  it('agrees with the Finance-scoped Release 1 catalogue on every minor unit and numeric code', () => {
    for (const c of listCurrencies()) {
      const iso = getDisplayCurrency(c.code);
      expect(iso, c.code).toBeDefined();
      expect(iso!.exponent).toBe(c.exponent);
      expect(iso!.numeric).toBe(c.numeric);
    }
  });

  it('offers only current fiat currencies, with ISO zero- and three-decimal minor units', () => {
    const codes = displayCurrencies().map(c => c.code);
    expect(codes.length).toBe(ISO4217_ROWS.filter(r => r.kind === 'fiat').length);
    for (const c of ['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XOF']) expect(getDisplayCurrency(c)!.exponent, c).toBe(0);
    for (const c of ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']) expect(getDisplayCurrency(c)!.exponent, c).toBe(3);
    // Funds, metals, SDR, test/no-currency codes, provider aliases and lower case are refused.
    for (const c of ['BOV', 'CLF', 'USN', 'XAU', 'XAG', 'XDR', 'XTS', 'XXX', 'CNH', 'GGP', 'usd', 'US', 1]) {
      expect(getDisplayCurrency(c), String(c)).toBeUndefined();
    }
    expect(allIsoCodes()).toEqual(expect.arrayContaining(['XAU', 'BOV', 'USD']));
  });

  it('leaves the Finance catalogue unchanged (campaign spend, budget tiers, conversion records)', () => {
    expect(getCurrency('ISK')).toBeUndefined();     // display-only currency
    expect(getCurrency('KWD')!.exponent).toBe(3);
    expect(listCurrencies().length).toBe(32);
  });
});

describe('display paths with the full ISO set', () => {
  it('ingestion fetches every published quote (no list: one unknown code makes Frankfurter answer 422), keeps only ISO fiat codes, reports only Release 1 gaps', async () => {
    const { outcome, requested } = await load([row('USD', 1.1), row('ISK', 150.2), row('CNH', 7.9), row('XAU', 0.0004)]);
    const u = new URL(requested);
    expect(u.searchParams.has('quotes')).toBe(false);       // nothing the provider could reject
    expect(u.searchParams.get('base')).toBe('EUR');
    expect(outcome.accepted).toBe(2);                       // USD + ISK; CNH (offshore, not ISO) and XAU (metal) dropped
    expect(outcome.missing).not.toContain('ISK');
    expect(outcome.missing).not.toContain('VND');          // not Release 1: absence is not an alarm
    expect(outcome.missing).toContain('GBP');              // Release 1 gap is still reported
  });

  it('the Frankfurter adapter still sends an explicit quotes list when one is given', async () => {
    let url = '';
    const a = new FrankfurterAdapter({ fetchImpl: (async (u: string) => { url = u; return new Response(JSON.stringify([{ date: '2026-12-24', base: 'EUR', quote: 'USD', rate: 1.1 }]), { status: 200 }); }) as any, sleep: async () => {} });
    await a.fetchBatch({ base: 'EUR', quotes: ['USD', 'GBP'] });
    expect(new URL(url).searchParams.get('quotes')).toBe('USD,GBP');
  });

  it('converts into a display-only currency with ISO precision, never storing anything', async () => {
    await load([row('USD', '1.0688'), row('ISK', '149.3'), row('KWD', '0.32861')]);
    const r = await displayRates({ to: 'ISK', from: 'USD,KWD' }, { now: NOW });
    expect(r).toMatchObject({ to: 'ISK', to_exponent: 0, indicative: true, certified: false, live_rates: false });
    expect(r.rates.USD.method).toBe('CROSS');
    // Independent reference: ISK per USD = 149.3 / 1.0688.
    expect(new D(r.rates.USD.rate).toDecimalPlaces(8).toString()).toBe(new D('149.3').dividedBy('1.0688').toDecimalPlaces(8).toString());
    const k = await displayRates({ to: 'KWD', from: 'USD' }, { now: NOW });
    expect(k.to_exponent).toBe(3);
  });

  it('reports a chosen currency without a quote as unavailable instead of guessing', async () => {
    await load([row('USD', 1.1)]);
    const r = await displayRates({ to: 'MNT', from: 'USD,EUR' }, { now: NOW });
    expect(r.rates).toEqual({});
    expect(r.unavailable).toEqual({ USD: 'PAIR_NOT_IN_SNAPSHOT', EUR: 'PAIR_NOT_IN_SNAPSHOT' });
  });

  it('refuses non-fiat display targets', async () => {
    await load([row('USD', 1.1)]);
    await expect(displayRates({ to: 'XAU' }, { now: NOW })).rejects.toMatchObject({ fields: { to: 'unsupported_currency' } });
    await expect(displayRates({ to: 'BOV' }, { now: NOW })).rejects.toMatchObject({ fields: { to: 'unsupported_currency' } });
  });

  it('capabilities catalogue lists every fiat currency and which ones have a reference rate', async () => {
    const { store } = await load([row('USD', 1.1), row('ISK', 149.3)]);
    const cat = await displayCurrencyCatalog({ now: NOW, store });
    expect(cat.currencies.length).toBe(displayCurrencies().length);
    const by = Object.fromEntries(cat.currencies.map(c => [c.code, c]));
    expect(by.EUR.reference_rate).toBe(true);
    expect(by.ISK).toMatchObject({ reference_rate: true, finance_catalog: false, exponent: 0 });
    expect(by.MNT.reference_rate).toBe(false);
    expect(by.USD.finance_catalog).toBe(true);
    expect(cat.reference_rate_date).toBe('2026-12-22');
    expect(cat.live_rates).toBe(false);
  });
});
