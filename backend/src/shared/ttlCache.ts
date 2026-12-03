/**
 * ttlCache.ts — small in-memory cache for slow, read-only external calls
 * (e.g. Meta Ads insights), with in-flight de-duplication.
 *
 * Every request to an external API adds hundreds of milliseconds; insights only
 * change every few minutes on Meta's side, so re-fetching them on every page view
 * just makes pages slow. Values are cached for `ttlMs`; concurrent callers for the
 * same key share one request. Failures are never cached.
 */

interface Entry<T> { value: T; expiresAt: number }

const store = new Map<string, Entry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 2000;

export async function cached<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  shouldCache: (value: T) => boolean = () => true,
): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;

  const pending = inFlight.get(key);
  if (pending) return pending as Promise<T>;

  const p = (async () => {
    try {
      const value = await load();
      if (shouldCache(value)) {
        if (store.size >= MAX_ENTRIES) {
          // Drop expired entries first, then the oldest, so memory stays bounded.
          const now = Date.now();
          for (const [k, e] of store) if (e.expiresAt <= now) store.delete(k);
          if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
        }
        store.set(key, { value, expiresAt: Date.now() + ttlMs });
      } else {
        store.delete(key);
      }
      return value;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, p);
  return p;
}

/** Removes cached entries whose key starts with prefix (e.g. after a refresh). */
export function invalidate(prefix: string): void {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k);
}

export function __clearTtlCacheForTests(): void {
  store.clear();
  inFlight.clear();
}
