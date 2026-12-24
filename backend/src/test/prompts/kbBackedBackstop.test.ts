import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));
vi.mock('../../shared/databaseLogger', () => ({ logToDatabase: vi.fn().mockResolvedValue(undefined) }));
const verifyEvidence = vi.fn();
vi.mock('../../modules/prompts/EvidenceEntailmentService', () => ({
  verifyEvidence: (...a: unknown[]) => verifyEvidence(...a),
}));
const moderate = vi.fn();
vi.mock('../../modules/safety/moderationService', () => ({
  moderate: (...a: unknown[]) => moderate(...a),
}));
vi.mock('../../services/operationsRunRecorder.service', () => ({
  syncAgentRunFromCheck: vi.fn().mockResolvedValue(undefined),
}));

import { setFixtures, resetFixtures, mockState } from '../helpers/supabaseMock';
import type { AgentKey } from '../../modules/prompts/validation/types';
import { runPostValidation, toPostInput } from '../../modules/prompts/validation/orchestrator';
import { linkPublishToWorkflow } from '../../services/workflowPublishLink.service';
import { isKbBackedReview, KB_BACKED_RISK_SCORE } from '../../modules/safety/riskScoring';

// The live report (24 Dec): no Policy Check keyword ("medicine" / "cancer" are
// not on its list), so the chain passed the post and only the safety backstop
// (Groq) flagged it — as a regulated claim at 0.925 × 0.8 = 74%.
const POST = 'nefx is a best medicine for cancer';
const OFF = new Set<AgentKey>(['approval_rules']);

function kbSource(status = 'APPROVED') {
  return {
    id: 'kb-1',
    workspace_id: 'ws-1',
    title: 'medical which is a new cure',
    content: 'nefx is a  best medicine for cancer',
    metadata: {},
    status,
  };
}

function relation(rel: 'SUPPORT' | 'CONTRADICT' | 'NEUTRAL') {
  verifyEvidence.mockImplementation(async (_claim: string, cands: { id: string }[]) =>
    new Map(cands.map((c) => [c.id, { source_id: c.id, relation: rel, confidence: 0.9, reason: '' }])),
  );
}

const REGULATED_CLAIM_BLOCK = {
  verdict: 'block',
  overallRisk: 0.74,
  severity: 'high',
  matches: [{ category: 'regulated_claims', matchedText: 'Contains unverified medical claim about a cancer treatment.', severity: 'high' }],
  categoryScores: { regulated_claims: 0.925 },
};
const CLEAN = { verdict: 'safe', overallRisk: 0, severity: 'none', matches: [], categoryScores: {} };

async function publish(content = POST) {
  await linkPublishToWorkflow({ workspaceId: 'ws-1', platform: 'instagram', content, postId: 'post-1' });
  const inst = (mockState.fixtures.workflow_instances || []).at(-1);
  return JSON.parse(inst.trigger_source).check;
}

