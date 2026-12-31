/** Durable translation storage: quota ledger semantics, Supabase mapping, orphaned agent runs. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  MemoryQuotaLedger, MemoryVariantStore, SupabaseQuotaLedger, SupabaseVariantStore, STALE_RESERVATION_MINUTES,
  __setTranslationStoresForTests, rowToVariant, variantToRow, type QuotaLedger,
} from '../../domains/localization/translation/store';
import * as quota from '../../domains/localization/translation/quota';
import { reapOrphanedTranslateRuns, type AgentGovernancePort } from '../../domains/localization/translation/agentTool';
import type { TranslationVariant } from '../../domains/localization/translation/variants';
import type { TranslationJob } from '../../domains/localization/translation/orchestrator';

const variant = (over: Partial<TranslationVariant> = {}): TranslationVariant => ({
  variant_id: 'v1', workspace_id: 'w1', created_by: 'u1', translation_job_id: 'j1',
  source_ref: { type: 'post', id: 'p1', revision: '3', verified: true }, source_hash: 'a'.repeat(64),
  source_locale: 'en', target_locale: 'ar', content_class: 'general', risk_class: 'MODERATE', text: 'مرحبا',
  content_hash: 'b'.repeat(64), revision: 1, status: 'MACHINE_DRAFT', review_required: true, qualified_reviewer_required: false,
  model_id: 'opus-mt-en-ar', model_revision: 'r', machine_generated: true, approval_id: null, review_item_id: null,
  submitted_by: null, created_by_agent: 'agent-1', created_at: '2026-12-24T00:00:00.000Z', updated_at: '2026-12-24T00:00:00.000Z', ...over,
});
const job = { job_id: 'j1', workspace_id: 'w1', actor_id: 'u1', purpose: 'draft_assist', content_class: 'general', risk_class: 'MODERATE',
  source_locale: 'en', source_locale_mode: 'manual', target_locale: 'ar', source_hash: 'a'.repeat(64), source_code_points: 5,
  source_ref: { type: 'post', id: 'p1', revision: '3', verified: true }, status: 'COMPLETED', model_id: 'opus-mt-en-ar', model_revision: 'r',
  routing_policy_version: 'rp', protection_version: 'pv', protection_mode: 'tags', glossary_version: 'g', output_hash: 'c'.repeat(64),
  error: null, created_at: '2026-12-24T00:00:00.000Z', completed_at: '2026-12-24T00:00:01.000Z', warnings: [],
} as unknown as TranslationJob;

/** Minimal PostgREST-style fake that records every call. */
function fakeDb(results: Record<string, { data?: unknown; error?: unknown }> = {}) {
  const calls: Array<{ table: string; op: string; args: unknown[]; filters: Array<[string, unknown]> }> = [];
  const builder = (table: string) => {
    const call = { table, op: 'select', args: [] as unknown[], filters: [] as Array<[string, unknown]> };
    calls.push(call);
    const result = () => results[`${table}.${call.op}`] ?? { data: [], error: null };
    const b: any = {
      select: (...a: unknown[]) => { if (call.op === 'select') call.args = a; return b; },
      insert: (...a: unknown[]) => { call.op = 'insert'; call.args = a; return b; },
      upsert: (...a: unknown[]) => { call.op = 'upsert'; call.args = a; return b; },
      update: (...a: unknown[]) => { call.op = 'update'; call.args = a; return b; },
      eq: (c: string, v: unknown) => { call.filters.push([c, v]); return b; },
      in: (c: string, v: unknown) => { call.filters.push([c, v]); return b; },
      lt: (c: string, v: unknown) => { call.filters.push([c, v]); return b; },
      order: () => b, limit: () => b,
      maybeSingle: async () => result(),
      then: (res: any, rej: any) => Promise.resolve(result()).then(res, rej),
    };
    return b;
  };
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = { from: builder, rpc: async (fn: string, args: Record<string, unknown>) => { rpcCalls.push({ fn, args }); return results[`rpc.${fn}`] ?? { data: null, error: { code: 'X' } }; } };
  return { db: async () => db as any, calls, rpcCalls };
}

