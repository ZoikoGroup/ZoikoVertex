import { describe, it, expect, vi, beforeEach } from 'vitest';

// Media Vault delete: storage files are only removed for assets the user may delete,
// and bulk delete reports exactly which assets were deleted.

const { db } = vi.hoisted(() => ({ db: { rows: [] as any[], removedPaths: [] as string[] } }));

vi.mock('../../shared/supabase', () => {
  const make = () => {
    const filters: Array<(r: any) => boolean> = [];
    let mode: 'select' | 'delete' = 'select';
    const run = () => {
      const match = db.rows.filter(r => filters.every(f => f(r)));
      if (mode === 'delete') db.rows = db.rows.filter(r => !match.includes(r));
      return match;
    };
    const qb: any = {
      select: () => qb,
      delete: () => { mode = 'delete'; return qb; },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return qb; },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return qb; },
      contains: () => qb,
      single: async () => { const m = run(); return { data: m[0] ?? null, error: m[0] ? null : { message: 'not found' } }; },
      then: (res: any, rej: any) => Promise.resolve({ data: run(), error: null }).then(res, rej),
    };
    return qb;
  };
  return {
    supabaseAdmin: {
      from: () => make(),
      storage: { from: () => ({ remove: async (paths: string[]) => { db.removedPaths.push(...paths); return { error: null }; } }) },
    },
  };
});
const { audit } = vi.hoisted(() => ({ audit: vi.fn(async () => ({})) }));
vi.mock('../../services/auditTrail.service', () => ({ createAuditEvent: audit }));
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../services/evidenceVault.service', () => ({ preserveEvidence: vi.fn() }));

import { deleteFromLibrary, bulkDeleteFromLibrary } from '../../domains/content/libraryController';

const WS = 'ws1';
const url = (n: string) => `https://gateway.zoikovertex.com/storage/v1/object/public/media/${n}.png`;

function call(fn: any, req: any) {
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  return fn(req, res, vi.fn()).then(() => res);
}
const user = (id: string, role = 'CREATOR') => ({ id, workspace_id: WS, role, is_superadmin: false });

beforeEach(() => {
  audit.mockClear();
  db.removedPaths = [];
  db.rows = [
    { id: 'm1', workspace_id: WS, uploader_id: 'alice', url: url('a1'), urls: [], name: 'Sunflower', type: 'image', mime_type: 'image/png' },
    { id: 'm2', workspace_id: WS, uploader_id: 'bob',   url: url('b1'), urls: [], name: 'Logo', type: 'image', mime_type: 'image/png' },
    { id: 'm3', workspace_id: WS, uploader_id: 'alice', url: url('a2'), urls: [], name: 'Banner', type: 'image', mime_type: 'image/jpeg' },
  ];
});

describe('deleteFromLibrary (single)', () => {
  it("does not remove another user's stored files for a non-admin", async () => {
    await call(deleteFromLibrary, { params: { id: 'm2' }, user: user('alice') });
    expect(db.removedPaths).toEqual([]);
    expect(db.rows.some(r => r.id === 'm2')).toBe(true);
  });

  it('removes the files of your own asset', async () => {
    await call(deleteFromLibrary, { params: { id: 'm1' }, user: user('alice') });
    expect(db.removedPaths.length).toBe(1);
    expect(db.rows.some(r => r.id === 'm1')).toBe(false);
  });

  it("admins can delete anyone's asset and its files", async () => {
    await call(deleteFromLibrary, { params: { id: 'm2' }, user: user('carol', 'ADMIN') });
    expect(db.removedPaths.length).toBe(1);
  });
});

describe('bulkDeleteFromLibrary', () => {
  it('returns the ids actually deleted (others skipped for non-admins)', async () => {
    const res = await call(bulkDeleteFromLibrary, { body: { ids: ['m1', 'm2', 'm3'] }, user: user('alice') });
    expect(res.body.success).toBe(true);
    expect(res.body.deleted).toBe(2);
    expect(res.body.deleted_ids.sort()).toEqual(['m1', 'm3']);
    expect(db.rows.map(r => r.id)).toEqual(['m2']);
  });
});

describe("media vault audit trail", () => {
  it("bulk: records \"<user> deleted N images ... from Media Vault\" with each item", async () => {
    db.rows.push({ id: "m4", workspace_id: WS, uploader_id: "alice", url: url("v1"), urls: [], name: "Promo clip", type: "video", mime_type: "video/mp4" });
    await call(bulkDeleteFromLibrary, { body: { ids: ["m1", "m3", "m4"] }, user: { ...user("alice"), full_name: "Alice" } });
    const ev = audit.mock.calls.find((c: any) => c[0].event_type === "content.bulk_deleted")![0];
    expect(ev.event_summary).toBe("Alice deleted 2 images and 1 video from Media Vault");
    expect(ev.related_objects.map((o: any) => o.id).sort()).toEqual(["m1", "m3", "m4"]);
    expect(ev.risk_level).toBe("medium");
  });
  it("bulk by an admin over other users' media is marked high risk", async () => {
    await call(bulkDeleteFromLibrary, { body: { ids: ["m1", "m2"] }, user: { ...user("carol", "ADMIN"), full_name: "Carol" } });
    const ev = audit.mock.calls.find((c: any) => c[0].event_type === "content.bulk_deleted")![0];
    expect(ev.risk_level).toBe("high");
    expect(ev.event_summary).toContain("including items created by other users");
  });
});
