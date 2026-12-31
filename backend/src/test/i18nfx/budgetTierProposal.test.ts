import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { legacyTier, proposedTier, type BudgetTierPolicy } from '../../domains/campaigns/budgetTierProposal';

// Illustrative numbers only — real thresholds must come from Finance.
const REF: BudgetTierPolicy = { mode: 'REFERENCE', version: 'example', reference_currency: 'USD', threshold: '500', approved_by: null };
const PER: BudgetTierPolicy = { mode: 'PER_CURRENCY', version: 'example', thresholds: { USD: '500', JPY: '75000' }, approved_by: null };
const rates = async (from: string) => (({ JPY: { rate: '0.0067', freshness: 'FRESH' }, KWD: { rate: '3.25', freshness: 'FRESH' }, INR: { rate: '0.012', freshness: 'HARD_STALE' } } as any)[from] ?? null);

describe('budget tier proposal (not wired)', () => {
  it('shows the current currency-blind behaviour', () => {
    expect(legacyTier(499)).toBe('LOW');   // 499 JPY and 499 KWD are both LOW today
  });
  it('REFERENCE mode converts before comparing', async () => {
    expect((await proposedTier('499', 'KWD', REF, rates)).tier).toBe('HIGH');   // ≈1621.75 USD
    expect((await proposedTier('499', 'JPY', REF, rates)).tier).toBe('LOW');    // ≈3.34 USD
    expect((await proposedTier('499.99', 'USD', REF)).tier).toBe('LOW');
  });
  it('fails safe to HIGH without a usable rate or a known currency', async () => {
    expect((await proposedTier('1', 'INR', REF, rates)).reason).toBe('STALE_RATE_FAIL_SAFE');
    expect((await proposedTier('1', 'EUR', REF, rates)).reason).toBe('NO_RATE_FAIL_SAFE');
    expect((await proposedTier('1', 'XYZ', REF, rates)).reason).toBe('UNKNOWN_CURRENCY');
    expect((await proposedTier('1e3', 'USD', REF)).reason).toBe('INVALID_AMOUNT');
  });
  it('PER_CURRENCY mode uses only explicit thresholds', async () => {
    expect((await proposedTier('74999', 'JPY', PER)).tier).toBe('LOW');
    expect((await proposedTier('1', 'EUR', PER)).reason).toBe('NO_THRESHOLD_FOR_CURRENCY');
  });
  it('production approval logic is unchanged', () => {
    const src = readFileSync(join(__dirname, '../../domains/campaigns/budgetAuthController.ts'), 'utf8');
    expect(src).toContain("const tier              = amount < 500 ? 'LOW' : 'HIGH';");
    expect(src).not.toContain('budgetTierProposal');
  });
});
