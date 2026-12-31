/**
 * Live matrix (opt-in: I18NFX_LIVE_FX=1): every Release 1 currency, the latest
 * batch and three historical dates, converted through our own EUR-cross path
 * and compared with the provider's direct USD-based rate. Also checks minor
 * unit rounding per currency exponent and that pegged currencies equal their
 * official peg. Free API, no key; ~5 requests.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import Decimal from 'decimal.js';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { convert } from '../../domains/fx/fxService';
import { listCurrencies } from '../../domains/fx/currencyCatalog';
import type { Principal } from '../../shared/i18nfx/permissions';

const live = process.env.I18NFX_LIVE_FX === '1';
const P: Principal = { userId: 'u', workspaceId: 'w', orgId: null, role: 'CREATOR', isSuperadmin: false };
const BASE = 'https://api.frankfurter.dev';
const DATES = ['2024-01-15', '2025-06-30', '2026-06-30'];
// Official pegs against USD (published by the issuing central banks).
const USD_PEGS: Record<string, string> = { AED: '3.6725', SAR: '3.75', BHD: '0.376', OMR: '0.3845' };

describe.skipIf(!live)('live FX matrix: 32 currencies × latest + 3 historical dates', () => {
  const store = new MemoryFxStore();
  const adapter = new FrankfurterAdapter({});
  const codes = listCurrencies().map(c => c.code);
  const exp = Object.fromEntries(listCurrencies().map(c => [c.code, c.exponent]));
  beforeAll(() => { process.env.FEATURE_FX_ENABLED = 'true'; __setFxStoreForTests(store); });

  it.each([...DATES, 'latest'])('%s: every currency converts and agrees with the provider', async (date) => {
    const ing = await ingestLatest(adapter, store, date === 'latest' ? {} : { date });
    expect(ing.missing).toEqual([]);
    const asOf = ing.effective_date;
    const qs = codes.filter(c => c !== 'USD').join(',');
    const direct: any[] = await (await fetch(`${BASE}/v2/rates?base=USD&quotes=${qs}&date=${asOf}`)).json();
    const provider = new Map(direct.map(r => [r.quote, new Decimal(String(r.rate))]));
    let worst = new Decimal(0); let worstCode = '';
    for (const to of codes.filter(c => c !== 'USD')) {
      const r = await convert(P, { amount: '1000', from: 'USD', to, purpose: 'indicative', as_of: asOf }, { store });
      expect(r.asOf).toBe(asOf);
      // Result is rounded to the currency's minor unit (JPY/KRW/XAF 0, KWD/BHD/OMR 3, others 2).
      const dp = (r.result.split('.')[1] ?? '').length;
      expect(dp).toBe(exp[to]);
      const want = provider.get(to);
      expect(want, `provider has ${to} on ${asOf}`).toBeDefined();
      const rel = new Decimal(r.rate).minus(want!).abs().div(want!);
      if (rel.gt(worst)) { worst = rel; worstCode = to; }
      expect(rel.lt('0.0002'), `${to} ours=${r.rate} provider=${want}`).toBe(true);
      if (USD_PEGS[to]) expect(new Decimal(r.rate).minus(USD_PEGS[to]).abs().div(USD_PEGS[to]).lt('0.0002')).toBe(true);
    }
    console.log(`[fx-matrix] ${date} → effective ${asOf}: 31 pairs OK; worst rel.diff ${worst.toSignificantDigits(3)} (${worstCode})`);
  }, 120_000);
});
