import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cached, invalidate, __clearTtlCacheForTests } from '../../shared/ttlCache';

beforeEach(() => { __clearTtlCacheForTests(); vi.useRealTimers(); });

describe('ttlCache.cached', () => {
  it('returns the cached value within the TTL (one load)', async () => {
    const load = vi.fn(async () => ({ n: 1 }));
    expect(await cached('k', 1000, load)).toEqual({ n: 1 });
    expect(await cached('k', 1000, load)).toEqual({ n: 1 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reloads after the TTL expires', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => Date.now());
    await cached('k', 1000, load);
    vi.advanceTimersByTime(1001);
    await cached('k', 1000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight request between concurrent callers', async () => {
    let resolve!: (v: string) => void;
    const load = vi.fn(() => new Promise<string>(r => { resolve = r; }));
    const a = cached('k', 1000, load);
    const b = cached('k', 1000, load);
    resolve('done');
    expect(await Promise.all([a, b])).toEqual(['done', 'done']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never caches values rejected by shouldCache (e.g. API errors)', async () => {
    const load = vi.fn(async () => ({ error: { message: 'rate limited' } }));
    await cached('k', 1000, load, v => !(v as any).error);
    await cached('k', 1000, load, v => !(v as any).error);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never caches thrown errors', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('ok');
    await expect(cached('k', 1000, load)).rejects.toThrow('network');
    expect(await cached('k', 1000, load)).toBe('ok');
  });

  it('keeps different keys apart (e.g. different access tokens)', async () => {
    expect(await cached('meta-insights:tokenA:/c1', 1000, async () => 'A')).toBe('A');
    expect(await cached('meta-insights:tokenB:/c1', 1000, async () => 'B')).toBe('B');
  });

  it('invalidate(prefix) forces a fresh load', async () => {
    const load = vi.fn(async () => 'v');
    await cached('meta-insights:t:/c1', 60_000, load);
    invalidate('meta-insights:t:/c1');
    await cached('meta-insights:t:/c1', 60_000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
