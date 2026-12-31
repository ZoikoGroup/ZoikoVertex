import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { nativeTotals } from '../../domains/fx/nativeTotals';

const rows = [
  { cur: 'USD', budget: '100.10', spend: 0.2 },
  { cur: 'USD', budget: 200.2, spend: '0.1' },
  { cur: 'INR', budget: '5000', spend: '1234.56' },
  { cur: null, budget: '1', spend: null },
  { cur: 'usd', budget: 'not-a-number', spend: '0' },
];

describe('nativeTotals', () => {
  it('groups by currency and never adds across currencies', () => {
    const r = nativeTotals(rows, x => x.cur, { budget: x => x.budget, spend: x => x.spend }, { defaultCurrency: 'USD' });
    expect(r.currencies).toEqual(['INR', 'USD']);
    expect(r.mixed_currency).toBe(true);
    const usd = r.by_currency.find(g => g.currency === 'USD')!;
    const inr = r.by_currency.find(g => g.currency === 'INR')!;
    // Exact decimal: 0.2 + 0.1 = 0.3 (float would give 0.30000000000000004)
    expect(usd.sums.spend).toBe('0.3');
    expect(usd.sums.budget).toBe('301.3');
    expect(usd.count).toBe(4);
    expect(inr.sums).toEqual({ budget: '5000', spend: '1234.56' });
    expect(r.currency_defaulted).toBe(1);
    expect(r.invalid_values).toBe(1);
  });

  it('single currency is not mixed; rows without currency are skipped when no default', () => {
    const r = nativeTotals(rows.slice(0, 2).concat([rows[3]]), x => x.cur, { spend: x => x.spend });
    expect(r.mixed_currency).toBe(false);
    expect(r.by_currency).toEqual([{ currency: 'USD', count: 2, sums: { spend: '0.3' } }]);
  });

  it('campaign stats and insights expose per-currency money (static wiring check)', () => {
    const v2 = readFileSync(join(__dirname, '../../domains/campaigns/campaignsV2Controller.ts'), 'utf8');
    expect(v2).toMatch(/select\('status, risk_tier, budget_total, budget_currency, spend_recorded, end_at'\)/);
    expect(v2).toMatch(/data: \{ \.\.\.stats, money \}/);
    const ads = readFileSync(join(__dirname, '../../domains/campaigns/adsController.ts'), 'utf8');
    expect(ads).toMatch(/spend_recorded, budget_currency(, meta_campaign_id)?'\)/);
    expect(ads).toMatch(/boost_spend_by_currency/);
  });
});