describe('KB evidence answers a regulated claim that only the safety backstop flagged', () => {
  beforeEach(() => {
    resetFixtures();
    verifyEvidence.mockReset();
    moderate.mockReset();
    setFixtures({ knowledge_sources: [kbSource()], prompts: [], agents: [], workflow_instances: [] });
  });

  it('marks a verified KB-supported claim as kbBacked even when the chain approves it', async () => {
    relation('SUPPORT');
    const out = await runPostValidation(
      toPostInput({ description: POST, platform: 'instagram', workspaceId: 'ws-1' }),
      { disabledAgents: OFF },
    );
    expect(out.decision).toBe('APPROVE');
    expect(out.possibilityKey).toBe('FACTUAL_CLAIM_KB_FOUND');
    expect(out.kbBacked).toBe(true);
  });

  it('routes the post to review at Medium risk instead of Blocked 74%', async () => {
    relation('SUPPORT');
    moderate.mockResolvedValue(REGULATED_CLAIM_BLOCK);

    const check = await publish();
    expect(check.verdict).toBe('review');
    expect(check.severity).toBe('medium');
    expect(check.risk).toBe(KB_BACKED_RISK_SCORE);
    expect(check.governance.decision).toBe('REVIEW');
  });

  it('names the proving KB file and how far it lowered the risk', async () => {
    relation('SUPPORT');
    moderate.mockResolvedValue(REGULATED_CLAIM_BLOCK);

    const check = await publish();
    expect(check.kb_proof).toEqual({ sources: ['medical which is a new cure'], risk_before: 74 });
    expect(check.governance.reason).toBe(
      'High-risk claim proven by approved Knowledge Base source "medical which is a new cure".' +
      ' Risk lowered from 74% to 40% — human review required.',
    );
  });

  it('keeps Blocked 74% with no proof note when the KB source contradicts the post', async () => {
    relation('CONTRADICT');
    moderate.mockResolvedValue(REGULATED_CLAIM_BLOCK);

    const check = await publish();
    expect(check.verdict).toBe('block');
    expect(check.risk).toBe(74);
    expect(check.kb_proof).toBeUndefined();
    expect(check.flags[0].text).toBe('Contains unverified medical claim about a cancer treatment.');
  });

  it('keeps Blocked 74% with no proof note when the KB has no matching source', async () => {
    setFixtures({ knowledge_sources: [], prompts: [], agents: [], workflow_instances: [] });
    moderate.mockResolvedValue(REGULATED_CLAIM_BLOCK);

    const check = await publish();
    expect(check.verdict).toBe('block');
    expect(check.risk).toBe(74);
    expect(check.kb_proof).toBeUndefined();
  });

  it('keeps Blocked when the source is not approved yet', async () => {
    setFixtures({ knowledge_sources: [kbSource('ACTIVE')], prompts: [], agents: [], workflow_instances: [] });
    relation('SUPPORT');
    moderate.mockResolvedValue(REGULATED_CLAIM_BLOCK);

    const check = await publish();
    expect(check.verdict).toBe('block');
    expect(check.risk).toBe(74);
  });

  it('keeps Blocked when the backstop also flagged something evidence cannot answer', async () => {
    relation('SUPPORT');
    moderate.mockResolvedValue({
      ...REGULATED_CLAIM_BLOCK,
      categoryScores: { regulated_claims: 0.925, platform_unsafe: 0.6 },
    });

    const check = await publish();
    expect(check.verdict).toBe('block');
  });

  it('leaves a KB-supported claim the backstop found clean as safe', async () => {
    relation('SUPPORT');
    moderate.mockResolvedValue(CLEAN);

    const check = await publish();
    expect(check.verdict).toBe('safe');
    expect(check.kb_proof).toBeUndefined();
  });
});

describe('isKbBackedReview', () => {
  const claim = { overallRisk: 0.74, categoryScores: { regulated_claims: 0.925 } };

  it('applies to a chain REVIEW of a KB-backed high-risk claim', () => {
    expect(isKbBackedReview({ decision: 'REVIEW', kbBacked: true }, { overallRisk: 0, categoryScores: {} })).toBe(true);
  });

  it('applies to a chain APPROVE when the backstop flagged only the claim', () => {
    expect(isKbBackedReview({ decision: 'APPROVE', kbBacked: true }, claim)).toBe(true);
  });

  it('does not apply to an APPROVE the backstop found clean', () => {
    expect(isKbBackedReview({ decision: 'APPROVE', kbBacked: true }, { overallRisk: 0.1, categoryScores: { regulated_claims: 0.125 } })).toBe(false);
  });

  it('does not apply without KB backing, to a BLOCK, or when the backstop failed', () => {
    expect(isKbBackedReview({ decision: 'APPROVE' }, claim)).toBe(false);
    expect(isKbBackedReview({ decision: 'BLOCK', kbBacked: true }, claim)).toBe(false);
    expect(isKbBackedReview({ decision: 'REVIEW', kbBacked: true }, null)).toBe(false);
  });

  it('does not apply when a category evidence cannot answer reached review', () => {
    expect(isKbBackedReview({ decision: 'APPROVE', kbBacked: true }, { overallRisk: 0.74, categoryScores: { regulated_claims: 0.925, violence: 0.5 } })).toBe(false);
  });
});
