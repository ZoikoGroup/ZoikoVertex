/**
 * Agent currency tool (spec §02/§08) and the typed agent-tool schemas.
 * Governance port is faked; FX data is a stubbed provider response. No network or DB.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { agentConvertCurrency } from '../../domains/fx/agentConvertTool';
import type { AgentGovernancePort, AgentRecord } from '../../domains/localization/translation/agentTool';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import { AGENT_TOOL_SCHEMAS, validateAgainst, assertToolInput } from '../../shared/i18nfx/agentToolSchemas';
import type { Principal } from '../../shared/i18nfx/permissions';

const AGENT = '11111111-2222-4333-8444-555555555555';
const OPS: Principal = { userId: 'ua', workspaceId: 'wa', orgId: null, role: 'ADMIN', isSuperadmin: false };
const now = new Date('2026-12-23T09:00:00Z');
const body = { amount: '100', from: 'USD', to: 'GBP' };

function governance(over: Partial<AgentRecord> = {}, opts: {
  caps?: Array<{ action: string; allowed_tools: string[] }>; freeze?: boolean; gates?: boolean;
  runStart?: boolean; recent?: number; haltDuringRun?: boolean;
} = {}) {
  const runs = new Map<string, { status: string; task?: string; trigger?: string }>();
  const port: AgentGovernancePort = {
    agent: vi.fn(async () => ({ id: AGENT, workspace_id: 'wa', name: 'Finance helper', type: 'analytics', status: 'ACTIVE', autonomy_level: 'L2', runtime_controls: { rate_limit: 5 }, ...over })),
    capabilities: vi.fn(async () => opts.caps ?? [{ action: 'convert_currency', allowed_tools: ['convert_currency'] }]),
    activeFreeze: vi.fn(() => (opts.freeze ? { code: 'WORKSPACE_FROZEN', lock_id: 'lk1', level: 'L2' } : null)),
    gates: vi.fn(async () => ({ all_passed: opts.gates ?? true, blockers: [] })),
    workspacePlan: vi.fn(async () => ({ plan_type: 'GROWTH', subscription_status: 'ACTIVE' })),
    policyCheck: vi.fn(async () => ({ outcome: 'pass', reason: '', rule_id: null })),
    recentRuns: vi.fn(async () => opts.recent ?? 0),
    runs: {
      start: vi.fn(async (r) => {
        if (opts.runStart === false) return false;
        runs.set(r.run_id, { status: opts.haltDuringRun ? 'PAUSED' : 'RUNNING', task: r.task?.name, trigger: r.task?.trigger_source });
        return true;
      }),
      finish: vi.fn(async (id, status, _note, _extra, from = ['RUNNING']) => {
        const r = runs.get(id)!; if (!from.includes(r.status)) return false; r.status = status; return true;
      }),
      status: vi.fn(async (id) => runs.get(id)?.status ?? null),
    },
  };
  return { port, runs };
}

beforeEach(async () => {
  __resetEvidenceForTests();
  process.env.FEATURE_FX_ENABLED = 'true';
  delete process.env.FX_OFFICIAL_RATES_FILE;
  const store = new MemoryFxStore();
  const rows = '[{"date":"2026-12-22","base":"EUR","quote":"USD","rate":1.10},{"date":"2026-12-22","base":"EUR","quote":"GBP","rate":0.88}]';
  await ingestLatest(new FrankfurterAdapter({ fetchImpl: (async () => new Response(rows, { status: 200 })) as unknown as typeof fetch, sleep: async () => {} }), store, { now: new Date('2026-12-22T17:00:00Z') });
  __setFxStoreForTests(store);
});
afterEach(() => { __setFxStoreForTests(null); });

describe('agent convert_currency tool', () => {
  it('records a run first, computes deterministically, completes the run, returns only the typed output', async () => {
    const { port, runs } = governance();
    const out = await agentConvertCurrency(OPS, AGENT, body, port, { now });
    expect(out).toMatchObject({ amount: '100', from: 'USD', to: 'GBP', rate: '0.8', result: '80.00', method: 'CROSS', indicative: true, certified: false, rate_type: 'DAILY_REFERENCE_BLENDED' });
    expect(Object.keys(out).sort()).toEqual(Object.keys(AGENT_TOOL_SCHEMAS.convert_currency.output.properties).sort());
    expect(runs.get(out.run_id)).toMatchObject({ status: 'COMPLETED', task: 'Convert currency', trigger: 'agent_tool:convert_currency' });
    const ev = listMemoryEvidence();
    expect(ev.map(e => e.event_type)).toEqual(expect.arrayContaining(['fx.conversion.completed', 'agent.fx.converted']));
    expect(JSON.stringify(ev.map(e => e.metadata))).not.toContain('80.00');
    // No follow-on action is offered: nothing to publish, send or pay.
    expect(JSON.stringify(out)).not.toMatch(/publish|send|pay|next_action/i);
  });

  it.each([
    ['other workspace', { workspace_id: 'wb' }, {}, 'NOT_FOUND', null],
    ['not ACTIVE', { status: 'PAUSED' }, {}, 'FORBIDDEN', 'agent_state'],
    ['emergency lock', {}, { freeze: true }, 'FORBIDDEN', 'emergency_lock'],
    ['translate capability only', {}, { caps: [{ action: 'translate', allowed_tools: ['translate'] }] }, 'PURPOSE_NOT_PERMITTED', 'capability'],
    ['tool disabled', {}, { caps: [{ action: 'convert_currency', allowed_tools: [] }] }, 'PURPOSE_NOT_PERMITTED', 'capability'],
    ['governance gate failing', {}, { gates: false }, 'FORBIDDEN', 'governance_gates'],
    ['no rate limit configured', { runtime_controls: {} }, {}, 'FORBIDDEN', 'rate_limit'],
    ['hourly rate limit reached', {}, { recent: 5 }, 'QUOTA_EXCEEDED', 'rate_limit'],
    ['run cannot be recorded', {}, { runStart: false }, 'PROVIDER_UNAVAILABLE', 'audit'],
  ] as const)('refuses: %s (no conversion recorded)', async (_n, over, opts, code, gate) => {
    const { port } = governance(over as any, opts as any);
    await expect(agentConvertCurrency(OPS, AGENT, body, port, { now })).rejects.toMatchObject({ code });
    expect(listMemoryEvidence({ type: 'fx.conversion.completed' })).toEqual([]);
    if (gate) expect(listMemoryEvidence().some(e => e.event_type === 'agent.fx.blocked' && e.metadata?.gate === gate)).toBe(true);
  });

  it.each(['CREATOR', 'AGENT_OPERATOR_NOT_A_ROLE', 'VIEWER', 'BILLING_ADMIN'])('role %s cannot run the tool', async (role) => {
    const { port } = governance();
    await expect(agentConvertCurrency({ ...OPS, role }, AGENT, body, port, { now })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(port.agent).not.toHaveBeenCalled();
  });

  it.each([
    ['float amount', { ...body, amount: 100 }],
    ['exponent', { ...body, amount: '1e3' }],
    ['negative', { ...body, amount: '-1' }],
    ['too many decimals', { ...body, amount: '1.1234567' }],
    ['lowercase code', { ...body, from: 'usd' }],
    ['reporting purpose', { ...body, purpose: 'reporting' }],
    ['budget purpose', { ...body, purpose: 'budget_planning' }],
    ['unknown field', { ...body, then: 'publish' }],
    ['missing to', { amount: '1', from: 'USD' }],
  ])('rejects invalid input after the gates and before any run: %s', async (_n, b) => {
    const { port } = governance();
    await expect(agentConvertCurrency(OPS, AGENT, b, port, { now })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(port.runs.start).not.toHaveBeenCalled();
  });

  it('unsupported currency and unavailable rate fail the run and are audited', async () => {
    const { port, runs } = governance();
    await expect(agentConvertCurrency(OPS, AGENT, { ...body, to: 'BTC' }, port, { now })).rejects.toMatchObject({ code: 'UNSUPPORTED_CURRENCY' });
    expect([...runs.values()][0].status).toBe('FAILED');
    expect(listMemoryEvidence().some(e => e.event_type === 'agent.fx.failed' && e.metadata?.code === 'UNSUPPORTED_CURRENCY')).toBe(true);
    __setFxStoreForTests(new MemoryFxStore());   // provider outage: no snapshot
    await expect(agentConvertCurrency(OPS, AGENT, body, port, { now })).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
  });

  it('a stale rate is refused, never silently used', async () => {
    const { port } = governance();
    await expect(agentConvertCurrency(OPS, AGENT, body, port, { now: new Date('2026-12-30T12:00:00Z') })).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
  });

  it('an operator halt during the run wins: no result is returned', async () => {
    const { port } = governance({}, { haltDuringRun: true });
    await expect(agentConvertCurrency(OPS, AGENT, body, port, { now })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(listMemoryEvidence().some(e => e.event_type === 'agent.fx.failed' && e.metadata?.code === 'RUN_HALTED')).toBe(true);
  });
});

describe('agent tool schemas', () => {
  it('translate input refuses unknown fields and unsupported locales', () => {
    expect(() => assertToolInput('translate', { source_text: 'Hi', target_locale: 'ar', auto_publish: true })).toThrow();
    expect(() => assertToolInput('translate', { source_text: 'Hi', target_locale: 'xx' })).toThrow();
    expect(() => assertToolInput('translate', { source_text: '   ', target_locale: 'ar' })).toThrow();
    expect(() => assertToolInput('translate', { source_text: 'x'.repeat(10_001), target_locale: 'ar' })).toThrow();
    expect(() => assertToolInput('translate', { source_text: 'مرحبا 👋', source_locale: 'auto', target_locale: 'en', content_class: 'support' })).not.toThrow();
  });
  it('counts code points, not UTF-16 units', () => {
    expect(validateAgainst(AGENT_TOOL_SCHEMAS.translate.input as any, { source_text: '😀'.repeat(10_000), target_locale: 'en' })).toEqual({});
  });
  it('both tools declare chaining denied, permissions and capability', () => {
    for (const t of Object.values(AGENT_TOOL_SCHEMAS)) {
      expect(t.chaining).toBe('denied');
      expect(t.permissions.length).toBeGreaterThan(0);
      expect(t.input.additionalProperties).toBe(false);
    }
  });
});
