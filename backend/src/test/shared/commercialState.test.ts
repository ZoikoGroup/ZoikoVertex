import { describe, it, expect, vi } from 'vitest';

vi.mock('../../shared/supabase', () => ({ supabaseAdmin: {} }));
import { resolveBillingState, TRIAL_CONVERSION_GRACE_MS } from '../../shared/commercialState';

const H = 60 * 60 * 1000;
const trialWs = (endsAt: Date, status = 'TRIAL_GROWTH') => ({
  plan_type: 'GROWTH',
  billing_classification: 'EVALUATION_NON_BILLABLE',
  subscription_status: status,
  trial_starts_at: new Date(endsAt.getTime() - 14 * 24 * H).toISOString(),
  trial_ends_at: endsAt.toISOString(),
});

describe('card-backed trial expiry', () => {
  const end = new Date('2027-01-11T00:00:00Z');

  it('keeps the trial active before it ends', async () => {
    const { state, needsSettlement } = await resolveBillingState(trialWs(end), { stripe_subscription_id: 'sub_1' }, new Date(end.getTime() - H));
    expect(state.subscription_status).toBe('TRIAL_GROWTH');
    expect(state.plan).toBe('GROWTH');
    expect(needsSettlement).toBe(false);
  });

  it('does not downgrade during the conversion grace window (waiting for Stripe charge)', async () => {
    const { state, needsSettlement } = await resolveBillingState(trialWs(end), { stripe_subscription_id: 'sub_1' }, new Date(end.getTime() + 2 * H));
    expect(state.plan).toBe('GROWTH');
    expect(needsSettlement).toBe(false);
  });

  it('downgrades to Starter when Stripe never confirmed payment after the grace window', async () => {
    const { state, needsSettlement } = await resolveBillingState(trialWs(end), { stripe_subscription_id: 'sub_1' }, new Date(end.getTime() + TRIAL_CONVERSION_GRACE_MS + H));
    expect(state.subscription_status).toBe('FREE_ACTIVE');
    expect(state.plan).toBe('STARTER');
    expect(needsSettlement).toBe(true);
  });

  it('legacy no-card trial (no subscription) downgrades right after it ends', async () => {
    const { state } = await resolveBillingState(trialWs(end), { stripe_subscription_id: null }, new Date(end.getTime() + H));
    expect(state.plan).toBe('STARTER');
  });

  it('a trial cancelled by the user ends on Starter after the trial (no charge)', async () => {
    const { state, needsSettlement } = await resolveBillingState(trialWs(end, 'CANCEL_AT_PERIOD_END'), { stripe_subscription_id: 'sub_1' }, new Date(end.getTime() + TRIAL_CONVERSION_GRACE_MS + H));
    expect(state.plan).toBe('STARTER');
    expect(needsSettlement).toBe(true);
  });

  it('a converted paid subscription is never downgraded by trial logic', async () => {
    const ws = { ...trialWs(end, 'ACTIVE'), billing_classification: 'COMMERCIAL', trial_ends_at: null };
    const { state } = await resolveBillingState(ws, { stripe_subscription_id: 'sub_1' }, new Date(end.getTime() + 30 * 24 * H));
    expect(state.subscription_status).toBe('ACTIVE');
    expect(state.plan).toBe('GROWTH');
  });
});
