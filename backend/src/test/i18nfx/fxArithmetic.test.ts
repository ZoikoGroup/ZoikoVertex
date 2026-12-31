/**
 * T05 — FX arithmetic (spec §10 golden cases + boundaries). Synthetic rates only.
 */
import { describe, it, expect } from 'vitest';
import { D, parseCanonicalAmount, AmountParseError, roundToMinor, parseProviderRate, toPlain } from '../../domains/fx/money';
import { applyRate, resolveRate, sumRaw } from '../../domains/fx/conversion';
import { getCurrency } from '../../domains/fx/currencyCatalog';
import type { FxBatch } from '../../domains/fx/types';

function batch(base: string, quotes: Record<string, string>, extra: Partial<FxBatch> = {}): FxBatch {
  return {
    batch_id: 'b1', provider: 'TEST', dataset: 'T', rate_type: 'DAILY_REFERENCE', base, effective_date: '2026-12-22',
    retrieved_at: '2026-12-22T17:00:00Z', status: 'ACCEPTED', supersedes_id: null, superseded_by: null, checksum: 'x',
    catalog_version: 'c', missing_currencies: [],
    quotes: Object.entries(quotes).map(([quote, rate]) => ({ snapshot_id: `s-${quote}`, quote, rate, status: 'ACCEPTED', provider_observation_id: quote })),
    ...extra,
  };
}

const amt = (s: string, neg = false) => parseCanonicalAmount(s, { maxScale: 6, maxAbs: '1000000000000000', allowNegative: neg });

describe('spec §10 golden cases', () => {
  it('100.00 USD at R=0.800000 GBP/USD → 80.00 GBP', () => {
    const r = resolveRate(batch('USD', { GBP: '0.800000' }), 'USD', 'GBP');
    expect(r.ok && r.method).toBe('DIRECT');
    const c = applyRate(amt('100.00'), (r as any).rate, 2, 'HALF_EVEN');
    expect(c.result).toBe('80.00');
    expect(c.rate).toBe('0.8');
  });

  it('80.00 GBP via inverse of 0.800000 → 100.00 USD (inverse 1.25)', () => {
    const r = resolveRate(batch('USD', { GBP: '0.800000' }), 'GBP', 'USD');
    expect(r.ok && r.method).toBe('INVERSE');
    expect(toPlain((r as any).rate)).toBe('1.25');
    expect(applyRate(amt('80.00'), (r as any).rate, 2, 'HALF_EVEN').result).toBe('100.00');
  });

  it('cross from one EUR snapshot: Q(USD)=1.10, Q(JPY)=165 → R=150; 12.34 USD → 1851 JPY (0 digits)', () => {
    const r = resolveRate(batch('EUR', { USD: '1.10', JPY: '165' }), 'USD', 'JPY');
    expect(r.ok && r.method).toBe('CROSS');
    expect(toPlain((r as any).rate)).toBe('150');
    expect(applyRate(amt('12.34'), (r as any).rate, getCurrency('JPY')!.exponent, 'HALF_EVEN').result).toBe('1851');
  });

  it('12.3456 USD × 0.30 KWD/USD → raw 3.70368, 3.704 KWD at 3 digits', () => {
    const c = applyRate(amt('12.3456'), new D('0.30'), getCurrency('KWD')!.exponent, 'HALF_EVEN');
    expect(c.raw).toBe('3.70368');
    expect(c.result).toBe('3.704');
  });

  it('HALF_EVEN: 1.005 → 1.00 and 1.015 → 1.02', () => {
    expect(roundToMinor(new D('1.005'), 2, 'HALF_EVEN')).toBe('1.00');
    expect(roundToMinor(new D('1.015'), 2, 'HALF_EVEN')).toBe('1.02');
    expect(roundToMinor(new D('1.005'), 2, 'HALF_UP')).toBe('1.01');
  });

  it('refund −10.00 × 0.8 → −8.00 in reporting; calculator rejects negatives', () => {
    expect(applyRate(amt('-10.00', true), new D('0.8'), 2, 'HALF_EVEN').result).toBe('-8.00');
    expect(() => amt('-10.00')).toThrow(AmountParseError);
  });

  it('same currency is exactly 1 with no lookup (even with no snapshot)', () => {
    const r = resolveRate(null, 'USD', 'USD');
    expect(r.ok && r.method).toBe('SAME_CURRENCY');
    expect(r.ok && r.snapshotIds).toEqual([]);
  });
});

describe('precision: no binary float anywhere', () => {
  it('0.1 + 0.2 style sums are exact', () => {
    expect(sumRaw(['0.1', '0.2'], 2, 'HALF_EVEN').raw).toBe('0.3');
  });
  it('aggregates unrounded rows before rounding (not sum of rounded rows)', () => {
    // three rows of 0.005 → rounded rows would sum to 0.00 (HALF_EVEN), true total 0.015 → 0.02
    expect(sumRaw(['0.005', '0.005', '0.005'], 2, 'HALF_EVEN').result).toBe('0.02');
  });
  it('max calculator amount keeps every digit (cross-checked with Python decimal)', () => {
    const c = applyRate(amt('999999999999999.999999'), new D('1.000000000000000001'), 6, 'HALF_EVEN');
    expect(c.raw).toBe('1000000000000000.000998999999999999999999');
    expect(c.result).toBe('1000000000000000.000999');
  });
});

describe('amount parsing (spec §10)', () => {
  const bad = ['', ' 1', '1,000.00', '1e3', 'NaN', 'Infinity', '+1', '01', '1.', '.5', '١٠٠', '-0'];
  it.each(bad)('rejects %j', s => expect(() => amt(s)).toThrow(AmountParseError));
  it('rejects excess scale instead of truncating', () => {
    try { amt('1.1234567'); throw new Error('no'); } catch (e) { expect((e as AmountParseError).reason).toBe('SCALE'); }
  });
  it('rejects above 10^15', () => {
    try { amt('1000000000000000.01'); throw new Error('no'); } catch (e) { expect((e as AmountParseError).reason).toBe('MAGNITUDE'); }
  });
  it('rejects numbers (must be strings)', () => expect(() => parseCanonicalAmount(100 as any, { maxScale: 2, allowNegative: false })).toThrow());
});

describe('rate validation', () => {
  it.each(['0', '-1', 'abc', '', 'Infinity'])('rejects provider rate %j', r => expect(parseProviderRate(r)).toBeNull());
  it('accepts exponent form exactly', () => expect(toPlain(parseProviderRate('1.5e-5')!)).toBe('0.000015'));
  it('refuses a pair when a quote is quarantined', () => {
    const b = batch('EUR', { USD: '1.1', JPY: '160' });
    b.quotes[1].status = 'QUARANTINED';
    const r = resolveRate(b, 'USD', 'JPY');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe('RATE_QUARANTINED');
  });
  it('refuses when a currency is missing from the snapshot (no guessing, no 1.0)', () => {
    const r = resolveRate(batch('EUR', { USD: '1.1' }), 'USD', 'KES');
    expect(!r.ok && r.reason).toBe('PAIR_NOT_IN_SNAPSHOT');
  });
  it('catalog rejects lowercase codes and aliases', () => {
    expect(getCurrency('usd')).toBeUndefined();
    expect(getCurrency('CNH')).toBeUndefined();
    expect(getCurrency('BTC')).toBeUndefined();
    expect(getCurrency('XAF')!.exponent).toBe(0);
    expect(getCurrency('BHD')!.exponent).toBe(3);
  });
});
