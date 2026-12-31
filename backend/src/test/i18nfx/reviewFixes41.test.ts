import { describe, expect, it, beforeEach } from 'vitest';
import { withIdempotency, __resetIdempotencyForTests } from '../../shared/i18nfx/idempotency';
import { decodePlaceholders, findProtectedSpans } from '../../domains/localization/translation/protection';
import { campaignSpendReport } from '../../domains/fx/spendReport';
import { MemoryFxStore } from '../../domains/fx/store';
import { ingestLatest } from '../../domains/fx/ingestion';
import type { FxBatch } from '../../domains/fx/types';

describe('Section 41 engineering-review fixes', () => {
  beforeEach(() => {
    __resetIdempotencyForTests();
    process.env.FEATURE_FX_ENABLED = 'true';
    process.env.FEATURE_FX_REPORTING_ENABLED = 'true';
  });

  it('scopes idempotency by userId so another user in the same workspace cannot replay responses', async () => {
    let calls = 0;
    const run = (userId: string) =>
      withIdempotency({ workspaceId: 'ws-1', userId, route: 'POST /translations' }, 'same-key-1234', { text: 'hi' }, async () => {
        calls++;
        return { status: 200, body: { owner: userId, call: calls } };
      });

    const a1 = await run('user-a');
    const a2 = await run('user-a');
    const b1 = await run('user-b');
    expect(a1.replayed).toBe(false);
    expect(a2.replayed).toBe(true);
    expect(a2.body.owner).toBe('user-a');
    expect(b1.replayed).toBe(false);
    expect(b1.body.owner).toBe('user-b');
    expect(calls).toBe(2);
  });

  it('restores protected spans in a single pass so a literal "[2]" in span 0 is never re-replaced', () => {
    const spans = findProtectedSpans('Use {{a}} and {{b}}', []);
    const fakeSpans = [
      { ...spans[0], value: 'val[2]' },
      { ...spans[1], value: 'SECOND' },
    ];
    const decoded = decodePlaceholders('Result: [1] then [2]', fakeSpans);
    expect(decoded).toEqual({ ok: true, text: 'Result: val[2] then SECOND' });
  });

  it('rejects calendar-rollover as_of dates (e.g. 2026-02-31) in campaignSpendReport', async () => {
    const store = new MemoryFxStore();
    await expect(
      campaignSpendReport([{ budget_currency: 'USD', spend_recorded: '10', budget_total: '20' }], { reporting_currency: 'EUR', as_of: '2026-02-31' }, { store, now: new Date('2026-06-01T00:00:00Z') }),
    ).rejects.toThrow();
  });

  it('refuses mixed observation dates in campaignSpendReport', async () => {
    const store = new MemoryFxStore();
    const batch: FxBatch = {
      batch_id: 'b-mixed', provider: 'FRANKFURTER', dataset: 'BLENDED', rate_type: 'DAILY_REFERENCE_BLENDED',
      base: 'EUR', effective_date: '2026-06-01', retrieved_at: '2026-06-01T10:00:00Z', status: 'ACCEPTED',
      supersedes_id: null, superseded_by: null, checksum: 'chk', catalog_version: '1', missing_currencies: [],
      quotes: [
        { snapshot_id: 's1', quote: 'USD', rate: '1.10', status: 'ACCEPTED', provider_observation_id: 'FRANKFURTER|BLENDED|EUR|USD|2026-06-01' },
        { snapshot_id: 's2', quote: 'GBP', rate: '0.85', status: 'ACCEPTED', provider_observation_id: 'FRANKFURTER|BLENDED|EUR|GBP|2026-05-29' },
      ],
    };
    await store.insertBatch(batch);
    const report = await campaignSpendReport(
      [{ budget_currency: 'USD', spend_recorded: '110', budget_total: '220' }],
      { reporting_currency: 'GBP' },
      { store, now: new Date('2026-06-01T12:00:00Z') },
    );
    expect(report.normalized.complete).toBe(false);
    expect(report.coverage.failed).toEqual([{ currency: 'USD', reason: 'MIXED_OBSERVATION_DATES' }]);
  });

  it('continues quarantining sustained >5% moves on day 2 after day 1 was quarantined', async () => {
    const store = new MemoryFxStore();
    const adapter = (date: string, usd: string) => ({
      provider: 'FRANKFURTER' as const,
      dataset: 'BLENDED' as const,
      fetchBatch: async () => ({
        provider: 'FRANKFURTER' as const, dataset: 'BLENDED' as const, rate_type: 'DAILY_REFERENCE_BLENDED' as const,
        base: 'EUR', effective_date: date,
        quotes: [{ quote: 'USD', rate: usd, observation_date: date, contributing_providers: [] }],
      }),
    });
    const r1 = await ingestLatest(adapter('2026-06-01', '1.10'), store, { now: new Date('2026-06-01T12:00:00Z'), date: '2026-06-01' });
    expect(r1.quarantined).toEqual([]);
    const r2 = await ingestLatest(adapter('2026-06-02', '1.25'), store, { now: new Date('2026-06-02T12:00:00Z'), date: '2026-06-02' });
    expect(r2.quarantined).toContain('USD');
    const r3 = await ingestLatest(adapter('2026-06-03', '1.25'), store, { now: new Date('2026-06-03T12:00:00Z'), date: '2026-06-03' });
    expect(r3.quarantined).toContain('USD');
  });
});
