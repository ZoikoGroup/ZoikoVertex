/**
 * API contract tests over real HTTP (ephemeral port): feature flags, error
 * envelope, auth, tenant scoping, idempotency, If-Match. Fake authenticate
 * middleware stands in for Supabase auth; no network or DB.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { registerI18nFxRoutes } from '../../domains/localization/routes';
import { __resetIdempotencyForTests } from '../../shared/i18nfx/idempotency';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { __setPreferenceStoreForTests, MemoryPreferenceStore } from '../../domains/localization/preferences';

let server: Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  // Fake auth: x-test-user "id:workspace:role"; absent → 401 like the real middleware.
  const authenticate: express.RequestHandler = (req: any, res, next) => {
    const h = req.header('x-test-user');
    if (!h) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const [id, workspace_id, role] = h.split(':');
    req.user = { id, workspace_id, role };
    next();
  };
  registerI18nFxRoutes(app, authenticate, (_req, _res, next) => next());
  await new Promise<void>(r => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

beforeEach(() => {
  __resetIdempotencyForTests();
  __setFxStoreForTests(new MemoryFxStore());
  __setPreferenceStoreForTests(new MemoryPreferenceStore());
  for (const k of ['FEATURE_FX_ENABLED', 'FEATURE_I18N_PREFERENCES_ENABLED', 'FEATURE_TRANSLATION_ENABLED', 'I18N_FX_PRODUCTION_ACTIVATION_APPROVED']) delete process.env[k];
  process.env.NODE_ENV = 'test';
});

const U1 = { 'x-test-user': 'u1:w1:CREATOR' };
const OWNER = { 'x-test-user': 'u3:w1:WORKSPACE_OWNER' };
const req = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  fetch(base + path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } });

describe('flags and envelope', () => {
  it('everything is OFF by default: 404 FEATURE_DISABLED with structured envelope + request id', async () => {
    const r = await req('/api/v1/fx/currencies', { headers: U1 });
    expect(r.status).toBe(404);
    const j: any = await r.json();
    expect(j).toMatchObject({ success: false, error: { code: 'FEATURE_DISABLED', message_key: 'errors.feature_disabled', retryable: false } });
    expect(j.error.request_id).toBe(r.headers.get('x-request-id'));
  });

  it('production forces flags off without the activation approval', async () => {
    process.env.FEATURE_FX_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    expect((await req('/api/v1/fx/currencies', { headers: U1 })).status).toBe(404);
    process.env.I18N_FX_PRODUCTION_ACTIVATION_APPROVED = 'true';
    expect((await req('/api/v1/fx/currencies', { headers: U1 })).status).toBe(200);
  });

  it('unauthenticated → 401', async () => {
    process.env.FEATURE_FX_ENABLED = 'true';
    expect((await req('/api/v1/fx/currencies')).status).toBe(401);
  });

  it('capabilities report flags and never include secrets', async () => {
    process.env.TRANSLATION_SERVICE_TOKEN = 'super-secret-token-value-123456';
    const j: any = await (await req('/api/v1/global/capabilities', { headers: U1 })).json();
    expect(j.data.features.FX).toBe(false);
    expect(JSON.stringify(j)).not.toContain('super-secret');
    expect(j.data.ui_locales.find((l: any) => l.tag === 'ar-SA').enabled).toBe(false);   // unreviewed
  });

  it('oversized body → 413', async () => {
    process.env.FEATURE_FX_ENABLED = 'true';
    const r = await req('/api/v1/fx/conversions', { method: 'POST', headers: U1, body: JSON.stringify({ pad: 'x'.repeat(70_000) }) });
    expect(r.status).toBe(413);
  });
});

describe('FX endpoints', () => {
  beforeEach(() => { process.env.FEATURE_FX_ENABLED = 'true'; });

  it('same-currency conversion works without any snapshot; float amounts are rejected', async () => {
    const ok: any = await (await req('/api/v1/fx/conversions', { method: 'POST', headers: U1, body: JSON.stringify({ amount: '10.00', from: 'JPY', to: 'JPY' }) })).json();
    expect(ok.data).toMatchObject({ result: '10', method: 'SAME_CURRENCY' });
    const bad = await req('/api/v1/fx/conversions', { method: 'POST', headers: U1, body: JSON.stringify({ amount: 10.5, from: 'USD', to: 'USD' }) });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as any).error.fields.amount).toBe('must_be_canonical_decimal_string');
  });

  it('missing snapshot → 503 FX_RATE_UNAVAILABLE (no fabricated rate)', async () => {
    const r = await req('/api/v1/fx/conversions', { method: 'POST', headers: U1, body: JSON.stringify({ amount: '1', from: 'USD', to: 'EUR' }) });
    expect(r.status).toBe(503);
    expect(((await r.json()) as any).error).toMatchObject({ code: 'FX_RATE_UNAVAILABLE', retryable: true });
  });

  it('Idempotency-Key: replay returns same body; different body → 409', async () => {
    const h = { ...U1, 'idempotency-key': 'abc12345-key' };
    const a: any = await (await req('/api/v1/fx/conversions', { method: 'POST', headers: h, body: JSON.stringify({ amount: '1', from: 'USD', to: 'USD' }) })).json();
    const r2 = await req('/api/v1/fx/conversions', { method: 'POST', headers: h, body: JSON.stringify({ amount: '1', from: 'USD', to: 'USD' }) });
    expect(r2.headers.get('idempotent-replayed')).toBe('true');
    expect(((await r2.json()) as any).data.conversion_id).toBe(a.data.conversion_id);
    const r3 = await req('/api/v1/fx/conversions', { method: 'POST', headers: h, body: JSON.stringify({ amount: '2', from: 'USD', to: 'USD' }) });
    expect(r3.status).toBe(409);
  });

  it('idempotency keys are workspace-scoped (no cross-tenant replay)', async () => {
    const key = 'shared-key-0001';
    const a: any = await (await req('/api/v1/fx/conversions', { method: 'POST', headers: { ...U1, 'idempotency-key': key }, body: JSON.stringify({ amount: '1', from: 'USD', to: 'USD' }) })).json();
    const b: any = await (await req('/api/v1/fx/conversions', { method: 'POST', headers: { 'x-test-user': 'u9:w2:CREATOR', 'idempotency-key': key }, body: JSON.stringify({ amount: '1', from: 'USD', to: 'USD' }) })).json();
    expect(b.data.conversion_id).not.toBe(a.data.conversion_id);
  });

  it('fx-policy: other workspace → 404; non-finance role → 403; owner → 200 unapproved draft', async () => {
    expect((await req('/api/v1/workspaces/w2/fx-policy', { headers: OWNER })).status).toBe(404);
    expect((await req('/api/v1/workspaces/w1/fx-policy', { headers: U1 })).status).toBe(403);
    const j: any = await (await req('/api/v1/workspaces/w1/fx-policy', { headers: OWNER })).json();
    expect(j.data).toMatchObject({ status: 'DRAFT_UNAPPROVED', reporting_currency: null, rounding: 'HALF_EVEN' });
  });
});

describe('preferences', () => {
  beforeEach(() => { process.env.FEATURE_I18N_PREFERENCES_ENABLED = 'true'; });

  it('defaults resolve to en-US; update needs If-Match; stale version → 409', async () => {
    const g: any = await (await req('/api/v1/me/global-preferences', { headers: U1 })).json();
    expect(g.data.resolved).toMatchObject({ ui_locale: 'en-US', ui_locale_source: 'default', direction: 'ltr', display_currency: null, display_currency_source: 'default' });   // no default configured → original currency
    expect(g.data.stored).toBeNull();
    expect((await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: U1, body: JSON.stringify({ timezone: 'Asia/Kolkata' }) })).status).toBe(400);
    const ok0 = await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...U1, 'if-match': '"0"' }, body: JSON.stringify({ timezone: 'Asia/Kolkata', display_currency: 'INR', format_locale: 'en-IN' }) });
    // en-IN is outside the 30-locale catalogue (2026-12-26): refused like any other unknown tag.
    expect(ok0.status).toBe(422);
    const ok = await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...U1, 'if-match': '"0"' }, body: JSON.stringify({ timezone: 'Asia/Kolkata', display_currency: 'INR', format_locale: 'hi-IN' }) });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('etag')).toBe('"1"');
    const stale = await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...U1, 'if-match': '"0"' }, body: JSON.stringify({ timezone: 'UTC' }) });
    expect(stale.status).toBe(409);
  });

  it('rejects unreviewed UI locales, bad timezones and unknown currencies', async () => {
    const r = await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...U1, 'if-match': '"0"' }, body: JSON.stringify({ ui_locale: 'ar-SA', timezone: 'Mars/Olympus', display_currency: 'XYZ' }) });
    expect(r.status).toBe(422);
    expect(((await r.json()) as any).error.fields).toEqual({ ui_locale: 'not_enabled', timezone: 'invalid_iana_timezone', display_currency: 'unsupported_currency' });
  });

  it('preferences are per user: another user sees defaults', async () => {
    await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...U1, 'if-match': '"0"' }, body: JSON.stringify({ display_currency: 'EUR' }) });
    const other: any = await (await req('/api/v1/me/global-preferences', { headers: { 'x-test-user': 'u2:w1:CREATOR' } })).json();
    expect(other.data.resolved).toMatchObject({ display_currency: null, display_currency_source: 'default' });
  });

  it('a default display currency applies only when configured (Finance/Product decision); an explicit "Original currency" (XXX) is kept', async () => {
    process.env.FX_DEFAULT_DISPLAY_CURRENCY = 'USD';
    try {
    const H = { 'x-test-user': 'u3:w1:CREATOR' };
    const orig = await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...H, 'if-match': '"0"' }, body: JSON.stringify({ display_currency: 'XXX' }) });
    expect(orig.status).toBe(200);
    const o: any = await orig.json();
    expect(o.data.stored.display_currency).toBe('XXX');
    expect(o.data.resolved).toMatchObject({ display_currency: null, display_currency_source: 'user' });
    const back: any = await (await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...H, 'if-match': '"1"' }, body: JSON.stringify({ display_currency: null }) })).json();
    expect(back.data.resolved).toMatchObject({ display_currency: 'USD', display_currency_source: 'default' });
    const jpy: any = await (await req('/api/v1/me/global-preferences', { method: 'PATCH', headers: { ...H, 'if-match': '"2"' }, body: JSON.stringify({ display_currency: 'JPY' }) })).json();
    expect(jpy.data.resolved).toMatchObject({ display_currency: 'JPY', display_currency_source: 'user' });
    // An invalid or non-fiat configured value is ignored (never a guessed default).
    process.env.FX_DEFAULT_DISPLAY_CURRENCY = 'XAU';
    const u4: any = await (await req('/api/v1/me/global-preferences', { headers: { 'x-test-user': 'u4:w1:CREATOR' } })).json();
    expect(u4.data.resolved.display_currency).toBeNull();
    } finally { delete process.env.FX_DEFAULT_DISPLAY_CURRENCY; }
  });
});

describe('quota and conversion history endpoints', () => {
  it('GET /translations/quota is flag-gated, auth-required, tenant-scoped, no-store and text-free', async () => {
    const { __resetQuotaForTests, reserve, commit } = await import('../../domains/localization/translation/quota');
    __resetQuotaForTests();
    expect((await req('/api/v1/translations/quota', { headers: U1 })).status).toBe(404);
    process.env.FEATURE_TRANSLATION_ENABLED = 'true';
    expect((await req('/api/v1/translations/quota')).status).toBe(401);
    await reserve('w1', 'k1', 120); await commit('w1', 'k1', 100);
    const r = await req('/api/v1/translations/quota', { headers: U1 });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const j: any = await r.json();
    expect(j.data).toMatchObject({ committed: 100, reserved: 0, unit: 'unicode_code_points' });
    expect(j.data.remaining).toBe(j.data.limit - 100);
    const other: any = await (await req('/api/v1/translations/quota', { headers: { 'x-test-user': 'u9:w2:CREATOR' } })).json();
    expect(other.data.committed).toBe(0);
    __resetQuotaForTests();
  });

  it('GET /fx/conversions returns only the caller’s records', async () => {
    process.env.FEATURE_FX_ENABLED = 'true';
    const post = (h: Record<string, string>, amount: string) => req('/api/v1/fx/conversions', {
      method: 'POST', headers: { ...h, 'idempotency-key': `k-${h['x-test-user']}-${amount}-abcdef` }, body: JSON.stringify({ amount, from: 'USD', to: 'USD' }),
    });
    expect((await post(U1, '1')).status).toBe(200);
    expect((await post(OWNER, '2')).status).toBe(200);
    const r = await req('/api/v1/fx/conversions?limit=5', { headers: U1 });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const j: any = await r.json();
    expect(j.data.map((c: any) => c.amount)).toEqual(['1']);
    expect((await req('/api/v1/fx/conversions')).status).toBe(401);
  });

  it('GET /fx/status reports official rates as NONE_CONFIGURED by default and never calls them live', async () => {
    process.env.FEATURE_FX_ENABLED = 'true';
    delete process.env.FX_OFFICIAL_RATES_FILE;
    const j: any = await (await req('/api/v1/fx/status', { headers: U1 })).json();
    expect(j.data.official_rates).toMatchObject({ status: 'NONE_CONFIGURED', entries: [] });
    expect(j.data.live_rates).toBe(false);
  });
});

describe('pre-sandbox fixes (report §24)', () => {
  it('saved drafts: VIEWER/AUDITOR/ANALYST are refused; creators and reviewers may list; GET is read-only', async () => {
    const { __resetVariantsForTests } = await import('../../domains/localization/translation/variants');
    __resetVariantsForTests();
    process.env.FEATURE_TRANSLATION_ENABLED = 'true';
    for (const role of ['VIEWER', 'AUDITOR', 'ANALYST', 'BILLING_ADMIN', 'AGENT_OPERATOR']) {
      const r = await req('/api/v1/translation-variants', { headers: { 'x-test-user': `u7:w1:${role}` } });
      expect(r.status, role).toBe(403);
      expect((await req('/api/v1/translation-variants/sync-reviews', { method: 'POST', headers: { 'x-test-user': `u7:w1:${role}` }, body: '{}' })).status, role).toBe(403);
    }
    for (const role of ['CREATOR', 'REVIEWER', 'APPROVER', 'WORKSPACE_OWNER']) {
      const r = await req('/api/v1/translation-variants', { headers: { 'x-test-user': `u8:w1:${role}` } });
      expect(r.status, role).toBe(200);
      expect(r.headers.get('cache-control')).toBe('no-store');
    }
    const s = await req('/api/v1/translation-variants/sync-reviews', { method: 'POST', headers: U1, body: '{}' });
    expect(s.status).toBe(200);
    expect(((await s.json()) as any).data).toEqual([]);
    __resetVariantsForTests();
  });

  it('a signed-in user is rate-limited on conversions (429 QUOTA_EXCEEDED + Retry-After), per user', async () => {
    const { __resetRateLimitsForTests } = await import('../../shared/i18nfx/rateLimit');
    __resetRateLimitsForTests();
    process.env.FEATURE_FX_ENABLED = 'true';
    process.env.I18N_FX_RATE_FX_CONVERT_PER_MIN = '3';
    try {
      const post = (h: Record<string, string>, n: number) => req('/api/v1/fx/conversions', {
        method: 'POST', headers: { ...h, 'idempotency-key': `rl-${h['x-test-user']}-${n}-abcdef` }, body: JSON.stringify({ amount: String(n), from: 'USD', to: 'USD' }),
      });
      for (let i = 1; i <= 3; i++) expect((await post(U1, i)).status).toBe(200);
      const r = await post(U1, 4);
      expect(r.status).toBe(429);
      expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(((await r.json()) as any).error).toMatchObject({ code: 'QUOTA_EXCEEDED', retryable: true, details: { limit_per_minute: 3 } });
      expect((await post(OWNER, 1)).status).toBe(200);          // another user has their own window
    } finally {
      delete process.env.I18N_FX_RATE_FX_CONVERT_PER_MIN;
      __resetRateLimitsForTests();
    }
  });

  it('the 64 KB body limit also applies to chunked requests without Content-Length', async () => {
    process.env.FEATURE_FX_ENABLED = 'true';
    const big = JSON.stringify({ amount: '1', from: 'USD', to: 'USD', pad: 'x'.repeat(70 * 1024) });
    const { Readable } = await import('stream');
    const r = await fetch(base + '/api/v1/fx/conversions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'chunked-abcdefgh', ...U1 },
      body: Readable.toWeb(Readable.from([big.slice(0, 1000), big.slice(1000)])) as unknown as BodyInit,
      // @ts-expect-error Node fetch needs duplex for streamed bodies
      duplex: 'half',
    });
    expect(r.status).toBe(413);
  });
});
