import { describe, it, expect, vi, beforeEach } from 'vitest';

// POST /api/v1/auth/otp/verify with a password (email signup).
// Regression: a public.users row without an auth user (orphaned, e.g. after the
// GCP migration) made signup fail with "could not finish creating your account".

const { state } = vi.hoisted(() => ({
  state: {
    profiles: [] as Array<{ id: string; email: string }>,
    authUsers: [] as Array<{ id: string; email: string }>,
    created: [] as any[],
    updated: [] as string[],
    upserts: [] as any[],
    rejectCustomId: false,
  },
}));

vi.mock('../../shared/supabase', () => ({
  supabaseAdmin: {
    from: () => {
      let email = '';
      const qb: any = {
        select: () => qb,
        eq: (_c: string, v: string) => { email = v; return qb; },
        maybeSingle: async () => ({ data: state.profiles.find(p => p.email === email) ?? null, error: null }),
        upsert: async (row: any) => { state.upserts.push(row); return { error: null }; },
      };
      return qb;
    },
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: state.authUsers }, error: null }),
        updateUserById: async (id: string) => {
          if (!state.authUsers.some(u => u.id === id)) return { data: null, error: { message: 'User not found' } };
          state.updated.push(id);
          return { data: {}, error: null };
        },
        createUser: async (attrs: any) => {
          if (attrs.id && state.rejectCustomId) return { data: { user: null }, error: { message: 'rejected' } };
          const user = { id: attrs.id ?? 'new-auth-id', email: attrs.email };
          state.created.push(attrs);
          state.authUsers.push(user);
          return { data: { user }, error: null };
        },
      },
    },
  },
}));
vi.mock('../../services/otp.service', () => ({
  sendOtp: vi.fn(),
  verifyOtp: vi.fn(async () => ({ success: true })),
  markOtpVerified: vi.fn(),
}));
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { verifyOtpCode } from '../../modules/auth/otpController';

const EMAIL = 'person@example.com';

async function verify() {
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  const next = vi.fn();
  await verifyOtpCode({ body: { email: EMAIL, code: '123456', newPassword: 'Str0ng!pass', fullName: 'Pat' } } as any, res, next);
  return { res, next };
}

beforeEach(() => {
  state.profiles = []; state.authUsers = []; state.created = []; state.updated = []; state.upserts = [];
  state.rejectCustomId = false;
});

describe('verifyOtpCode — signup account resolution', () => {
  it('orphaned profile: creates the auth user with the SAME id (keeps workspace data linked)', async () => {
    state.profiles = [{ id: 'profile-1', email: EMAIL }];
    const { res } = await verify();
    expect(res.statusCode).toBe(200);
    expect(res.body.data.user_id).toBe('profile-1');
    expect(state.created[0]).toMatchObject({ id: 'profile-1', email: EMAIL, email_confirm: true });
    expect(state.upserts[0]).toMatchObject({ id: 'profile-1', email: EMAIL });
  });

  it('existing auth user: resets the password, creates nothing', async () => {
    state.profiles = [{ id: 'u1', email: EMAIL }];
    state.authUsers = [{ id: 'u1', email: EMAIL }];
    const { res } = await verify();
    expect(res.statusCode).toBe(200);
    expect(state.updated).toEqual(['u1']);
    expect(state.created).toEqual([]);
  });

  it('auth user without a profile row: updates it and creates the profile', async () => {
    state.authUsers = [{ id: 'u2', email: EMAIL }];
    const { res } = await verify();
    expect(res.body.data.user_id).toBe('u2');
    expect(state.upserts[0]).toMatchObject({ id: 'u2' });
  });

  it('brand-new user: creates an auth user with a generated id', async () => {
    const { res } = await verify();
    expect(res.statusCode).toBe(200);
    expect(state.created[0].id).toBeUndefined();
    expect(res.body.data.user_id).toBe('new-auth-id');
  });

  it('never reports success when no usable account could be made', async () => {
    state.profiles = [{ id: 'profile-1', email: EMAIL }];
    state.rejectCustomId = true;
    const { res } = await verify();
    expect(res.statusCode).toBe(500);
    expect(state.upserts).toEqual([]);
  });
});
