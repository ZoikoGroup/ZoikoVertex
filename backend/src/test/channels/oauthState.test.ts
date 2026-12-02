import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// OAuth connect flow: the workspace in the OAuth state must be the one the user is
// signed in to, and the X (Twitter) callback must accept the state it gets back.
// Regression for "Invalid session. Please try connecting again." on X.

vi.mock('../../shared/supabase', () => {
  const qb: any = {};
  for (const k of ['select', 'eq', 'in', 'update', 'upsert', 'insert', 'order', 'limit', 'not']) qb[k] = () => qb;
  qb.single = async () => ({ data: null, error: null });
  qb.maybeSingle = async () => ({ data: null, error: null });
  qb.then = (res: any, rej: any) => Promise.resolve({ data: null, error: null }).then(res, rej);
  return { supabaseAdmin: { from: () => qb } };
});
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
// No Redis in tests — nonces fall back to the in-memory store.
vi.mock('../../shared/redis', () => ({ withRedis: async (_fn: unknown, fallback: unknown) => fallback }));
vi.mock('../../shared/commercialState', () => ({ checkWorkspaceCapacity: async () => ({ ok: true }) }));
vi.mock('../../domains/integrations/apiWebhookController', () => ({ broadcastWebhookEvent: vi.fn(async () => {}) }));
vi.mock('../../services/inAppNotification.service', () => ({ createNotifications: vi.fn(), getWorkspaceAdmins: vi.fn(async () => []) }));

import { generateOAuthNonce, initTwitterOAuth, handleTwitterCallback } from '../../domains/channels/socialController';

const SIGNED_IN_WS = '11111111-1111-1111-1111-111111111111';
const OTHER_WS     = '00000000-0000-0000-0000-000000000000';

function mockRes() {
  const res: any = { statusCode: 200, body: null, redirectedTo: '' };
  res.status   = (c: number) => { res.statusCode = c; return res; };
  res.json     = (b: unknown) => { res.body = b; return res; };
  res.redirect = (url: string) => { res.redirectedTo = url; return res; };
  return res;
}
const user = { id: 'u1', workspace_id: SIGNED_IN_WS, is_superadmin: false };
const reasonOf = (url: string) => decodeURIComponent(new URL(url).searchParams.get('reason') || '');

async function startTwitter() {
  const res = mockRes();
  await initTwitterOAuth({ user, body: { workspaceId: OTHER_WS } } as any, res, vi.fn());
  return res.body.data as { nonce: string; codeVerifier: string; workspaceId: string };
}
async function callback(state: string) {
  const res = mockRes();
  await handleTwitterCallback({ query: { code: 'abc', state } } as any, res, vi.fn());
  return res;
}

beforeEach(() => {
  // Token exchange with X fails — enough to prove the session check passed.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_request', error_description: 'test exchange' }), text: async () => 'test exchange' })));
});
afterEach(() => vi.unstubAllGlobals());

describe('generateOAuthNonce', () => {
  it('uses the signed-in workspace (ignores a different one from the browser) and returns it', async () => {
    const res = mockRes();
    await generateOAuthNonce({ user, body: { workspaceId: OTHER_WS } } as any, res, vi.fn());
    expect(res.statusCode).toBe(200);
    expect(res.body.data.workspaceId).toBe(SIGNED_IN_WS);
    expect(res.body.data.nonce).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('X (Twitter) OAuth callback', () => {
  it('init returns the signed-in workspace', async () => {
    const d = await startTwitter();
    expect(d.workspaceId).toBe(SIGNED_IN_WS);
  });

  it('accepts the plain-nonce state the client now sends (passes the session check)', async () => {
    const { nonce } = await startTwitter();
    const res = await callback(nonce);
    expect(reasonOf(res.redirectedTo)).not.toMatch(/Invalid session|Session expired/);
  });

  it('still accepts the legacy JSON state when the workspace matches', async () => {
    const { nonce } = await startTwitter();
    const res = await callback(JSON.stringify({ nonce, workspaceId: SIGNED_IN_WS }));
    expect(reasonOf(res.redirectedTo)).not.toMatch(/Invalid session|Session expired/);
  });

  it('rejects a JSON state carrying a different workspace', async () => {
    const { nonce } = await startTwitter();
    const res = await callback(JSON.stringify({ nonce, workspaceId: OTHER_WS }));
    expect(reasonOf(res.redirectedTo)).toBe('Session expired. Please try connecting again.');
  });

  it('rejects a nonce that was already used (single use)', async () => {
    const { nonce } = await startTwitter();
    await callback(nonce);
    const res = await callback(nonce);
    expect(reasonOf(res.redirectedTo)).toBe('Session expired. Please try connecting again.');
  });

  it('rejects garbage state', async () => {
    const res = await callback('not-a-valid-state');
    expect(reasonOf(res.redirectedTo)).toBe('Invalid session. Please try connecting again.');
  });
});
