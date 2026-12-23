import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));

import { setFixtures, resetFixtures } from '../helpers/supabaseMock';
import type { AgentKey, PostInput } from '../../modules/prompts/validation/types';
import {
  resolveDisabledAgentKeys,
  loadDisabledAgentKeys,
} from '../../modules/prompts/validation/agentSwitch';
import { runPostValidation, findingsToSteps } from '../../modules/prompts/validation/orchestrator';

const ALL_KEYS: AgentKey[] = [
  'policy_check',
  'approval_rules',
  'platform_compliance',
  'image_validation',
  'general_content',
  'evidence_kb',
];

function makePost(over: Partial<PostInput> = {}): PostInput {
  return {
    description: '',
    content: '',
    heading: '',
    keywords: [],
    hashtags: [],
    mentions: [],
    links: [],
    imageUrls: [],
    platform: 'linkedin',
    workspaceId: 'ws-1',
    ...over,
  };
}

/** Every agent off except the ones named — keeps the test off network/DB agents. */
function offExcept(...on: AgentKey[]): Set<AgentKey> {
  return new Set(ALL_KEYS.filter((k) => !on.includes(k)));
}

describe('resolveDisabledAgentKeys', () => {
  it('turns off only agents whose Studio record is PAUSED', () => {
    const off = resolveDisabledAgentKeys([
      { name: 'Evidence / KB Agent', status: 'PAUSED' },
      { name: 'Policy Check Agent', status: 'ACTIVE' },
      { name: 'Image Validation Agent', status: 'SUSPENDED' },
      { name: 'General Content Agent', status: 'RETIRED' },
    ]);
    expect([...off]).toEqual(['evidence_kb']);
  });

  it('keeps an agent on when any duplicate record is ACTIVE', () => {
    const off = resolveDisabledAgentKeys([
      { name: 'Policy Check Agent', status: 'PAUSED' },
      { name: 'Policy Check Agent', status: 'ACTIVE' },
    ]);
    expect(off.size).toBe(0);
  });

  it('matches names case- and whitespace-insensitively and ignores unknown agents', () => {
    const off = resolveDisabledAgentKeys([
      { name: '  evidence / kb agent ', status: 'paused' },
      { name: 'Some Custom Agent', status: 'PAUSED' },
    ]);
    expect([...off]).toEqual(['evidence_kb']);
  });
});

describe('loadDisabledAgentKeys', () => {
  beforeEach(() => resetFixtures());

  it('reads only the given workspace', async () => {
    setFixtures({
      agents: [
        { workspace_id: 'ws-1', name: 'Evidence / KB Agent', status: 'PAUSED' },
        { workspace_id: 'ws-2', name: 'Policy Check Agent', status: 'PAUSED' },
      ],
    });
    const off = await loadDisabledAgentKeys('ws-1');
    expect([...off]).toEqual(['evidence_kb']);
  });

  it('returns nothing off for a workspace with no records', async () => {
    setFixtures({ agents: [] });
    expect((await loadDisabledAgentKeys('ws-9')).size).toBe(0);
  });
});

describe('runPostValidation with agents turned off', () => {
  it('a running Policy Check Agent still blocks unsafe content', async () => {
    const out = await runPostValidation(makePost({ content: 'how to attack and kill' }), {
      disabledAgents: offExcept('policy_check'),
    });
    expect(out.decision).toBe('BLOCK');
  });

  it('a turned-off Policy Check Agent runs no check and casts no verdict', async () => {
    const out = await runPostValidation(makePost({ content: 'how to attack and kill' }), {
      disabledAgents: offExcept(),
    });
    expect(out.decision).toBe('APPROVE');
    const policy = out.findings.find((f) => f.agentKey === 'policy_check');
    expect(policy?.disabled).toBe(true);
    expect(policy?.skipped).toBe(true);
    expect(out.reason).toContain('Turned off in Agent Studio: Policy Check Agent');
  });

  it('keeps every agent in the trace, marking off agents "Off — …"', async () => {
    const out = await runPostValidation(makePost({ content: 'hello world' }), {
      disabledAgents: offExcept('policy_check', 'platform_compliance'),
    });
    const steps = findingsToSteps(out.findings);
    expect(steps).toHaveLength(6);
    const kb = steps.find((s) => s.name === 'Evidence / KB Agent');
    expect(kb?.result.startsWith('Off — ')).toBe(true);
    const policy = steps.find((s) => s.name === 'Policy Check Agent');
    expect(policy?.result.startsWith('PASS')).toBe(true);
  });

  it('reports the Knowledge Base as not checked when the Evidence / KB Agent is off', async () => {
    const out = await runPostValidation(makePost({ content: 'hello world' }), {
      disabledAgents: offExcept('policy_check'),
    });
    expect(out.knowledge).toEqual({ checked: false, status: 'Evidence / KB Agent is off' });
  });
});
