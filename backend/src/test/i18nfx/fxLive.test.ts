/**
 * Live Frankfurter verification (opt-in: I18NFX_LIVE_FX=1). Free API, no key.
 * Checks real catalogue coverage, latest + historical ingestion, weekend
 * carry-forward, and that our EUR-cross arithmetic agrees with the provider's
 * own USD-based rate within its published precision (~5 significant figures).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import Decimal from 'decimal.js';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { convert, defaultPolicy } from '../../domains/fx/fxService';
import { enabledCodes } from '../../domains/fx/currencyCatalog';
import type { Principal } from '../../shared/i18nfx/permissions';

const live = process.env.I18NFX_LIVE_FX === '1';
const P: Principal = { userId: 'u', workspaceId: 'w', orgId: null, role: 'CREATOR', isSuperadmin: false };
const BASE = 'https://api.frankfurter.dev';

describe.skipIf(!live)('live Frankfurter', () => {
  const store = new MemoryFxStore();
  const adapter = new FrankfurterAdapter({});
  beforeAll(() => { process.env.FEATURE_FX_ENABLED = 'true'; __setFxStoreForTests(store); });

  it('covers every Release 1 currency', async () => {
    const res = await fetch(`${BASE}/v2/currencies`);
    const body: any = await res.json();
    const codes = new Set((Array.isArray(body) ? body : Object.values(body)).map((c: any) => c.iso_code ?? c.code ?? c));
    const missing = enabledCodes().filter(c => !codes.has(c));
    console.log(`[fx-live] provider currencies=${codes.size}; R1=${enabledCodes().length}; missing=${missing.join(',') || 'none'}`);
    expect(missing).toEqual([]);
  }, 30_000);

  it('ingests the latest daily batch with all currencies', async () => {
    const out = await ingestLatest(adapter, store);
    const b = await store.findCurrentBatch('FRANKFURTER', 'BLENDED', 'EUR', out.effective_date);
    console.log(`[fx-live] latest ${out.status} effective=${out.effective_date} quotes=${b?.quotes.length} missing=${b?.missing_currencies.join(',') || 'none'}`);
    expect(b?.missing_currencies ?? []).toEqual([]);
  }, 60_000);

  it('historical date: ingests and converts as of that date; weekend carries forward', async () => {
    const hist = await ingestLatest(adapter, store, { date: '2024-01-15' });
    expect(hist.effective_date).toBe('2024-01-15');
    const r = await convert(P, { amount: '1000', from: 'USD', to: 'JPY', purpose: 'indicative', as_of: '2024-01-15' }, { store });
    expect(r.asOf).toBe('2024-01-15');
    expect(r.method).toBe('CROSS');
    expect(r.freshness).toBe('HISTORICAL');
    // Independent check: provider's own USD→JPY rate for that day.
    const direct: any = await (await fetch(`${BASE}/v2/rates?base=USD&quotes=JPY&date=2024-01-15`)).json();
    const row = Array.isArray(direct) ? direct[0] : direct;
    const providerRate = new Decimal(String(row.rate ?? row.rates?.JPY));
    const rel = new Decimal(r.rate).minus(providerRate).abs().div(providerRate);
    console.log(`[fx-live] 2024-01-15 USD->JPY ours=${r.rate} provider-direct=${providerRate} rel.diff=${rel.toSignificantDigits(3)} result=${r.result}`);
    expect(rel.lt('0.0002')).toBe(true);   // within provider's ~5-significant-figure rounding

    // Finding: the BLENDED dataset labels a batch for every calendar day (weekends too),
    // blending each source's latest observation up to that day.
    const sat = await ingestLatest(adapter, store, { date: '2024-01-13' });
    console.log(`[fx-live] BLENDED requested 2024-01-13 → effective ${sat.effective_date}`);
    expect(sat.effective_date).toBe('2024-01-13');

    // Single official source (ECB): no weekend publication → carry-forward is flagged.
    const ecbStore = new MemoryFxStore();
    const ecb = new FrankfurterAdapter({ dataset: 'ECB' });
    const fri = await ingestLatest(ecb, ecbStore, { date: '2024-01-13' });
    console.log(`[fx-live] ECB requested 2024-01-13 → effective ${fri.effective_date}; missing in ECB=${fri.missing.join(',')}`);
    expect(fri.effective_date).toBe('2024-01-12');
    const policy = { ...defaultPolicy(), rate_source_order: [{ provider: 'FRANKFURTER', dataset: 'ECB' }] };
    const sunday = await convert(P, { amount: '1', from: 'EUR', to: 'USD', purpose: 'indicative', as_of: '2024-01-14' }, { store: ecbStore, policy });
    expect(sunday.asOf).toBe('2024-01-12');
    expect(sunday.warnings).toContain('CARRIED_FORWARD_FROM_EARLIER_DATE');
    expect(sunday.result).toBe('1.09');   // ECB 2024-01-12 EUR/USD 1.0942 → 2 dp HALF_EVEN
  }, 60_000);
});
