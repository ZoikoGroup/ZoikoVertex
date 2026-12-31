/** Review Queue integration, Agent Studio tool, cross-tenant isolation. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../domains/localization/translation/client', () => {
  class TranslationServiceError extends Error { constructor(m: string, public kind: string) { super(m); } }
  return { TranslationServiceError, translationService: { capabilities: vi.fn(), detect: vi.fn(), translate: vi.fn() } };
});
import { translationService } from '../../domains/localization/translation/client';
import * as orch from '../../domains/localization/translation/orchestrator';
import * as quota from '../../domains/localization/translation/quota';
import {
  createVariant, editVariant, listVariants, submitVariantForReview, syncVariantReview, __resetVariantsForTests, type ReviewQueuePort,
} from '../../domains/localization/translation/variants';
import { agentTranslate, type AgentGovernancePort, type AgentRecord } from '../../domains/localization/translation/agentTool';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import type { Principal } from '../../shared/i18nfx/permissions';

const svc = translationService as any;
const A: Principal = { userId: 'ua', workspaceId: 'wa', orgId: null, role: 'CREATOR', isSuperadmin: false };
const A2: Principal = { ...A, userId: 'ua2' };
const B: Principal = { userId: 'ub', workspaceId: 'wb', orgId: null, role: 'WORKSPACE_OWNER', isSuperadmin: false };
// Running an agent's tool needs an agent-operator role that can also create drafts.
const OPS: Principal = { ...A, role: 'ADMIN' };

function fakeQueue(qualified: string[] = []) {
  const items = new Map<string, any>();
  const port: ReviewQueuePort = {
    create: vi.fn(async (input) => { const id = `ri-${items.size + 1}`; items.set(id, { id, status: 'PENDING_REVIEW', ...input }); return { id }; }),
    get: vi.fn(async (id, tenant) => { const i = items.get(id); return i && i.tenant_id === tenant ? i : null; }),
    approvers: vi.fn(async (id) => items.get(id)?.approvers ?? []),
    qualifiedReviewers: vi.fn(async (_w, _l, ids: string[]) => ids.filter(i => qualified.includes(i))),
  };
  return { port, items };
}

async function completedJob(p: Principal) {
  const { job } = await orch.createTranslation(p, { source_text: 'Hello team', source_locale: 'en', target_locale: 'ar' });
  for (let i = 0; i < 50 && orch.getTranslation(p, job.job_id).status === 'PROCESSING'; i++) await new Promise(r => setTimeout(r, 5));
  return job.job_id;
}

beforeEach(() => {
  vi.clearAllMocks();
  orch.__resetJobsForTests(); orch.__resetCapabilityCacheForTests(); quota.__resetQuotaForTests();
  __resetVariantsForTests(); __resetEvidenceForTests();
  process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
  svc.capabilities.mockResolvedValue({ models: [{ model_id: 'opus-mt-en-ar', family: 'marian', revision: 'r', license: 'Apache-2.0', pairs: [['en', 'ar']], enabled: true, loaded: true }] });
  svc.translate.mockImplementation(async ({ segments }: any) => ({ model_id: 'opus-mt-en-ar', revision: 'r', device: 'cpu', latency_ms: 1, translations: segments.map((s: string) => `AR(${s})`) }));
});

describe('Review Queue integration', () => {
  it('submits a pinned snapshot, and only an approval of that exact revision counts', async () => {
    const { port, items } = fakeQueue();
    const v = await createVariant(A, await completedJob(A), {});
    const sub = await submitVariantForReview(A, v.variant_id, 1, port);
    expect(sub.status).toBe('REVIEW_PENDING');
    const item = items.get(sub.review_item_id!);
    expect(item).toMatchObject({ item_type: 'workflow_output', source_module: 'translation', workspace_id: 'wa', tenant_id: 'wa', submitted_by: 'ua' });
    expect(item.content_snapshot).toMatchObject({ revision: 1, content_hash: v.content_hash, machine_generated: true });

    item.status = 'APPROVED'; item.approvers = ['reviewer-1'];
    const approved = await syncVariantReview(A, v.variant_id, port);
    expect(approved.status).toBe('APPROVED');
    expect(approved.approval_id).toBe(item.id);

    // Editing afterwards voids approval and the review link.
    const edited = await editVariant(A, v.variant_id, 'Edited text', 1);
    expect(edited).toMatchObject({ status: 'HUMAN_EDITED', approval_id: null, review_item_id: null, revision: 2 });
    expect(listMemoryEvidence().map(e => e.event_type)).toEqual(expect.arrayContaining(['variant.submitted_for_review', 'variant.approved']));
  });

  it('ignores an approval whose snapshot does not match the current content', async () => {
    const { port, items } = fakeQueue();
    const v = await createVariant(A, await completedJob(A), {});
    const sub = await submitVariantForReview(A, v.variant_id, 1, port);
    const item = items.get(sub.review_item_id!);
    item.content_snapshot.content_hash = 'tampered';
    item.status = 'APPROVED';
    expect((await syncVariantReview(A, v.variant_id, port)).status).toBe('REVIEW_PENDING');
  });

  it('rejects stale revisions and double submission; queue outage is reported', async () => {
    const { port } = fakeQueue();
    const v = await createVariant(A, await completedJob(A), {});
    await expect(submitVariantForReview(A, v.variant_id, 7, port)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    await submitVariantForReview(A, v.variant_id, 1, port);
    await expect(submitVariantForReview(A, v.variant_id, 1, port)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const v2 = await createVariant(A, await completedJob(A), {});
    const down: ReviewQueuePort = { create: async () => { throw new Error('db down'); }, get: async () => null, approvers: async () => [], qualifiedReviewers: async () => [] };
    await expect(submitVariantForReview(A, v2.variant_id, 1, down)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('separation of duties on translation approval', () => {
  it('an approval by the draft creator/submitter does not count; an independent approver does', async () => {
    const { port, items } = fakeQueue();
    const v = await createVariant(A, await completedJob(A), {});
    const sub = await submitVariantForReview(A, v.variant_id, 1, port);
    const item = items.get(sub.review_item_id!);
    item.status = 'APPROVED'; item.approvers = ['ua'];               // self-approval
    expect((await syncVariantReview(A, v.variant_id, port)).status).toBe('REVIEW_PENDING');
    expect(listMemoryEvidence().some(e => e.event_type === 'variant.approval_rejected_self')).toBe(true);
    item.approvers = ['ua', 'reviewer-2'];
    expect((await syncVariantReview(A, v.variant_id, port)).status).toBe('APPROVED');
  });

  it('stays pending (fails closed) when approvers cannot be read', async () => {
    const { port, items } = fakeQueue();
    const v = await createVariant(A, await completedJob(A), {});
    const sub = await submitVariantForReview(A, v.variant_id, 1, port);
    items.get(sub.review_item_id!).status = 'APPROVED';
    (port.approvers as any).mockRejectedValueOnce(new Error('db down'));
    expect((await syncVariantReview(A, v.variant_id, port)).status).toBe('REVIEW_PENDING');
  });

  it('HIGH-risk drafts need an independent approver who is a qualified reviewer', async () => {
    const { port, items } = fakeQueue(['linguist-1']);
    const { job } = await orch.createTranslation(A, { source_text: 'Terms apply', source_locale: 'en', target_locale: 'ar', content_class: 'legal' });
    for (let i = 0; i < 50 && orch.getTranslation(A, job.job_id).status === 'PROCESSING'; i++) await new Promise(r => setTimeout(r, 5));
    const v = await createVariant(A, job.job_id, {});
    expect(v).toMatchObject({ risk_class: 'HIGH', qualified_reviewer_required: true });
    const sub = await submitVariantForReview(A, v.variant_id, 1, port);
    const item = items.get(sub.review_item_id!);
    item.status = 'APPROVED'; item.approvers = ['reviewer-2'];        // independent but not qualified
    expect((await syncVariantReview(A, v.variant_id, port)).status).toBe('REVIEW_PENDING');
    expect(listMemoryEvidence().some(e => e.event_type === 'variant.approval_needs_qualified_reviewer')).toBe(true);
    item.approvers = ['reviewer-2', 'linguist-1'];
    expect((await syncVariantReview(A, v.variant_id, port)).status).toBe('APPROVED');
  });

  it('the default Review Queue port has no qualified-reviewer roster, so HIGH-risk approval fails closed', async () => {
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    const src = readFileSync(join(__dirname, '../../domains/localization/translation/variants.ts'), 'utf8');
    expect(src).toMatch(/qualifiedReviewers: async \(\) => \[\]/);
  });
});

describe('cross-tenant isolation', () => {
  it('another workspace cannot see, edit, submit or sync a variant, nor read the job', async () => {
    const { port } = fakeQueue();
    const jobId = await completedJob(A);
    const v = await createVariant(A, jobId, {});
    expect(await listVariants(B)).toEqual([]);
    await expect(editVariant(B, v.variant_id, 'x', 1)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(submitVariantForReview(B, v.variant_id, 1, port)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(syncVariantReview(B, v.variant_id, port)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(() => orch.getTranslation(B, jobId)).toThrow();
    expect(() => orch.getTranslation(A2, jobId)).toThrow();          // same workspace, other user: results are user-bound
    await expect(createVariant(B, jobId, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('review sync only reads items from the caller tenant', async () => {
    const { port } = fakeQueue();
    const v = await createVariant(A, await completedJob(A), {});
    await submitVariantForReview(A, v.variant_id, 1, port);
    await syncVariantReview(A, v.variant_id, port);
    expect((port.get as any).mock.calls.every(([, t]: [string, string]) => t === 'wa')).toBe(true);
  });
});

describe('Agent Studio translation tool (governed)', () => {
  const AGENT = '11111111-2222-4333-8444-555555555555';
  const body = { source_text: 'Hello team', source_locale: 'en', target_locale: 'ar' };
  const flush = async () => { for (let i = 0; i < 60; i++) await new Promise(r => setTimeout(r, 5)); };

  function governance(over: Partial<AgentRecord> = {}, opts: {
    caps?: Array<{ action: string; allowed_tools: string[] }>; freeze?: boolean; gates?: boolean;
    plan?: { plan_type: string; subscription_status?: string } | null; policy?: string; runStart?: boolean;
    recent?: number | 'error';
  } = {}) {
    const runs = new Map<string, { status: string; notes: string[] }>();
    const port: AgentGovernancePort = {
      agent: vi.fn(async () => ({ id: AGENT, workspace_id: 'wa', name: 'Localizer', type: 'content', status: 'ACTIVE', autonomy_level: 'L2', runtime_controls: { rate_limit: 5 }, ...over })),
      capabilities: vi.fn(async () => opts.caps ?? [{ action: 'translate', allowed_tools: ['translate'] }]),
      activeFreeze: vi.fn(() => (opts.freeze ? { code: 'WORKSPACE_FROZEN', lock_id: 'lk1', level: 'L2' } : null)),
      gates: vi.fn(async () => ({ all_passed: opts.gates ?? true, blockers: opts.gates === false ? ['Prompt: Agent must use an approved prompt version'] : [] })),
      workspacePlan: vi.fn(async () => (opts.plan === undefined ? { plan_type: 'GROWTH', subscription_status: 'ACTIVE' } : opts.plan)),
      policyCheck: vi.fn(async () => ({ outcome: opts.policy ?? 'pass', reason: 'r', rule_id: opts.policy && opts.policy !== 'pass' ? 'rule-9' : null })),
      recentRuns: vi.fn(async () => { if (opts.recent === 'error') throw new Error('db'); return opts.recent ?? 0; }),
      runs: {
        start: vi.fn(async (r) => { if (opts.runStart === false) return false; runs.set(r.run_id, { status: 'RUNNING', notes: [] }); return true; }),
        finish: vi.fn(async (id, status, note, _extra, from = ['RUNNING']) => {
          const r = runs.get(id)!; if (!from.includes(r.status)) return false;
          r.status = status; r.notes.push(note); return true;
        }),
        status: vi.fn(async (id) => runs.get(id)?.status ?? null),
      },
    };
    return { port, runs };
  }

  it('records an Operations run first, then produces a review-required draft attributed to the agent', async () => {
    const { port, runs } = governance();
    const out = await agentTranslate(OPS, AGENT, body, port);
    expect(out.job).toMatchObject({ purpose: 'draft_assist', source_ref: { type: 'agent', id: AGENT, verified: false } });
    expect((port.runs.start as any).mock.invocationCallOrder[0]).toBeLessThan(svc.translate.mock.invocationCallOrder[0]);
    await flush();
    expect(runs.get(out.run_id)?.status).toBe('WAITING_HUMAN_REVIEW');
    const drafts = await listVariants(A);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ status: 'MACHINE_DRAFT', created_by_agent: AGENT, review_required: true, approval_id: null, submitted_by: null });
    const types = listMemoryEvidence().map(e => e.event_type);
    expect(types).toEqual(expect.arrayContaining(['agent.translation.requested', 'agent.translation.draft_created', 'variant.created']));
    // Evidence never carries the text.
    expect(JSON.stringify(listMemoryEvidence())).not.toContain('Hello team');
  });

  it.each([
    ['other workspace', { workspace_id: 'wb' }, {}, 'NOT_FOUND', null],
    ['not ACTIVE', { status: 'PAUSED' }, {}, 'FORBIDDEN', 'agent_state'],
    ['suspended', { status: 'SUSPENDED' }, {}, 'FORBIDDEN', 'agent_state'],
    ['emergency lock', {}, { freeze: true }, 'FORBIDDEN', 'emergency_lock'],
    ['no capability', {}, { caps: [] }, 'PURPOSE_NOT_PERMITTED', 'capability'],
    ['tool disabled', {}, { caps: [{ action: 'translate', allowed_tools: [] }] }, 'PURPOSE_NOT_PERMITTED', 'capability'],
    ['L4 on free plan', { autonomy_level: 'L4' }, { plan: { plan_type: 'FREE' } }, 'ENTITLEMENT_REQUIRED', 'entitlement'],
    ['L5 plan unknown', { autonomy_level: 'L5' }, { plan: null }, 'ENTITLEMENT_REQUIRED', 'entitlement'],
    ['governance gate failing', {}, { gates: false }, 'FORBIDDEN', 'governance_gates'],
    ['policy block', {}, { policy: 'block' }, 'CONTENT_BLOCKED', 'policy'],
    ['policy engine unavailable', {}, { policy: 'hold_for_review' }, 'CONTENT_BLOCKED', 'policy'],
    ['run cannot be recorded', {}, { runStart: false }, 'PROVIDER_UNAVAILABLE', 'audit'],
    ['no rate limit configured', { runtime_controls: {} }, {}, 'FORBIDDEN', 'rate_limit'],
    ['hourly rate limit reached', {}, { recent: 5 }, 'QUOTA_EXCEEDED', 'rate_limit'],
    ['rate limit cannot be counted', {}, { recent: 'error' }, 'PROVIDER_UNAVAILABLE', 'rate_limit'],
  ] as const)('refuses before any model call: %s', async (_n, over, opts, code, gate) => {
    const { port } = governance(over as any, opts as any);
    await expect(agentTranslate(OPS, AGENT, body, port)).rejects.toMatchObject({ code });
    expect(svc.translate).not.toHaveBeenCalled();
    expect(await listVariants(A)).toEqual([]);
    if (gate) expect(listMemoryEvidence().some(e => e.event_type === 'agent.translation.blocked' && e.metadata?.gate === gate)).toBe(true);
  });

  it.each(['CREATOR', 'PUBLISHER', 'BRAND_REVIEWER', 'AGENT_OPERATOR', 'VIEWER'])('role %s cannot run an agent tool', async (role) => {
    const { port } = governance();
    await expect(agentTranslate({ ...A, role }, AGENT, body, port)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(port.agent).not.toHaveBeenCalled();
    expect(svc.translate).not.toHaveBeenCalled();
  });

  it('discards the result if the agent is paused or loses the capability while the model runs', async () => {
    for (const change of ['pause', 'capability'] as const) {
      __resetVariantsForTests(); orch.__resetJobsForTests();
      let release!: () => void;
      svc.translate.mockImplementationOnce(({ segments }: any) => new Promise(r => { release = () => r({ model_id: 'opus-mt-en-ar', revision: 'r', device: 'cpu', latency_ms: 1, translations: segments.map((x: string) => `AR(${x})`) }); }));
      const { port, runs } = governance();
      const out = await agentTranslate(OPS, AGENT, { ...body, source_text: `Hello ${change}` }, port);
      if (change === 'pause') (port.agent as any).mockResolvedValue({ id: AGENT, workspace_id: 'wa', name: 'L', type: 'content', status: 'PAUSED', autonomy_level: 'L2' });
      else (port.capabilities as any).mockResolvedValue([]);
      await new Promise(r => setTimeout(r, 5)); release(); await flush();
      expect(await listVariants(A)).toEqual([]);
      expect(runs.get(out.run_id)?.status).toBe('STOPPED');
    }
  });

  it('a repeated identical request reuses the existing draft instead of creating another', async () => {
    const { port } = governance();
    await agentTranslate(OPS, AGENT, body, port); await flush();
    const again = await agentTranslate(OPS, AGENT, body, port); await flush();
    expect(again.status).toBe(200);
    expect(await listVariants(A)).toHaveLength(1);
    expect(listMemoryEvidence().some(e => e.event_type === 'agent.translation.draft_reused')).toBe(true);
  });

  it('L4 agent on an entitled plan is allowed', async () => {
    const { port } = governance({ autonomy_level: 'L4' }, { plan: { plan_type: 'ENTERPRISE', subscription_status: 'ACTIVE' } });
    await expect(agentTranslate(OPS, AGENT, body, port)).resolves.toBeTruthy();
  });

  it('discards the result when an operator holds the run or a kill switch engages mid-flight', async () => {
    let release!: () => void;
    svc.translate.mockImplementationOnce(({ segments }: any) => new Promise(r => { release = () => r({ model_id: 'opus-mt-en-ar', revision: 'r', device: 'cpu', latency_ms: 1, translations: segments.map((x: string) => `AR(${x})`) }); }));
    const { port, runs } = governance();
    const out = await agentTranslate(OPS, AGENT, body, port);
    runs.get(out.run_id)!.status = 'PAUSED';                     // operator Hold/Pause from Operations
    await new Promise(r => setTimeout(r, 5)); release(); await flush();
    expect(await listVariants(A)).toEqual([]);
    expect(listMemoryEvidence().some(e => e.event_type === 'agent.translation.discarded')).toBe(true);
  });

  it('still applies DLP; the run is closed as POLICY_BLOCKED', async () => {
    const { port, runs } = governance();
    await expect(agentTranslate(OPS, AGENT, { ...body, source_text: 'key sk-abcdefghijklmnopqrstuvwxyz123456' }, port)).rejects.toMatchObject({ code: 'CONTENT_BLOCKED' });
    expect([...runs.values()].map(r => r.status)).toEqual(['POLICY_BLOCKED']);
  });

  it('a model failure closes the run as FAILED with no draft', async () => {
    svc.translate.mockRejectedValue(Object.assign(new Error('down'), { kind: 'UNAVAILABLE' }));
    const { port, runs } = governance();
    const out = await agentTranslate(OPS, AGENT, body, port);
    await flush();
    expect(runs.get(out.run_id)?.status).toBe('FAILED');
    expect(await listVariants(A)).toEqual([]);
  });

  it('the tool module cannot reach publishing or execution code', async () => {
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    for (const f of ['agentTool.ts', 'variants.ts', 'orchestrator.ts']) {
      const src = readFileSync(join(__dirname, '../../domains/localization/translation', f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // code only, not comments
      expect(src).not.toMatch(/publish_intents|executionService|ExecutionService|execution\.requested|publishIntent|connected_accounts/);
    }
  });
});
