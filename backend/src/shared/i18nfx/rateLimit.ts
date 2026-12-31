/**
 * Per-user request rate limits for the i18n/FX write endpoints (spec §15:
 * "request size/rate limits").
 *
 * The platform's planRateLimit only limits API-key callers (signed-in users
 * pass straight through), and the i18n/FX routes refuse API keys, so without
 * this nothing limits how often a signed-in user can start translations or
 * record conversions.
 *
 * Fixed 60-second window per (bucket, workspace, user). In process memory:
 * with N instances the effective limit is up to N× per user. A shared
 * (Redis) limiter is a pre-production item (report §24).
 */
import type { RequestHandler } from 'express';

export type RateBucketName = 'translate' | 'fx_convert' | 'agent_tool';

const DEFAULTS: Record<RateBucketName, { env: string; perMinute: number }> = {
  translate:  { env: 'I18N_FX_RATE_TRANSLATE_PER_MIN', perMinute: 30 },
  fx_convert: { env: 'I18N_FX_RATE_FX_CONVERT_PER_MIN', perMinute: 60 },
  agent_tool: { env: 'I18N_FX_RATE_AGENT_TOOL_PER_MIN', perMinute: 30 },
};

export function limitFor(bucket: RateBucketName, env: NodeJS.ProcessEnv = process.env): number {
  const d = DEFAULTS[bucket];
  const n = Number(env[d.env]);
  return Number.isInteger(n) && n > 0 && n <= 10_000 ? n : d.perMinute;
}

const WINDOW_MS = 60_000;
const windows = new Map<string, { count: number; resetAt: number }>();
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
}, WINDOW_MS);
sweeper.unref?.();

export function userRateLimit(bucket: RateBucketName, opts: { now?: () => number } = {}): RequestHandler {
  const now = opts.now ?? Date.now;
  return (req, res, next) => {
    const u = (req as unknown as { user?: { id?: string; workspace_id?: string } }).user;
    if (!u?.id) { next(); return; }            // authenticate runs first; 401 is its job
    const key = `${bucket}|${u.workspace_id ?? '-'}|${u.id}`;
    const t = now();
    let w = windows.get(key);
    if (!w || w.resetAt <= t) { w = { count: 0, resetAt: t + WINDOW_MS }; windows.set(key, w); }
    const max = limitFor(bucket);
    if (w.count >= max) {
      const retry = Math.max(1, Math.ceil((w.resetAt - t) / 1000));
      res.setHeader('Retry-After', String(retry));
      res.status(429).json({
        success: false,
        error: { code: 'QUOTA_EXCEEDED', message_key: 'errors.quota_exceeded', message: 'Too many requests; try again shortly', retryable: true, details: { limit_per_minute: max, retry_after_seconds: retry } },
      });
      return;
    }
    w.count += 1;
    next();
  };
}

export function __resetRateLimitsForTests(): void { windows.clear(); }
