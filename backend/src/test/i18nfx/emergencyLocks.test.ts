/**
 * Durable emergency locks (migration 94 + shared/emergencyLocks/durableLocks).
 *
 * Unit tests use a fake lock source and clock. The multi-instance test runs
 * against a THROWAWAY local Postgres only when EMERGENCY_LOCK_TEST_PG_URL is
 * set (migration 94 applied, see db_migrations/tests/README.md); it is never
 * pointed at Supabase or any shared database.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createDurableLockReader, lockStoreMode, LOCK_STATE_UNKNOWN, MAX_TTL_MS, type LockSource, type LockInForce,
} from '../../shared/emergencyLocks/durableLocks';
import { agentConvertCurrency } from '../../domains/fx/agentConvertTool';
import type { AgentGovernancePort } from '../../domains/localization/translation/agentTool';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import type { Principal } from '../../shared/i18nfx/permissions';

const WS = 'wa';
const AGENT = '11111111-2222-4333-8444-555555555555';

function fakeSource(initial: LockInForce[] = []) {
  const state = { rows: initial, fail: false, calls: 0 };
  const source: LockSource = {
    async inForce() { state.calls++; if (state.fail) throw new Error('db down'); return state.rows; },
  };
  return { source, state };
}

describe('durable lock reader', () => {
  it('defaults to memory mode; only "durable" switches it on', () => {
    expect(lockStoreMode({})).toBe('memory');
    expect(lockStoreMode({ EMERGENCY_LOCK_STORE: 'DURABLE' })).toBe('memory');
    expect(lockStoreMode({ EMERGENCY_LOCK_STORE: 'durable' })).toBe('durable');
  });

  it('reports the most severe lock with its platform code', async () => {
    const { source } = fakeSource([
      { lock_id: 'a', level: 'L1', scope: 'AGENT', reason: 'r' },
      { lock_id: 'g', level: 'L4', scope: 'GLOBAL', reason: 'r' },
      { lock_id: 'w', level: 'L2', scope: 'WORKSPACE', reason: 'r' },
    ]);
    expect(await createDurableLockReader(source).check(WS, AGENT)).toEqual({ code: 'GLOBAL_FROZEN', lock_id: 'g', level: 'L4' });
    expect(await createDurableLockReader(fakeSource([{ lock_id: 'a', level: 'L1', scope: 'AGENT', reason: 'r' }]).source).check(WS, AGENT))
      .toEqual({ code: 'AGENT_FROZEN', lock_id: 'a', level: 'L1' });
  });

  it('treats an unrecognised level as the most severe, not as no lock', async () => {
    const { source } = fakeSource([{ lock_id: 'x', level: 'L9', scope: 'GLOBAL', reason: 'r' }, { lock_id: 'w', level: 'L2', scope: 'WORKSPACE', reason: 'r' }]);
    expect(await createDurableLockReader(source).check(WS)).toMatchObject({ lock_id: 'x', code: 'GLOBAL_FROZEN' });
  });

  it('fails closed when the log cannot be read, and never caches the failure as clear', async () => {
    let t = 0;
    const { source, state } = fakeSource([]);
    const r = createDurableLockReader(source, { ttlMs: 1000, now: () => t });
    expect(await r.check(WS)).toBeNull();
    state.fail = true;
    t = 1500;                                             // cache expired
    expect(await r.check(WS)).toEqual(LOCK_STATE_UNKNOWN);
    t = 1600;                                             // still failing: re-read, still closed
    expect(await r.check(WS)).toEqual(LOCK_STATE_UNKNOWN);
    expect(state.calls).toBe(3);
  });

  it('fails closed on a malformed response', async () => {
    const r = createDurableLockReader({ inForce: async () => null as unknown as LockInForce[] });
    expect(await r.check(WS)).toEqual(LOCK_STATE_UNKNOWN);
  });

  it('caches for at most ttlMs, then sees a newly engaged lock', async () => {
    let t = 0;
    const { source, state } = fakeSource([]);
    const r = createDurableLockReader(source, { ttlMs: 2000, now: () => t });
    expect(await r.check(WS)).toBeNull();
    state.rows = [{ lock_id: 'w', level: 'L2', scope: 'WORKSPACE', reason: 'incident' }];
    t = 1999; expect(await r.check(WS)).toBeNull();       // within the staleness bound
    t = 2000; expect(await r.check(WS)).toMatchObject({ code: 'WORKSPACE_FROZEN' });
  });

  it('caps the cache TTL at 10 s whatever is configured', async () => {
    let t = 0;
    const { source, state } = fakeSource([]);
    const r = createDurableLockReader(source, { ttlMs: 3_600_000, now: () => t });
    await r.check(WS);
    state.rows = [{ lock_id: 'g', level: 'L4', scope: 'GLOBAL', reason: 'x' }];
    t = MAX_TTL_MS; expect(await r.check(WS)).toMatchObject({ code: 'GLOBAL_FROZEN' });
  });

  it('keys the cache by workspace and agent', async () => {
    const seen: Array<[string, string | null]> = [];
    const r = createDurableLockReader({ inForce: async (w, a) => { seen.push([w, a]); return a === AGENT ? [{ lock_id: 'a', level: 'L1', scope: 'AGENT', reason: 'r' }] : []; } });
    expect(await r.check(WS, AGENT)).toMatchObject({ code: 'AGENT_FROZEN' });
    expect(await r.check(WS, 'other-agent')).toBeNull();
    expect(await r.check('wb', AGENT)).toMatchObject({ code: 'AGENT_FROZEN' }); // the SQL function scopes by workspace; the reader passes both through
    expect(seen).toEqual([[WS, AGENT], [WS, 'other-agent'], ['wb', AGENT]]);
  });
});

describe('agent tools honour asynchronous and unreadable lock state', () => {
  const OPS: Principal = { userId: 'ua', workspaceId: WS, orgId: null, role: 'ADMIN', isSuperadmin: false };
  function port(freeze: () => unknown): AgentGovernancePort {
    return {
      agent: vi.fn(async () => ({ id: AGENT, workspace_id: WS, name: 'a', type: 'analytics', status: 'ACTIVE', autonomy_level: 'L2', runtime_controls: { rate_limit: 5 } })),
      capabilities: vi.fn(async () => [{ action: 'convert_currency', allowed_tools: ['convert_currency'] }]),
      activeFreeze: vi.fn(freeze) as AgentGovernancePort['activeFreeze'],
      gates: vi.fn(async () => ({ all_passed: true, blockers: [] })),
      workspacePlan: vi.fn(async () => ({ plan_type: 'GROWTH', subscription_status: 'ACTIVE' })),
      policyCheck: vi.fn(async () => ({ outcome: 'pass', reason: '', rule_id: null })),
      recentRuns: vi.fn(async () => 0),
      runs: { start: vi.fn(async () => true), finish: vi.fn(async () => true), status: vi.fn(async () => 'RUNNING') },
    };
  }
  beforeEach(() => { __resetEvidenceForTests(); process.env.FEATURE_FX_ENABLED = 'true'; __setFxStoreForTests(new MemoryFxStore()); });
  afterEach(() => { __setFxStoreForTests(null); delete process.env.FEATURE_FX_ENABLED; });

  it.each([
    ['an async agent-level (L1) lock', async () => ({ code: 'AGENT_FROZEN', lock_id: 'a', level: 'L1' }), 'AGENT_FROZEN'],
    ['an unreadable lock log', async () => LOCK_STATE_UNKNOWN, 'LOCK_STATE_UNKNOWN'],
    ['a lock check that throws', async () => { throw new Error('boom'); }, 'LOCK_STATE_UNKNOWN'],
  ])('blocks on %s before any run is recorded', async (_n, freeze, code) => {
    const g = port(freeze);
    await expect(agentConvertCurrency(OPS, AGENT, { amount: '1', from: 'USD', to: 'EUR' }, g)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(g.runs.start).not.toHaveBeenCalled();
    expect(g.activeFreeze).toHaveBeenCalledWith(WS, AGENT);
    const blocked = listMemoryEvidence({ type: 'agent.fx.blocked' });
    expect(blocked.at(-1)?.metadata).toMatchObject({ gate: 'emergency_lock', lock: code });
  });
});

// ── Multi-instance test against a throwaway local Postgres ──────────────────
const PG_URL = process.env.EMERGENCY_LOCK_TEST_PG_URL;

describe.skipIf(!PG_URL)('durable locks across two instances (throwaway local Postgres)', () => {
  it('a lock engaged through one connection halts readers on two "instances" within the TTL; release clears them; DB loss fails closed', async () => {
    if (!/@(localhost|127\.0\.0\.1)[:/]|host=\/|^postgres(ql)?:\/\/\/|^postgres(ql)?:\/\/localhost/.test(PG_URL!) && !PG_URL!.startsWith('postgresql:///')) {
      throw new Error('EMERGENCY_LOCK_TEST_PG_URL must point at a local throwaway database');
    }
    const { Pool } = await import('pg');
    const pools = [new Pool({ connectionString: PG_URL, max: 2 }), new Pool({ connectionString: PG_URL, max: 2 }), new Pool({ connectionString: PG_URL, max: 1 })];
    const [poolA, poolB, operator] = pools;
    const src = (pool: InstanceType<typeof Pool>): LockSource => ({
      async inForce(w, a) { return (await pool.query('select lock_id::text, level, scope, reason from autonomy_locks_in_force($1, $2)', [w, a])).rows; },
    });
    const ws = '00000000-0000-0000-0000-00000000c0a1';
    const agent = '00000000-0000-0000-0000-0000000a9e77';
    const actor = '00000000-0000-0000-0000-00000000aaaa';
    let t = 0;
    const A = createDurableLockReader(src(poolA), { ttlMs: 500, now: () => t });
    const B = createDurableLockReader(src(poolB), { ttlMs: 500, now: () => t });
    try {
      await operator.query(`insert into workspaces (id, org_id, name) values ($1, '00000000-0000-0000-0000-0000000000f1', 'ws') on conflict do nothing`, [ws]);
      // Clean baseline for this workspace/agent (release anything a previous run left engaged).
      for (const r of (await operator.query('select lock_id from autonomy_locks_in_force($1, $2)', [ws, agent])).rows) {
        await operator.query('select release_autonomy_lock($1, $2, $3)', [r.lock_id, 'test cleanup', actor]);
      }
      expect(await A.check(ws, agent)).toBeNull();
      expect(await B.check(ws, agent)).toBeNull();

      const lock = (await operator.query(`select engage_autonomy_lock('L1','AGENT',$1,null,$2,'incident drill',$3) as id`, [ws, agent, actor])).rows[0].id;
      t = 500;
      expect(await A.check(ws, agent)).toMatchObject({ code: 'AGENT_FROZEN', lock_id: lock });
      expect(await B.check(ws, agent)).toMatchObject({ code: 'AGENT_FROZEN', lock_id: lock });
      expect(await A.check(ws, '00000000-0000-0000-0000-0000000a9e78')).toBeNull(); // other agent unaffected

      await operator.query('select release_autonomy_lock($1, $2, $3)', [lock, 'drill over', actor]);
      t = 1000;
      expect(await A.check(ws, agent)).toBeNull();
      expect(await B.check(ws, agent)).toBeNull();

      await poolB.end();                       // instance B loses its database
      t = 1500;
      expect(await B.check(ws, agent)).toEqual(LOCK_STATE_UNKNOWN);
      expect(await A.check(ws, agent)).toBeNull();
    } finally {
      await Promise.allSettled(pools.map(p => p.end()));
    }
  });
});
