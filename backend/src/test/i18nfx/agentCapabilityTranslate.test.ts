import { describe, it, expect, vi, beforeEach } from 'vitest';

const agentRow: any = {};
vi.mock('../../shared/supabase', () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: agentRow, error: null }) }) }) }) },
}));
vi.mock('../../shared/databaseLogger', () => ({ logToDatabase: vi.fn() }));
import { getAgentCapabilities } from '../../services/agentCapability.service';

beforeEach(() => { delete process.env.FEATURE_TRANSLATION_ENABLED; Object.assign(agentRow, { autonomy_level: 'L3', permitted_actions: [], prohibited_actions: [] }); });

describe('agent translate capability', () => {
  it('absent while the TRANSLATION flag is off (existing behaviour unchanged)', async () => {
    const r = await getAgentCapabilities('a');
    expect(r.capabilities.some(c => c.action === 'translate')).toBe(false);
  });
  it('listed but tool disabled unless "translate" is permitted; never for L0', async () => {
    process.env.FEATURE_TRANSLATION_ENABLED = 'true';
    let cap = (await getAgentCapabilities('a')).capabilities.find(c => c.action === 'translate')!;
    expect(cap).toMatchObject({ requires_approval: true, evidence_required: true, allowed_tools: [] });
    agentRow.permitted_actions = ['translate'];
    cap = (await getAgentCapabilities('a')).capabilities.find(c => c.action === 'translate')!;
    expect(cap.allowed_tools).toEqual(['translate']);
    agentRow.prohibited_actions = ['translate'];
    expect((await getAgentCapabilities('a')).capabilities.some(c => c.action === 'translate')).toBe(false);
    Object.assign(agentRow, { autonomy_level: 'L0', permitted_actions: ['translate'], prohibited_actions: [] });
    expect((await getAgentCapabilities('a')).capabilities.some(c => c.action === 'translate')).toBe(false);
  });
});
