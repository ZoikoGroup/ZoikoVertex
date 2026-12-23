import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));
vi.mock('../../shared/databaseLogger', () => ({ logToDatabase: vi.fn().mockResolvedValue(undefined) }));
const assessContentAdvanced = vi.fn();
vi.mock('../../domains/decisions/riskClassifier', () => ({
  RiskClassifier: { assessContentAdvanced: (...a: unknown[]) => assessContentAdvanced(...a) },
}));

import { setFixtures } from '../helpers/supabaseMock';
import { evaluateIntent } from '../../domains/decisions/decisionEngine';
import { runPostValidation, toPostInput } from '../../modules/prompts/validation/orchestrator';
import type { AgentKey } from '../../modules/prompts/validation/types';

// The post from the live report: a medical cure claim with no source.
const CURE_POST = 'this is the best medicine which can cure any illness';

const GOVERNED = [
  'Policy Check Agent',
  'Approval Rules Agent',
  'Platform Compliance Agent',
  'Image Validation Agent',
  'General Content Agent',
  'Evidence / KB Agent',
];
const ALL_KEYS: AgentKey[] = [
  'policy_check', 'approval_rules', 'platform_compliance', 'image_validation', 'general_content', 'evidence_kb',
];

function agentsWithStatus(status: string) {
  return GOVERNED.map((name, i) => ({ id: `a-${i}`, workspace_id: 'ws-1', name, status }));
}

function intentFixtures(agentStatus: string) {
  setFixtures({
    agents: agentsWithStatus(agentStatus),
    publish_intents: [{ id: 'pi-1', content: CURE_POST, platform: 'linkedin', risk_score: 10, risk_level: 'LOW', creator_id: 'u-1' }],
    decisions: [],
    policy_evaluations: [],
    governance_tokens: [],
  });
}

describe('Decision Engine respects the Agent Studio switch', () => {
  beforeEach(() => {
    assessContentAdvanced.mockReset();
    assessContentAdvanced.mockResolvedValue({
      assessment: { level: 'LOW', score: 0, factors: [] },
      nksViolations: [],
      brandViolations: [],
      agentCompliance: { trustScore: 1, faithfulnessScore: 1, isSuspended: false, allowedMaxLevel: 'L6' },
    });
  });

  it('rejects the cure claim while the Policy Check Agent is on', async () => {
    intentFixtures('ACTIVE');
    const d = await evaluateIntent('pi-1', '', 'ws-1');
    expect(d.governance_cleared).toBe(false);
    expect(d.decision_class).toContain('Healthcare Claim Substantiation Policy');
  });

  it('clears the cure claim once every agent is turned off, without running the risk classifier', async () => {
    intentFixtures('PAUSED');
    const d = await evaluateIntent('pi-1', '', 'ws-1');
    expect(d.governance_cleared).toBe(true);
    expect(d.status).toBe('APPROVED');
    expect(assessContentAdvanced).not.toHaveBeenCalled();
  });
});

describe('Validation chain with every agent off', () => {
  it('approves the cure claim and marks all six agents Off', async () => {
    const out = await runPostValidation(
      toPostInput({ description: CURE_POST, platform: 'linkedin', workspaceId: 'ws-1' }),
      { disabledAgents: new Set(ALL_KEYS) },
    );
    expect(out.decision).toBe('APPROVE');
    expect(out.findings).toHaveLength(6);
    expect(out.findings.every((f) => f.disabled)).toBe(true);
  });

  it('still routes the cure claim away from auto-publish while Policy Check is on', async () => {
    const out = await runPostValidation(
      toPostInput({ description: CURE_POST, platform: 'linkedin', workspaceId: 'ws-1' }),
      { disabledAgents: new Set(ALL_KEYS.filter((k) => k !== 'policy_check')) },
    );
    expect(out.decision).not.toBe('APPROVE');
  });
});