describe('quota ledger semantics (memory; mirrors translation_quota_reserve)', () => {
  let l: QuotaLedger;
  beforeEach(() => { l = new MemoryQuotaLedger(); });

  it('enforces the limit, is idempotent per key, and counts committed actual characters', async () => {
    expect((await l.reserve('w', 'k1', '2026-12', 60, 100)).ok).toBe(true);
    expect(await l.reserve('w', 'k1', '2026-12', 60, 100)).toMatchObject({ ok: true, idempotent: true });
    expect((await l.reserve('w', 'k2', '2026-12', 50, 100)).ok).toBe(false);
    await l.commit('w', 'k1', 30);
    expect((await l.reserve('w', 'k2', '2026-12', 50, 100)).ok).toBe(true);
    expect(await l.usage('w', '2026-12')).toEqual({ committed: 30, reserved: 50 });
    expect((await l.reserve('other', 'k9', '2026-12', 100, 100)).ok).toBe(true);   // per workspace
  });

  it('settles each key once; a released key cannot be reused; stale reservations stop counting', async () => {
    await l.reserve('w', 'k1', '2026-12', 40, 100);
    await l.release('w', 'k1');
    await l.commit('w', 'k1', 40);                                   // no effect after release
    expect(await l.usage('w', '2026-12')).toEqual({ committed: 0, reserved: 0 });
    expect((await l.reserve('w', 'k1', '2026-12', 40, 100)).ok).toBe(false);
    vi.useFakeTimers();
    try {
      await l.reserve('w', 'k2', '2026-12', 100, 100);
      expect((await l.reserve('w', 'k3', '2026-12', 1, 100)).ok).toBe(false);
      vi.advanceTimersByTime((STALE_RESERVATION_MINUTES + 1) * 60_000);
      expect((await l.reserve('w', 'k3', '2026-12', 1, 100)).ok).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('quota.reserve fails closed when the ledger is unavailable', async () => {
    const broken: QuotaLedger = { reserve: async () => { throw new Error('db down'); }, commit: async () => {}, release: async () => {}, usage: async () => ({ committed: 0, reserved: 0 }) };
    __setTranslationStoresForTests({ ledger: broken });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(quota.reserve('w', 'k', 10)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    err.mockRestore();
    quota.__resetQuotaForTests();
  });

  it('quota.commit/release never throw; failures are logged for reconciliation', async () => {
    const broken: QuotaLedger = { reserve: async () => ({ ok: true }), commit: async () => { throw new Error('x'); }, release: async () => { throw new Error('x'); }, usage: async () => ({ committed: 0, reserved: 0 }) };
    __setTranslationStoresForTests({ ledger: broken });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(quota.commit('w', 'k', 10)).resolves.toBeUndefined();
    await expect(quota.release('w', 'k')).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('commit failed'), expect.objectContaining({ key: 'k' }));
    err.mockRestore();
    quota.__resetQuotaForTests();
  });
});

describe('Supabase stores (mapping and conditions)', () => {
  it('the ledger reserves through the database function with the stale window', async () => {
    const f = fakeDb({ 'rpc.translation_quota_reserve': { data: { ok: true, used: 10, limit: 100 }, error: null } });
    const out = await new SupabaseQuotaLedger(f.db).reserve('w', 'k', '2026-12', 10, 100);
    expect(out.ok).toBe(true);
    expect(f.rpcCalls[0]).toEqual({ fn: 'translation_quota_reserve', args: { p_workspace: 'w', p_key: 'k', p_period: '2026-12', p_chars: 10, p_limit: 100, p_stale_minutes: STALE_RESERVATION_MINUTES } });
    await expect(new SupabaseQuotaLedger(fakeDb().db).reserve('w', 'k', '2026-12', 10, 100)).rejects.toThrow(/translation_quota_reserve failed/);
  });

  it('commit only settles a RESERVED row of the same workspace and key', async () => {
    const f = fakeDb({ 'translation_quota_ledger.update': { data: null, error: null } });
    await new SupabaseQuotaLedger(f.db).commit('w', 'k', 7);
    expect(f.calls[0].args[0]).toMatchObject({ state: 'COMMITTED', actual_chars: 7 });
    expect(f.calls[0].filters).toEqual([['workspace_id', 'w'], ['request_key', 'k'], ['state', 'RESERVED']]);
  });

  it('a draft is stored with its job metadata, and the job row never carries text', async () => {
    const f = fakeDb({ 'translation_jobs.upsert': { error: null }, 'translation_variants.insert': { error: null } });
    await new SupabaseVariantStore(f.db).insert(variant(), job);
    const jobRow = f.calls.find(c => c.table === 'translation_jobs')!.args[0] as Record<string, unknown>;
    expect(JSON.stringify(jobRow)).not.toMatch(/مرحبا|text|body/);
    expect(f.calls.find(c => c.table === 'translation_variants')!.args[0]).toMatchObject({ body: 'مرحبا', created_by_agent: 'agent-1', review_item_id: null });
  });

  it('updates are conditional on revision and status, and never rewrite the source binding', async () => {
    const f = fakeDb({ 'translation_variants.update': { data: [], error: null } });
    const ok = await new SupabaseVariantStore(f.db).update(variant({ revision: 2, status: 'HUMAN_EDITED' }), { revision: 1, status: 'MACHINE_DRAFT' });
    expect(ok).toBe(false);                                         // nobody matched: conflict
    const call = f.calls.find(c => c.op === 'update')!;
    expect(call.filters).toEqual([['variant_id', 'v1'], ['workspace_id', 'w1'], ['revision', 1], ['status', 'MACHINE_DRAFT']]);
    for (const k of ['translation_job_id', 'source_hash', 'workspace_id', 'variant_id', 'created_at']) expect(call.args[0]).not.toHaveProperty(k);
  });

  it('round-trips a draft; stored source references are not treated as verified', () => {
    const back = rowToVariant(variantToRow(variant()));
    expect(back).toEqual({ ...variant(), source_ref: { type: 'post', id: 'p1', revision: '3', verified: false } });
  });

  it('memory store applies the same optimistic check', async () => {
    const s = new MemoryVariantStore();
    await s.insert(variant(), job);
    expect(await s.update(variant({ revision: 2 }), { revision: 1, status: 'MACHINE_DRAFT' })).toBe(true);
    expect(await s.update(variant({ revision: 2 }), { revision: 1, status: 'MACHINE_DRAFT' })).toBe(false);
    expect(await s.get('v1', 'other-ws')).toBeNull();
  });
});

describe('orphaned agent translation runs', () => {
  it('closes RUNNING runs older than the cutoff as FAILED, conditionally', async () => {
    const finished: string[] = [];
    const port = {
      runs: { finish: vi.fn(async (id: string) => { if (id === 'paused-meanwhile') return false; finished.push(id); return true; }) },
      orphanedRuns: vi.fn(async () => ['r1', 'r2', 'paused-meanwhile']),
    } as unknown as AgentGovernancePort & { orphanedRuns: (c: string) => Promise<string[]> };
    expect(await reapOrphanedTranslateRuns(30, port)).toBe(2);
    expect(finished).toEqual(['r1', 'r2']);
    const cutoff = Date.parse((port.orphanedRuns as any).mock.calls[0][0]);
    expect(Date.now() - cutoff).toBeGreaterThanOrEqual(30 * 60_000 - 1000);
    expect((port.runs.finish as any).mock.calls[0][1]).toBe('FAILED');
  });
});
