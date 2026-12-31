import { describe, it, expect, beforeEach } from 'vitest';
import { campaignSpendReport } from '../../domains/fx/spendReport';
import { MemoryFxStore } from '../../domains/fx/store';
import type { FxBatch } from '../../domains/fx/types';

function batch(date: string, rates: Record<string, string>): FxBatch {
  return {
    batch_id: `b-${date}`, provider: 'FRANKFURTER', dataset: 'BLENDED', rate_type: 'DAILY_REFERENCE_BLENDED', base: 'EUR',
    effective_date: date, retrieved_at: `${date}T17:00:00Z`, status: 'ACCEPTED', checksum: date, catalog_version: 'c',
    missing_currencies: [], superseded_by: null, supersedes_id: null,
    quotes: Object.entries(rates).map(([quote, rate], i) => ({ snapshot_id: `s${i}`, quote, rate, status: 'ACCEPTED', observation_date: date })),
  } as unknown as FxBatch;
}

const rows = [
  { budget_currency: 'USD', spend_recorded: '110', budget_total: '1000' },
  { budget_currency: 'INR', spend_recorded: '9000', budget_total: '90000' },
  { budget_currency: 'GHS', spend_recorded: '50', budget_total: '500' },
];
const now = new Date('2026-12-23T18:00:00Z');

describe('campaign spend report', () => {
  let store: MemoryFxStore;
  beforeEach(async () => {
    process.env.FEATURE_FX_ENABLED = 'true'; process.env.FEATURE_FX_REPORTING_ENABLED = 'true';
    store = new MemoryFxStore();
    await store.insertBatch(batch('2026-12-23', { USD: '1.1', INR: '90' }));   // GHS deliberately absent
  });

  it('normalises what it can, lists what it cannot, never guesses', async () => {
    const r = await campaignSpendReport(rows, { reporting_currency: 'EUR' }, { now, store });
    expect(r.native.by_currency.map(g => g.currency)).toEqual(['GHS', 'INR', 'USD']);
    expect(r.coverage.failed).toEqual([{ currency: 'GHS', reason: 'PAIR_NOT_IN_SNAPSHOT' }]);
    // spend 110/1.1 + 9000/90 = 200; budget 1000/1.1 + 90000/90 = 909.0909… + 1000
    expect(r.normalized).toEqual({ spend_recorded: '200.00', budget_allocated: '1909.09', complete: false });
    expect(r.warnings).toEqual(expect.arrayContaining(['INCOMPLETE_COVERAGE', 'POLICY_NOT_APPROVED', 'BLENDED_DAILY_REFERENCE']));
    expect(r.indicative).toBe(true); expect(r.certified).toBe(false);
    expect(r.roi.status).toBe('NOT_AVAILABLE');
  });

  it('refuses stale (non-fresh) rates for current reports', async () => {
    const later = new Date('2026-12-26T18:00:00Z');
    const r = await campaignSpendReport(rows.slice(0, 2), { reporting_currency: 'EUR' }, { now: later, store });
    expect(r.coverage.failed.map(f => f.currency)).toEqual(['INR', 'USD']);
    expect(r.normalized.complete).toBe(false);
  });

  it('is disabled unless FX_REPORTING is on, and validates input', async () => {
    await expect(campaignSpendReport(rows, { reporting_currency: 'XXX' }, { now, store })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    delete process.env.FEATURE_FX_REPORTING_ENABLED;
    await expect(campaignSpendReport(rows, { reporting_currency: 'EUR' }, { now, store })).rejects.toMatchObject({ code: 'FEATURE_DISABLED' });
  });
});
