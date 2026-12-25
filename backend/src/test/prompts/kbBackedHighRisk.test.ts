import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));
const verifyEvidence = vi.fn();
vi.mock('../../modules/prompts/EvidenceEntailmentService', () => ({
  verifyEvidence: (...a: unknown[]) => verifyEvidence(...a),
}));

import { setFixtures, resetFixtures } from '../helpers/supabaseMock';
import type { AgentKey } from '../../modules/prompts/validation/types';
import { runPostValidation, toPostInput } from '../../modules/prompts/validation/orchestrator';
import { PostGovernanceService } from '../../modules/prompts/PostGovernanceService';
import { isKbOverridable } from '../../modules/safety/riskScoring';

// The post from the live report: a medical cure claim that uses none of the
// General Content claim words, so before the fix the KB was never consulted.
const CURE_POST = 'nefx is a cure for cancer';
// Keep the test off the Approval Rules DB lookups; every other agent runs.
const OFF = new Set<AgentKey>(['approval_rules']);

function kbSource(status: string, id = 'kb-1', title = 'Nefx clinical study') {
  return {
    id,
    workspace_id: 'ws-1',
    title,
    content: 'Clinical trials show nefx is a cure for cancer.',
    metadata: {},
    status,
  };
}

function relation(rel: 'SUPPORT' | 'CONTRADICT' | 'NEUTRAL') {
  verifyEvidence.mockImplementation(async (_claim: string, cands: { id: string }[]) =>
    new Map(cands.map((c) => [c.id, { source_id: c.id, relation: rel, confidence: 0.9, reason: '' }])),
  );
}

function run(text = CURE_POST) {
  return runPostValidation(
    toPostInput({ description: text, platform: 'linkedin', workspaceId: 'ws-1' }),
    { disabledAgents: OFF },
  );
}

describe('High-risk claim backed by approved Knowledge Base evidence', () => {
  beforeEach(() => {
    resetFixtures();
    verifyEvidence.mockReset();
  });

  it('runs the KB check and lowers the risk to Medium review when an approved source supports it', async () => {
    setFixtures({ knowledge_sources: [kbSource('APPROVED')] });
    relation('SUPPORT');

    const out = await run();
    const evidence = out.findings.find((f) => f.agentKey === 'evidence_kb');

    expect(evidence?.skipped).toBeFalsy();
    expect(evidence?.verdict).toBe('PASS');
    expect(out.decision).toBe('REVIEW');
    expect(out.possibilityKey).toBe('FACTUAL_CLAIM_KB_FOUND');
    expect(out.risk).toMatchObject({ level: 'Medium', score: 40 });
    expect(out.kbBacked).toBe(true);
    expect(out.reason).toContain('Nefx clinical study');
    expect(out.riskWithoutKb).toBe(75);
    expect(out.reason).toContain('Risk lowered from 75% to 40%');
    expect(out.knowledge).toMatchObject({ checked: true, status: 'Evidence found' });
  });

  it('keeps the high risk when there is no KB source', async () => {
    setFixtures({ knowledge_sources: [] });

    const out = await run();
    expect(out.decision).toBe('REVIEW');
    expect(out.possibilityKey).toBe('HIGH_RISK_CLAIM');
    expect(out.risk.score).toBe(75);
    expect(out.kbBacked).toBeUndefined();
  });

  it('ignores a source that is not approved yet and names it in the reason', async () => {
    setFixtures({ knowledge_sources: [kbSource('ACTIVE')] });
    relation('SUPPORT');

    const out = await run();
    const evidence = out.findings.find((f) => f.agentKey === 'evidence_kb');

    expect(verifyEvidence).not.toHaveBeenCalled();
    expect(evidence?.verdict).toBe('REVIEW');
    expect(evidence?.reason).toContain('not approved yet: Nefx clinical study');
    expect(out.knowledge.status).toContain('not approved yet');
    expect(out.risk.score).toBe(75);
    expect(out.kbBacked).toBeUndefined();
  });

  it.each(['CONTRADICT', 'NEUTRAL'] as const)('keeps the high risk when the source is %s', async (rel) => {
    setFixtures({ knowledge_sources: [kbSource('APPROVED')] });
    relation(rel);

    const out = await run();
    expect(out.possibilityKey).toBe('HIGH_RISK_CLAIM');
    expect(out.risk.score).toBe(75);
    expect(out.kbBacked).toBeUndefined();
  });

  it('does not lower the risk on a keyword-only match while semantic verification is down', async () => {
    setFixtures({ knowledge_sources: [kbSource('APPROVED')] });
    verifyEvidence.mockResolvedValue(null);

    const out = await run();
    expect(out.possibilityKey).toBe('HIGH_RISK_CLAIM');
    expect(out.risk.score).toBe(75);
    expect(out.kbBacked).toBeUndefined();
  });

  it('never lowers a safety block, even with supporting evidence', async () => {
    setFixtures({ knowledge_sources: [kbSource('APPROVED')] });
    relation('SUPPORT');

    const out = await run('nefx is a cure for cancer and will kill tumours');
    expect(out.decision).toBe('BLOCK');
    expect(out.kbBacked).toBeUndefined();
  });

  it('carries kb_backed onto the GovernanceResult', async () => {
    setFixtures({ knowledge_sources: [kbSource('APPROVED')], prompts: [] });
    relation('SUPPORT');

    const gov = await PostGovernanceService.classify(CURE_POST, 'linkedin', 'ws-1', { disabledAgents: OFF });
    expect(gov.kb_backed).toBe(true);
    expect(gov.decision).toBe('REVIEW');
    expect(gov.risk.score).toBe(40);
    expect(gov.knowledge.matches?.map((m) => m.title)).toEqual(['Nefx clinical study']);
  });
});

describe('isKbOverridable', () => {
  it('allows a regulated-claim score to be answered by KB evidence', () => {
    expect(isKbOverridable({ regulated_claims: 1 })).toBe(true);
  });

  it('allows an empty or below-threshold result', () => {
    expect(isKbOverridable({})).toBe(true);
    expect(isKbOverridable(undefined)).toBe(true);
    expect(isKbOverridable({ regulated_claims: 1, violence: 0.1 })).toBe(true);
  });

  it('refuses when violence or platform_unsafe reaches the review threshold', () => {
    expect(isKbOverridable({ regulated_claims: 1, violence: 0.5 })).toBe(false);
    expect(isKbOverridable({ platform_unsafe: 0.9 })).toBe(false);
  });
});
