/**
 * Idempotency-Key support for creation POSTs (spec §14).
 *
 * Key scope = workspace + route + Idempotency-Key header.
 *   - same key + same body hash  → replay the stored response (no new side effect)
 *   - same key + different body  → 409 IDEMPOTENCY_CONFLICT
 *   - concurrent duplicate while the first is still running → 409 (retryable)
 *
 * Storage is process-local with a 24h TTL. That is correct for a single API
 * process only; a multi-instance deployment needs a shared store (Redis /
 * Postgres) — tracked as a production dependency, not silently assumed.
 */
import { createHash } from 'crypto';
import { ApiError } from './errors';

interface Entry {
  bodyHash: string;
  state: 'in_flight' | 'done';
  status?: number;
  body?: unknown;
  expiresAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 10_000;
const store = new Map<string, Entry>();

export function stableHash(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map(k => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function sweep(now: number) {
  if (store.size < 5000) return;
  for (const [k, v] of store) if (v.expiresAt <= now) store.delete(k);
  // Hard cap: evict oldest entries if still over MAX_ENTRIES.
  while (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function validateIdempotencyKey(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(raw)) {
    throw new ApiError('MALFORMED_REQUEST', 'Idempotency-Key must be 8–128 characters of [A-Za-z0-9._:-]', { fields: { 'Idempotency-Key': 'invalid' } });
  }
  return raw;
}

/**
 * Run `fn` at most once per (scope, key). Returns { status, body, replayed }.
 * Without a key, simply runs `fn`.
 */
export async function withIdempotency<T>(
  scope: { workspaceId: string; userId?: string; route: string },
  key: string | undefined,
  requestBody: unknown,
  fn: () => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T; replayed: boolean }> {
  if (!key) return { ...(await fn()), replayed: false };

  const now = Date.now();
  sweep(now);
  const storeKey = `${scope.workspaceId}|${scope.userId ?? ''}|${scope.route}|${key}`;
  const bodyHash = stableHash(requestBody ?? null);
  const existing = store.get(storeKey);

  if (existing && existing.expiresAt > now) {
    if (existing.bodyHash !== bodyHash) {
      throw new ApiError('IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used with a different request body');
    }
    if (existing.state === 'in_flight') {
      throw new ApiError('IDEMPOTENCY_CONFLICT', 'A request with this Idempotency-Key is still in progress', { retryable: true });
    }
    return { status: existing.status!, body: existing.body as T, replayed: true };
  }

  store.set(storeKey, { bodyHash, state: 'in_flight', expiresAt: now + TTL_MS });
  try {
    const result = await fn();
    store.set(storeKey, { bodyHash, state: 'done', status: result.status, body: result.body, expiresAt: now + TTL_MS });
    return { ...result, replayed: false };
  } catch (err) {
    // A failed attempt must not poison the key; the client may retry.
    store.delete(storeKey);
    throw err;
  }
}

export function __resetIdempotencyForTests() {
  store.clear();
}
