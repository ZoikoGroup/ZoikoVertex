/**
 * Durable, multi-instance emergency autonomy locks (Control Matrix §16.7).
 *
 * STATUS: PROPOSAL, off by default. Today the Emergency Autonomy Lock Center
 * keeps locks in one process's memory (autonomyController.lockStore), so a
 * lock engaged on one instance does not stop agents on another, and every
 * lock is lost on restart. This module reads the append-only log from
 * migration 94 (`autonomy_lock_events`), which every instance shares.
 *
 *   EMERGENCY_LOCK_STORE=memory   (default) in-memory locks only: today's behaviour
 *   EMERGENCY_LOCK_STORE=durable  in-memory locks AND the durable log are honoured
 *
 * Only the governed i18n/FX agent tools consult it. The Lock Center's own
 * engage/release endpoints are NOT changed: whether they write to this log is
 * a platform decision (Platform owner + Architecture). Until then a durable
 * lock is engaged by an operator with the service role, e.g.
 *   select engage_autonomy_lock('L4','GLOBAL',null,null,null,'<reason>','<actor uuid>');
 *
 * Guarantees:
 *   * fail closed: if the log cannot be read, the caller is told a lock is in
 *     force (code LOCK_STATE_UNKNOWN), never that there is none;
 *   * bounded staleness: results are cached per (workspace, agent) for at most
 *     `ttlMs` (default 2 s, capped at 10 s), so a lock engaged anywhere halts
 *     every instance within that window; an error is never cached as "clear".
 */

export interface LockInForce {
  lock_id: string;
  level: string;          // L1..L4
  scope: string;          // AGENT | WORKSPACE | ORG | GLOBAL
  reason: string;
}

export interface Freeze { code: string; lock_id: string; level: string }

/** Where locks in force are read from. Must throw (not return []) on failure. */
export interface LockSource {
  inForce(workspaceId: string, agentId: string | null): Promise<LockInForce[]>;
}

export type LockStoreMode = 'memory' | 'durable';

export function lockStoreMode(env: NodeJS.ProcessEnv = process.env): LockStoreMode {
  return env.EMERGENCY_LOCK_STORE === 'durable' ? 'durable' : 'memory';
}

const CODES: Record<string, string> = { L4: 'GLOBAL_FROZEN', L3: 'ORG_FROZEN', L2: 'WORKSPACE_FROZEN', L1: 'AGENT_FROZEN' };
const SEVERITY: Record<string, number> = { L4: 4, L3: 3, L2: 2, L1: 1 };
export const LOCK_STATE_UNKNOWN: Freeze = { code: 'LOCK_STATE_UNKNOWN', lock_id: 'unavailable', level: 'unknown' };
export const MAX_TTL_MS = 10_000;

export interface DurableLockReader {
  /** The most severe lock binding this workspace (and agent), LOCK_STATE_UNKNOWN if unreadable, else null. */
  check(workspaceId: string, agentId?: string | null): Promise<Freeze | null>;
  clear(): void;
}

export function createDurableLockReader(source: LockSource, opts: { ttlMs?: number; now?: () => number } = {}): DurableLockReader {
  const ttl = Math.min(Math.max(opts.ttlMs ?? 2000, 0), MAX_TTL_MS);
  const now = opts.now ?? Date.now;
  const cache = new Map<string, { at: number; value: Freeze | null }>();

  return {
    async check(workspaceId, agentId = null) {
      const key = `${workspaceId}|${agentId ?? ''}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttl) return hit.value;
      let rows: LockInForce[];
      try {
        rows = await source.inForce(workspaceId, agentId);
        if (!Array.isArray(rows)) throw new Error('lock source returned a non-array');
      } catch {
        cache.delete(key);          // never serve a stale "clear" after a failure
        return LOCK_STATE_UNKNOWN;
      }
      const top = [...rows].sort((a, b) => (SEVERITY[b.level] ?? 5) - (SEVERITY[a.level] ?? 5))[0];
      // An unrecognised level is treated as the most severe, not ignored.
      const value: Freeze | null = top ? { code: CODES[top.level] ?? 'GLOBAL_FROZEN', lock_id: top.lock_id, level: top.level } : null;
      cache.set(key, { at: now(), value });
      if (cache.size > 5000) cache.delete(cache.keys().next().value as string);
      return value;
    },
    clear() { cache.clear(); },
  };
}

/** Supabase source (service role): calls autonomy_locks_in_force() from migration 94. */
export async function supabaseLockSource(): Promise<LockSource> {
  const { supabaseAdmin } = await import('../supabase');
  return {
    async inForce(workspaceId, agentId) {
      const { data, error } = await supabaseAdmin.rpc('autonomy_locks_in_force', { p_workspace_id: workspaceId, p_agent_id: agentId });
      if (error) throw new Error(`autonomy_locks_in_force failed: ${error.code ?? 'unknown'}`);
      return (data ?? []) as LockInForce[];
    },
  };
}

let shared: DurableLockReader | null = null;

/** Process-wide reader for the configured store, or null in memory mode. */
export async function durableLockReader(env: NodeJS.ProcessEnv = process.env): Promise<DurableLockReader | null> {
  if (lockStoreMode(env) !== 'durable') return null;
  if (!shared) {
    const ttl = Number(env.EMERGENCY_LOCK_CACHE_MS);
    shared = createDurableLockReader(await supabaseLockSource(), { ttlMs: Number.isFinite(ttl) ? ttl : undefined });
  }
  return shared;
}

export function __resetDurableLocksForTests(): void { shared = null; }
